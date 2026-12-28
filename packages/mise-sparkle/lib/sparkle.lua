--- The sparkle backend's I/O: tool options, the feed, verification, unpacking,
--- placing the app in the app directory and the install record. The hooks in
--- hooks/ are thin wrappers over these functions; lib/appcast.lua holds the
--- pure feed logic.
---
--- Trust: the first install checks the app's code signature, its notarization,
--- and its Team ID against the tool's options. An app with no Developer ID
--- (signed with its author's own certificate, so never notarized) is pinned
--- instead by that certificate's SHA-256, its bundle ID, and its Sparkle key.
--- Every install also checks the archive's Sparkle EdDSA signature against the
--- installed app's public key (or `ed_key`). That matches the way Sparkle
--- itself trusts an update, so a feed or download host can't swap the archive.

local appcast = require("appcast")
local write_bytes = require("atomic_file")
local base64 = require("distilled.crypto.base64")
local cmd = require("cmd")
local file = require("file")
local http = require("http")
local json = require("json")

local M = {}

---@class SparkleOptions
---@field appcast string The feed URL (HTTPS)
---@field team_id string|nil The Apple Developer Team ID the app must be signed by
---@field certificate string|nil For an app with no Team ID: the SHA-256 (lowercase hex) of its signing certificate
---@field app string|nil The bundle's name in the archive, such as "Example.app"
---@field bundle_id string|nil The CFBundleIdentifier the app must have
---@field ed_key string|nil Base64 Ed25519 public key, overriding the app's own
---@field channel string|nil A Sparkle channel to include besides the default
---@field self_update boolean Leave the app's own Sparkle updater on
---@field allow_downgrade boolean Replace an installed app with an older build

---@class SparkleApp
---@field path string
---@field bundle_id string
---@field build string CFBundleVersion
---@field short string|nil CFBundleShortVersionString
---@field team_id string|nil
---@field certificate string|nil The pinned signing certificate, for an app with no Team ID
---@field ed_key string|nil SUPublicEDKey

---@class SparkleSkip
---@field app string
---@field bundle_id string
---@field installed_build string
---@field skipped_version string

---@class SparkleReceipt
---@field app string Where the app was placed
---@field bundle_id string
---@field build string
---@field version string
---@field cdhash string|nil Signed CodeDirectory identity, absent on legacy receipts
---@field self_update_disabled boolean Whether the install turned Sparkle's updater off

--- DER prefix of an Ed25519 SubjectPublicKeyInfo (RFC 8410); the 32 key bytes
--- follow it.
local ED25519_SPKI_PREFIX = "\48\42\48\5\6\3\43\101\112\3\33\0"

--- Archive kinds by file name suffix, with the command that unpacks each into
--- $DIR. Disk images are mounted instead (see M.unpack).
local EXTRACTORS = {
    { suffix = "%.zip$", command = 'ditto -x -k "$ARCHIVE" "$DIR"' },
    { suffix = "%.tar%.[gbx]z2?$", command = 'tar -xf "$ARCHIVE" -C "$DIR"' },
    { suffix = "%.tgz$", command = 'tar -xf "$ARCHIVE" -C "$DIR"' },
}

--- Strips trailing whitespace (command output ends with a newline).
---@param s string
---@return string
function M.trim(s)
    return (s:gsub("%s+$", ""))
end

--- Reads a boolean option, which mise passes as the string "true" or "false".
---@param raw table
---@param name string
---@return boolean
local function flag(raw, name)
    local value = raw[name]
    if value ~= nil and value ~= "true" and value ~= "false" then
        error(string.format('%s must be "true" or "false", got %s', name, tostring(value)))
    end
    return value == "true"
end

--- Decodes the tool's options (mise passes every value as a string) and fails
--- on anything malformed, naming the option.
---@param raw table|nil
---@return SparkleOptions
function M.options(raw)
    raw = raw or {}
    local feed = raw.appcast
    if type(feed) ~= "string" or not feed:match("^https://") then
        error(
            'the sparkle backend needs an appcast option with an HTTPS feed URL, such as "sparkle:app" = '
                .. '{ version = "latest", appcast = "https://example.com/appcast.xml", team_id = "ABCDE12345" }'
        )
    end
    local team_id = raw.team_id
    if team_id ~= nil and not tostring(team_id):match("^%w%w%w%w%w%w%w%w%w%w$") then
        error("team_id must be a 10-character Apple Developer Team ID, got " .. tostring(team_id))
    end
    local certificate = raw.certificate
    if certificate ~= nil then
        certificate = tostring(certificate):lower()
        if not certificate:match("^" .. string.rep("%x", 64) .. "$") then
            error("certificate must be a SHA-256 in hex (64 characters), got " .. tostring(raw.certificate))
        end
        if team_id ~= nil then
            error("give team_id or certificate, not both: certificate is for apps with no Team ID")
        end
        -- Nothing from Apple vouches for such an app, so the first install
        -- trusts only what the options pin.
        if raw.bundle_id == nil or raw.ed_key == nil then
            error("an app pinned by certificate needs bundle_id and ed_key options too")
        end
    end
    return {
        appcast = feed,
        team_id = team_id,
        certificate = certificate,
        app = raw.app,
        bundle_id = raw.bundle_id,
        ed_key = raw.ed_key,
        channel = raw.channel,
        self_update = flag(raw, "self_update"),
        allow_downgrade = flag(raw, "allow_downgrade"),
    }
end

--- This Mac, as appcast.installable needs it.
---@param opts SparkleOptions
---@return SparklePlatform
function M.platform(opts)
    if RUNTIME.osType ~= "darwin" then
        error("the sparkle backend installs macOS apps; this is " .. tostring(RUNTIME.osType))
    end
    return {
        arch = RUNTIME.archType,
        macos = M.trim(cmd.exec("sw_vers -productVersion")),
        channel = opts.channel,
    }
end

--- The feed's releases this Mac can install, oldest first.
---@param opts SparkleOptions
---@return SparkleRelease[]
function M.releases(opts)
    local resp = http.get({ url = opts.appcast })
    if resp.status_code ~= 200 then
        error(string.format("appcast %s returned HTTP %d", opts.appcast, resp.status_code))
    end
    return appcast.select(appcast.parse(resp.body), M.platform(opts))
end

--- The release for a mise version. A feed lists only what its publisher keeps,
--- often just the latest build, so an older pin can disappear.
---@param opts SparkleOptions
---@param version string
---@return SparkleRelease
function M.release(opts, version)
    local releases = M.releases(opts)
    local available = {}
    for _, r in ipairs(releases) do
        if r.version == version then
            return r
        end
        table.insert(available, r.version)
    end
    error(
        string.format(
            "%s no longer lists version %s (it has: %s)",
            opts.appcast,
            version,
            #available > 0 and table.concat(available, ", ") or "nothing installable"
        )
    )
end

--- The app directory: $MISE_BREW_CASK_OPT_APPDIR, as for mise's brew-cask and
--- macos-app managers, else ~/Applications.
---@return string
function M.app_dir()
    local dir = os.getenv("MISE_BREW_CASK_OPT_APPDIR")
    if dir == nil or dir == "" then
        dir = os.getenv("HOME") .. "/Applications"
    end
    return dir
end

--- Reads one key from an app bundle's Info.plist, or nil when it is unset.
---@param app string
---@param key string
---@return string|nil
function M.bundle_value(app, key)
    local value = M.trim(cmd.exec('plutil -extract "$KEY" raw -o - "$APP/Contents/Info.plist" 2>/dev/null || true', {
        env = { APP = app, KEY = key },
    }))
    if value == "" then
        return nil
    end
    return value
end

--- The Team ID and signing authority of an app's code signature. An app with
--- no Team ID shows "TeamIdentifier=not set", which is nil here.
---@param app string
---@return string|nil team_id
---@return string|nil authority Such as "Developer ID Application: Example, Inc. (ABCDE12345)"
function M.signer(app)
    local signature = cmd.exec('codesign --display --verbose=2 "$APP" 2>&1', { env = { APP = app } })
    local team_id = signature:match("TeamIdentifier=([^\n]*)")
    return team_id and team_id:match("^%w+$"), signature:match("Authority=(Developer ID Application:[^\n]+)")
end

---@param value unknown
---@return boolean
local function valid_cdhash(value)
    return type(value) == "string" and #value == 40 and value:match("^%x+$") ~= nil
end

--- Read the native architecture's CodeDirectory hash from a verified bundle.
---@param path string
---@return string
local function cdhash(path)
    local output = cmd.exec('codesign --display --verbose=4 "$APP" 2>&1', { env = { APP = path } })
    local value = ("\n" .. output .. "\n"):match("\nCDHash=(%x+)\n")
    if value == nil or not valid_cdhash(value) then
        error("cannot identify signed code at " .. path)
    end
    return value:lower()
end

--- The SHA-256 (lowercase hex) of the certificate an app is signed with (the
--- leaf of its signature's chain), or nil when it has none.
---@param app string
---@return string|nil
function M.certificate(app)
    local digest = cmd.exec(
        'd="$(mktemp -d)" && codesign --display --extract-certificates="$d/cert" "$APP" >/dev/null 2>&1 '
            .. '&& openssl dgst -sha256 -r "$d/cert0" 2>/dev/null; rm -rf "$d"',
        { env = { APP = app } }
    )
    return digest:match("^(%x+) ")
end

--- Whether an app bundle's code signature is still intact on disk (preventing
--- a locally tampered Info.plist from supplying a trusted Sparkle key).
---@param path string
---@return boolean
function M.signature_intact(path)
    local ok = pcall(cmd.exec, 'codesign --verify --deep --strict "$APP"', { env = { APP = path } })
    return ok
end

--- Whether the app at path is signed the way a verified app or tool options
--- expect: by its Team ID, or by its pinned certificate.
---@param path string
---@param expected SparkleApp|SparkleOptions
---@return boolean
function M.same_signer(path, expected)
    if expected.team_id ~= nil then
        return M.signer(path) == expected.team_id
    end
    return expected.certificate ~= nil and M.certificate(path) == expected.certificate
end

--- Verify the code signature and check its signer against a notarized
--- Developer ID with the expected Team ID, or, for an app pinned by
--- certificate, that certificate with no Team ID.
---@param path string
---@param opts SparkleOptions|SparkleApp
local function verify_signer(path, opts)
    cmd.exec('codesign --verify --deep --strict "$APP"', { env = { APP = path } })
    local team_id, authority = M.signer(path)
    if opts.certificate ~= nil then
        if team_id ~= nil then
            error(
                string.format(
                    '%s is signed by Team ID %s; use team_id = "%s" instead of certificate',
                    path,
                    team_id,
                    team_id
                )
            )
        end
        local certificate = M.certificate(path)
        if certificate ~= opts.certificate then
            error(
                string.format(
                    "%s is signed by certificate %s, expected %s",
                    path,
                    tostring(certificate),
                    opts.certificate
                )
            )
        end
        return
    end
    if team_id == nil then
        error(
            string.format(
                '%s has no Team ID (it is not a Developer ID app, so it is not notarized); use certificate = "%s", '
                    .. "bundle_id and ed_key in the tool's options instead of team_id if you trust its signer",
                path,
                tostring(M.certificate(path))
            )
        )
    end
    if opts.team_id == nil then
        error(
            string.format(
                '%s is signed by %s; add team_id = "%s" to the tool\'s options if you trust that signer',
                path,
                authority or ("Team ID " .. team_id),
                team_id
            )
        )
    end
    if team_id ~= opts.team_id then
        error(string.format("%s is signed by Team ID %s, expected %s", path, tostring(team_id), opts.team_id))
    end

    local assessment =
        cmd.exec('spctl --assess --type execute --verbose=2 "$APP" 2>&1 || true', { env = { APP = path } })
    if not assessment:find("source=Notarized Developer ID", 1, true) then
        error(path .. " is not a notarized Developer ID app: " .. M.trim(assessment))
    end
end

--- How a verified app's signer was checked, for the install log.
---@param app SparkleApp
---@return string
function M.describe(app)
    if app.team_id ~= nil then
        return "notarized, Team ID " .. app.team_id
    end
    return "not notarized, pinned certificate " .. tostring(app.certificate)
end

--- Verifies an unpacked app before it is placed: an intact signature, the
--- expected signer (see verify_signer), bundle ID and the build the feed
--- promised.
---@param path string
---@param opts SparkleOptions
---@param r SparkleRelease
---@return SparkleApp
function M.verify_app(path, opts, r)
    verify_signer(path, opts)

    local bundle_id = M.bundle_value(path, "CFBundleIdentifier")
    if bundle_id == nil or (opts.bundle_id ~= nil and bundle_id ~= opts.bundle_id) then
        error(string.format("%s has bundle ID %s, expected %s", path, tostring(bundle_id), tostring(opts.bundle_id)))
    end
    local build = M.bundle_value(path, "CFBundleVersion")
    if build ~= r.build then
        error(string.format("%s is build %s, but the appcast lists it as %s", path, tostring(build), r.build))
    end
    local short = M.bundle_value(path, "CFBundleShortVersionString")
    local version = appcast.version(short, build)
    if version ~= r.version then
        error(string.format("%s reports version %s, but the appcast lists %s", path, version, r.version))
    end
    return {
        path = path,
        bundle_id = bundle_id,
        build = build,
        short = short,
        team_id = opts.team_id,
        certificate = opts.certificate,
        ed_key = M.bundle_value(path, "SUPublicEDKey"),
    }
end

--- Checks an archive's Sparkle EdDSA signature (Ed25519 over the whole file)
--- with OpenSSL 3. macOS's LibreSSL can't verify Ed25519, and checking a large
--- archive in Lua would take minutes, so OpenSSL 3 must be on PATH.
---@param archive string
---@param key string Base64 public key (SUPublicEDKey)
---@param signature string Base64 signature (sparkle:edSignature)
---@param work string A scratch directory
function M.verify_signature(archive, key, signature, work)
    local key_bytes, key_err = base64.decode(key)
    if key_bytes == nil or #key_bytes ~= 32 then
        error("Sparkle public key is not a base64 Ed25519 key: " .. tostring(key_err or key))
    end
    local signature_bytes, signature_err = base64.decode(signature)
    if signature_bytes == nil or #signature_bytes ~= 64 then
        error("sparkle:edSignature is not a base64 Ed25519 signature: " .. tostring(signature_err or signature))
    end

    local version = cmd.exec("openssl version 2>&1 || true")
    local major = tonumber(version:match("^OpenSSL (%d+)%.") or "")
    if major == nil or major < 3 then
        error(
            "checking Sparkle signatures needs OpenSSL 3 or later on PATH (found: "
                .. M.trim(version)
                .. "); install one with mise, such as `mise use -g conda:openssl`"
        )
    end

    local key_file, signature_file = work .. "/ed25519.der", work .. "/ed25519.sig"
    write_bytes(key_file, ED25519_SPKI_PREFIX .. key_bytes)
    write_bytes(signature_file, signature_bytes)
    local result = cmd.exec(
        'openssl pkeyutl -verify -pubin -keyform DER -inkey "$KEY" -rawin -in "$ARCHIVE" -sigfile "$SIG" 2>&1 || true',
        { env = { KEY = key_file, ARCHIVE = archive, SIG = signature_file } }
    )
    if not result:find("Signature Verified Successfully", 1, true) then
        error(archive .. " does not match its Sparkle EdDSA signature: " .. M.trim(result))
    end
end

---@param name string
---@return boolean
local function supported_archive(name)
    if name:match("%.dmg$") then
        return true
    end
    for _, extractor in ipairs(EXTRACTORS) do
        if name:match(extractor.suffix) then
            return true
        end
    end
    return false
end

--- The filename to download a release's archive as, which also selects how to
--- unpack it.
---@param url string
---@return string
function M.archive_name(url)
    local name = url:gsub("[?#].*$", ""):match("([^/]+)$")
    if name == nil or name == "." or name == ".." or not supported_archive(name) then
        error("the sparkle backend installs app bundles from disk images and archives, not " .. tostring(name or url))
    end
    return name
end

--- Unpacks an archive into dir: mounts a disk image read-only there, or
--- extracts a zip or tarball into it. Returns the mounted device to eject, if
--- any.
---@param archive string
---@param dir string
---@return string|nil device
function M.unpack(archive, dir)
    cmd.exec('mkdir -p "$DIR"', { env = { DIR = dir } })
    if archive:match("%.dmg$") then
        -- A disk image can carry a license agreement, and diskutil asks on
        -- stdin before accepting it (it has no flag for this). Declaring the
        -- tool is the owner's acceptance, as installing a Homebrew cask is, so
        -- answer yes.
        local attached = cmd.exec(
            'printf "y\\n" | diskutil image attach --readOnly --nobrowse --mountPoint "$DIR" "$ARCHIVE"',
            { env = { DIR = dir, ARCHIVE = archive } }
        )
        local device = attached:match("(/dev/disk%d+)")
        if device == nil then
            error("diskutil image attach did not report a device for " .. archive)
        end
        return device
    end
    for _, extractor in ipairs(EXTRACTORS) do
        if archive:match(extractor.suffix) then
            cmd.exec(extractor.command, { env = { ARCHIVE = archive, DIR = dir } })
            return nil
        end
    end
    error("unsupported archive type: " .. archive)
end

--- The app bundle at the top of an unpacked archive: the one named by the app
--- option, else the only .app there.
---@param dir string
---@param name string|nil
---@return string
function M.find_app(dir, name)
    if name ~= nil then
        local path = dir .. "/" .. name
        if not file.exists(path) then
            error("the archive has no " .. name)
        end
        return path
    end
    local apps = {}
    for _, entry in ipairs(file.list(dir)) do
        if entry:match("%.app$") then
            table.insert(apps, entry)
        end
    end
    if #apps ~= 1 then
        error(string.format("expected one app bundle in the archive, found %d; name it with the app option", #apps))
    end
    return apps[1]
end

--- Reads SUPublicEDKey from an already-installed app when it exists, matches
--- bundle_id (when required), has an intact code signature, and matches the
--- expected signer. Single authority for trusting an installed app's Sparkle
--- key.
---@param path string
---@param bundle_id string|nil
---@param expected SparkleApp|SparkleOptions
---@return string|nil
local function installed_ed_key(path, bundle_id, expected)
    if not file.exists(path) then
        return nil
    end
    if bundle_id ~= nil and M.bundle_value(path, "CFBundleIdentifier") ~= bundle_id then
        return nil
    end
    if not M.signature_intact(path) or not M.same_signer(path, expected) then
        return nil
    end
    return M.bundle_value(path, "SUPublicEDKey")
end

--- The Sparkle public key an archive must be signed with. Prefers `ed_key`,
--- then the installed app's key (Sparkle's own rule for updates), then the new
--- app's key (vouched for by its code signature and Team ID on first install;
--- certificate-pinned apps always require `ed_key`). Refuses a mismatched key,
--- and refuses a keyless first install.
---@param app SparkleApp
---@param opts SparkleOptions
---@return string
function M.trusted_key(app, opts)
    local trusted = opts.ed_key
    if trusted == nil then
        local installed = M.app_dir() .. "/" .. app.path:match("([^/]+)$")
        trusted = installed_ed_key(installed, app.bundle_id, app)
    end
    if trusted ~= nil and app.ed_key ~= trusted then
        error(app.path .. " carries a different Sparkle public key than the trusted one; not installing it")
    end
    if app.ed_key == nil then
        error(app.path .. " has no SUPublicEDKey; cannot verify the archive")
    end
    return app.ed_key
end

--- Whether any process runs from inside an app bundle.
---@param app string
---@return boolean
function M.running(app)
    local processes = cmd.exec("ps -axo args=")
    return processes:find(app .. "/Contents/MacOS/", 1, true) ~= nil
end

--- Reject a different app. Return the verified build to keep on a downgrade.
---@param target string
---@param app SparkleApp
---@param allow_downgrade boolean
---@return string|nil
function M.check_replace(target, app, allow_downgrade)
    local bundle_id = M.bundle_value(target, "CFBundleIdentifier")
    if bundle_id ~= app.bundle_id or not M.same_signer(target, app) then
        local signer_label = app.team_id and ("Team ID " .. tostring(M.signer(target)))
            or ("certificate " .. tostring(M.certificate(target)))
        error(string.format("%s is another app (%s, %s); not replacing it", target, tostring(bundle_id), signer_label))
    end
    local build = M.bundle_value(target, "CFBundleVersion")
    if allow_downgrade or build == nil then
        return nil
    end
    local short = M.bundle_value(target, "CFBundleShortVersionString")
    if appcast.compare_release(build, short, app.build, app.short) > 0 then
        verify_signer(target, app)
        return build
    end
    return nil
end

--- Trusted Sparkle public key already known before unpacking an archive: the
--- pinned `ed_key` option, else the key of an already-installed app when its
--- bundle name is known and its signer and bundle ID match `opts`.
---@param opts SparkleOptions
---@return string|nil
function M.pre_unpack_key(opts)
    if opts.ed_key ~= nil then
        return opts.ed_key
    end
    if opts.app == nil then
        return nil
    end
    return installed_ed_key(M.app_dir() .. "/" .. opts.app, opts.bundle_id, opts)
end

--- Rename exactly, never nest the incoming bundle inside an existing one.
---@param source string
---@param destination string
function M.move(source, destination)
    local ok, reason = os.rename(source, destination)
    if not ok then
        error(reason, 0)
    end
end

--- Reporting a warning must not turn a committed install into a failed hook.
---@param message string
local function warn_after_commit(message)
    local stderr = io.stderr
    pcall(function()
        stderr:write(message)
    end)
end

--- One writer per destination. Keep the work directory on rollback failure
--- or interruption so the next invocation cannot destroy the last good copy.
---@generic T
---@param target string
---@param action fun(work: string): T
---@return T
local function exclusive(target, action)
    local dir, name = target:match("^(.*)/([^/]+)$")
    local work = dir .. "/." .. name .. ".install"
    ---@type table<string,string>
    local env = { DIR = assert(dir, "missing destination directory"), WORK = work }
    cmd.exec('mkdir -p "$DIR" && mkdir -m 700 "$WORK"', { env = env })
    local ok, result = pcall(action, work)
    -- Never recursively remove the transaction directory. A failed rollback
    -- leaves previous.app in it, so rmdir will refuse to remove it.
    local clean, failure = pcall(cmd.exec, 'rm -rf "$WORK/incoming.app" && rmdir "$WORK"', { env = env })
    if not ok then
        error(result, 0)
    end
    if not clean then
        -- A failed hook lets mise discard the committed receipt.
        warn_after_commit(
            string.format("warning: inspect and clear %s before the next operation: %s\n", work, tostring(failure))
        )
    end
    return result
end

--- Publish after verification and hold the old app until ownership is durable.
---@param target string
---@param work string
---@param replacing boolean
---@param record fun(target: string)
local function publish(target, work, replacing, record)
    local staging = work .. "/incoming.app"
    local previous = work .. "/previous.app"
    if replacing then
        M.move(target, previous)
    end
    local swapped, reason = pcall(M.move, staging, target)
    if swapped then
        local recorded, failure = pcall(record, target)
        if recorded then
            if replacing then
                local removed, remove_err = pcall(cmd.exec, 'rm -rf "$PREVIOUS"', { env = { PREVIOUS = previous } })
                if not removed then
                    warn_after_commit(
                        string.format(
                            "warning: verify %s before clearing the old backup at %s: %s\n",
                            target,
                            previous,
                            tostring(remove_err)
                        )
                    )
                end
            end
            return
        end
        reason = failure
        local withdrawn, err = pcall(M.move, target, staging)
        if not withdrawn then
            error(
                string.format(
                    "%s (cannot withdraw %s: %s; previous path: %s)",
                    tostring(reason),
                    target,
                    tostring(err),
                    previous
                ),
                0
            )
        end
    end
    if replacing then
        local restored, err = pcall(M.move, previous, target)
        if not restored then
            error(
                string.format(
                    "%s (rollback failed: %s; previous app kept at %s)",
                    tostring(reason),
                    tostring(err),
                    previous
                ),
                0
            )
        end
    end
    error(reason, 0)
end

---@param app SparkleApp
---@param opts SparkleOptions
---@param record fun(target: string, kept_build?: string)
---@return string target
---@return boolean was_running
---@return string|nil kept_build
function M.place(app, opts, record)
    local target = M.app_dir() .. "/" .. assert(app.path:match("([^/]+%.app)$"))
    local was_running = false
    local kept = exclusive(target, function(work)
        local replacing = file.exists(target)
        if replacing then
            -- Another writer may have installed a different key since archive verification.
            M.trusted_key(app, opts)
            local newer = M.check_replace(target, app, opts.allow_downgrade)
            if newer ~= nil then
                record(target, newer)
                return newer
            end
        end
        local env = { APP = app.path, STAGING = work .. "/incoming.app" }
        cmd.exec('ditto "$APP" "$STAGING"', { env = env })
        cmd.exec('codesign --verify --deep --strict "$STAGING"', { env = env })
        was_running = replacing and M.running(target)
        publish(target, work, replacing, record)
        -- Preferences follow the receipt commit, still under the destination lock.
        local configured, config_err = pcall(M.set_self_update_disabled, app.bundle_id, not opts.self_update)
        if not configured then
            warn_after_commit(
                string.format(
                    "warning: %s installed with incomplete updater settings. Force a reinstall to retry: %s\n",
                    target,
                    tostring(config_err)
                )
            )
        end
        return nil
    end)
    return target, was_running, kept
end

--- Turns the app's own Sparkle updater off (or back on) in its user defaults,
--- which take precedence over its Info.plist, so mise stays its only updater.
---@param bundle_id string
---@param disabled boolean
function M.set_self_update_disabled(bundle_id, disabled)
    local env = { ID = bundle_id }
    if disabled then
        cmd.exec('defaults write "$ID" SUEnableAutomaticChecks -bool false', { env = env })
        cmd.exec('defaults write "$ID" SUAutomaticallyUpdate -bool false', { env = env })
    else
        cmd.exec('defaults delete "$ID" SUEnableAutomaticChecks 2>/dev/null || true', { env = env })
        cmd.exec('defaults delete "$ID" SUAutomaticallyUpdate 2>/dev/null || true', { env = env })
    end
end

---@param install_path string
---@return string
local function receipt_path(install_path)
    return install_path .. "/sparkle.json"
end

--- Atomically supersede any previous ownership record, even on a skip.
---@param install_path string
---@param receipt SparkleReceipt|SparkleSkip
function M.write_receipt(install_path, receipt)
    cmd.exec('mkdir -p "$DIR"', { env = { DIR = install_path } })
    write_bytes(receipt_path(install_path), json.encode(receipt) .. "\n")
end

---@param install_path string
---@return SparkleReceipt|nil
function M.read_receipt(install_path)
    local path = receipt_path(install_path)
    local handle, reason, errno = io.open(path, "rb")
    if handle == nil then
        -- LuaJIT returns ENOENT. Some plugin hosts only return the OS message.
        if errno == 2 or (errno == nil and reason and reason:lower():match(": no such file or directory$")) then
            return nil
        end
        error(string.format("cannot open %s: %s", path, tostring(reason)))
    end
    local body, read_err = handle:read("*a")
    local closed, close_err = handle:close()
    if not body or not closed then
        error(string.format("cannot read %s: %s", path, tostring(read_err or close_err)))
    end
    local ok, receipt = pcall(json.decode, body)
    if
        not ok
        or type(receipt) ~= "table"
        or type(receipt.app) ~= "string"
        or receipt.app:find("%z")
        or receipt.app:match("^(.*)/[^/]+%.app$") ~= M.app_dir()
        or type(receipt.bundle_id) ~= "string"
        or receipt.bundle_id == ""
    then
        error("invalid Sparkle receipt " .. receipt_path(install_path))
    end
    if receipt.skipped_version ~= nil then
        if
            type(receipt.skipped_version) ~= "string"
            or receipt.skipped_version == ""
            or type(receipt.installed_build) ~= "string"
            or receipt.installed_build == ""
        then
            error("invalid Sparkle receipt " .. receipt_path(install_path))
        end
        return nil
    end
    if
        type(receipt.build) ~= "string"
        or receipt.build == ""
        or type(receipt.version) ~= "string"
        or receipt.version == ""
        or (receipt.cdhash ~= nil and not valid_cdhash(receipt.cdhash))
        or type(receipt.self_update_disabled) ~= "boolean"
    then
        error("invalid Sparkle receipt " .. receipt_path(install_path))
    end
    return receipt
end

--- Installs one release: download, verify, unpack, verify the app, place it,
--- and record it. Scratch files live under download_path and are removed.
---@param version string
---@param install_path string
---@param download_path string
---@param opts SparkleOptions
---@return string|nil target Nil when keeping a newer app
function M.install(version, install_path, download_path, opts)
    local r = M.release(opts, version)
    local work = download_path .. "/work"
    cmd.exec('rm -rf "$WORK" && mkdir -p "$WORK"', { env = { WORK = work } })
    local archive = download_path .. "/" .. M.archive_name(r.url)
    local mount = work .. "/unpacked"
    ---@type string|nil
    local device = nil
    ---@type string|nil
    local target

    local ok, err = pcall(function()
        print(string.format("downloading %s", r.url))
        http.download_file({ url = r.url }, archive)
        local stat = file.stat(archive)
        if r.length ~= nil and r.length > 0 and (stat == nil or stat.size ~= r.length) then
            error(string.format("%s is %s bytes; the appcast says %d", archive, tostring(stat and stat.size), r.length))
        end

        local pre_key = M.pre_unpack_key(opts)
        if pre_key ~= nil then
            if r.ed_signature == nil then
                error(r.url .. " has no sparkle:edSignature, but a trusted Sparkle public key is pinned")
            end
            M.verify_signature(archive, pre_key, r.ed_signature, work)
            print("verified the archive's Sparkle EdDSA signature")
        end

        device = M.unpack(archive, mount)
        local app = M.verify_app(M.find_app(mount, opts.app), opts, r)
        print(string.format("verified %s: %s, build %s", app.bundle_id, M.describe(app), app.build))
        local key = M.trusted_key(app, opts)
        if key ~= pre_key then
            if r.ed_signature == nil then
                error(r.url .. " has no sparkle:edSignature, but the app has a Sparkle public key")
            end
            M.verify_signature(archive, key, r.ed_signature, work)
            print("verified the archive's Sparkle EdDSA signature")
        end

        local was_running, kept
        local disabled = not opts.self_update
        target, was_running, kept = M.place(app, opts, function(path, newer)
            if newer ~= nil then
                M.write_receipt(install_path, {
                    app = path,
                    bundle_id = app.bundle_id,
                    installed_build = newer,
                    skipped_version = version,
                })
                return
            end
            M.write_receipt(install_path, {
                app = path,
                bundle_id = app.bundle_id,
                build = app.build,
                version = version,
                cdhash = cdhash(path),
                self_update_disabled = disabled,
            })
        end)
        if kept ~= nil then
            print(string.format("skipped %s downgrade to %s (keeping build %s)", target, version, kept))
            target = nil
            return
        end
        if was_running then
            print(
                string.format(
                    "%s is still running the previous build; quit and reopen it to use build %s",
                    target,
                    app.build
                )
            )
        end
    end)

    local stderr = io.stderr
    if device ~= nil then
        local eject_ok, eject_err = pcall(cmd.exec, 'diskutil eject "$DEV"', { env = { DEV = device } })
        if not eject_ok then
            stderr:write(string.format("warning: failed to eject %s: %s\n", device, tostring(eject_err)))
        end
    end
    local rm_ok, rm_err = pcall(cmd.exec, 'rm -rf "$WORK" "$ARCHIVE"', { env = { WORK = work, ARCHIVE = archive } })
    if not rm_ok then
        stderr:write(string.format("warning: failed to remove scratch files: %s\n", tostring(rm_err)))
    end
    if not ok then
        error(err, 0)
    end
    return target
end

--- Removes the app an install placed, but only while it is still that release:
--- after `mise upgrade`, the newer version's install has already replaced it.
---@param install_path string
function M.uninstall(install_path)
    local initial = M.read_receipt(install_path)
    if initial == nil then
        return
    end
    exclusive(initial.app, function()
        -- Re-read ownership after locking. A concurrent skip can revoke it.
        local receipt = M.read_receipt(install_path)
        if receipt == nil or receipt.app ~= initial.app or not file.exists(receipt.app) then
            return
        end
        local bundle_id = M.bundle_value(receipt.app, "CFBundleIdentifier")
        local build = M.bundle_value(receipt.app, "CFBundleVersion")
        local short = M.bundle_value(receipt.app, "CFBundleShortVersionString")
        -- Legacy receipts need a distinct short version to disambiguate reused builds.
        if
            bundle_id ~= receipt.bundle_id
            or build == nil
            or build ~= receipt.build
            or (receipt.cdhash == nil and (short == nil or short == build))
            or appcast.version(short, build) ~= receipt.version
            or (
                receipt.cdhash ~= nil and (not M.signature_intact(receipt.app) or cdhash(receipt.app) ~= receipt.cdhash)
            )
        then
            print(
                string.format(
                    "%s reports %s version %s (build %s); leaving it in place",
                    receipt.app,
                    tostring(bundle_id),
                    tostring(short),
                    tostring(build)
                )
            )
            return
        end
        cmd.exec('rm -rf "$APP"', { env = { APP = receipt.app } })
        if receipt.self_update_disabled then
            M.set_self_update_disabled(receipt.bundle_id, false)
        end
        print("removed " .. receipt.app)
    end)
end

return M
