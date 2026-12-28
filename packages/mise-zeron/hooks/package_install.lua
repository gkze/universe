local cmd = require("cmd")
local file = require("file")
local http = require("http")
local publish = require("publish")
local zeron = require("zeron")

--- Downloads the release's app archive into a scratch directory, checks it
--- against the manifest's SHA-256, verifies the app inside it, and copies that
--- into the app directory through a staging path, so a failure never leaves a
--- partial app behind.
---@param name string
---@param dry_run boolean
local function install(name, dry_run)
    local expected = zeron.channel(name)
    local target = zeron.app_path(expected)
    local release = zeron.latest(name)

    if dry_run then
        print(string.format("would install %s %s from %s to %s", expected.app, release.version, release.url, target))
        return
    end
    -- mise only sends a missing app; never replace one Zeron may have updated.
    if file.exists(target) then
        error(target .. " already exists; not overwriting it")
    end

    local work = zeron.trim(cmd.exec("mktemp -d"))
    local archive = work .. "/zeron-app.tar.gz"

    -- Everything after the scratch directory exists runs protected, so the
    -- archive, the extraction, and the staging path are always removed.
    local ok, err = pcall(function()
        print(string.format("downloading %s %s", expected.app, release.version))
        http.download_file({ url = release.url }, archive)

        -- The manifest's checksum travels with the download it describes, so it
        -- catches a truncated or corrupted archive; the signature and
        -- notarization check below are what vouch for the release itself.
        local digest = zeron.trim(cmd.exec('shasum -a 256 "$ARCHIVE"', { env = { ARCHIVE = archive } }))
        local actual = digest:match("^(%x+)")
        if actual ~= release.sha256 then
            error(
                string.format("%s has SHA-256 %s, not the manifest's %s", release.url, tostring(actual), release.sha256)
            )
        end

        cmd.exec('tar -xzf "$ARCHIVE" -C "$WORK"', { env = { ARCHIVE = archive, WORK = work } })
        local app = work .. "/" .. expected.app
        -- A link out of the extraction tree could verify a different bundle.
        cmd.exec('test -d "$APP" && test ! -L "$APP"', { env = { APP = app } })
        zeron.verify(app, expected)

        local version = zeron.bundle_value(app, "CFBundleShortVersionString")
        if version ~= release.version then
            error(string.format("%s has version %s, not the manifest's %s", expected.app, version, release.version))
        end

        publish(app, target)
    end)

    local stderr = io.stderr
    local rm_ok, rm_err = pcall(cmd.exec, 'rm -rf "$WORK"', { env = { WORK = work } })
    if not rm_ok then
        stderr:write(string.format("warning: failed to remove scratch files: %s\n", tostring(rm_err)))
    end
    if not ok then
        error(err, 0)
    end
    print(string.format("installed %s %s to %s", expected.app, release.version, target))
end

--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx MisePackageContext
---@diagnostic disable-next-line: unused
function PLUGIN:PackageInstall(ctx)
    for _, pkg in ipairs(ctx.packages) do
        install(pkg.name, ctx.dry_run == true)
    end
end
