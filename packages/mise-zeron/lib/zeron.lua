--- Shared logic for the Zeron package-manager plugin: the app, its paths,
--- Zeron's release manifest and bundle verification.
---
--- Zeron publishes no schema for its feed. The de facto contract is its own
--- updater's: manifest.json at the latest release's download URL, holding the
--- version and each asset's SHA-256 under `files`, so responses are checked
--- field by field and any other shape fails loudly.

local cmd = require("cmd")
local http = require("http")
local json = require("json")

local M = {}

--- 1499487 B.C. Ltd.'s Apple Developer Team ID, the signer of Zeron.app.
M.TEAM_ID = "5XY3M483YQ"

--- The latest release's manifest. GitHub resolves `/releases/latest` to the
--- newest non-prerelease, so "latest" and Zeron's own updater never disagree.
M.MANIFEST_URL = "https://github.com/zeronsh/zeron/releases/latest/download/manifest.json"

---@class ZeronApp
---@field app string Bundle name in the app directory
---@field bundle_id string Expected CFBundleIdentifier

--- Zeron ships one macOS app, arm64 only; `zeron:app` is the only package.
---@type ZeronApp
M.APP = { app = "Zeron.app", bundle_id = "sh.zeron.app" }

--- The release manifest's architecture name for mise's RUNTIME.archType values.
local FEED_ARCH = { arm64 = "arm64" }

---@param name string Package name, which is the app
---@return ZeronApp
function M.channel(name)
    if name ~= "app" then
        error(string.format("unknown Zeron package %q (expected app)", name))
    end
    return M.APP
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

---@param app ZeronApp
---@return string
function M.app_path(app)
    return M.app_dir() .. "/" .. app.app
end

--- Strips trailing whitespace (command output ends with a newline).
---@param s string
---@return string
function M.trim(s)
    return (s:gsub("%s+$", ""))
end

--- Reads one key from an app bundle's Info.plist.
---@param app string
---@param key string
---@return string
function M.bundle_value(app, key)
    return M.trim(cmd.exec('plutil -extract "$KEY" raw -o - "$APP/Contents/Info.plist"', {
        env = { APP = app, KEY = key },
    }))
end

--- The release asset holding the app bundle, e.g.
--- zeron-0.3.28-macos-arm64-app.tar.gz.
---@param version string
---@param arch string
---@return string
function M.asset_name(version, arch)
    return string.format("zeron-%s-macos-%s-app.tar.gz", version, arch)
end

---@class ZeronRelease
---@field version string
---@field url string
---@field sha256 string
---@field minimum_macos string|nil

--- Asks Zeron's release manifest for the latest macOS app build.
---@param _name string Package name (unused: one app)
---@return ZeronRelease
function M.latest(_name)
    if RUNTIME.osType ~= "darwin" then
        error("the zeron plugin supports macOS only")
    end
    local arch = FEED_ARCH[RUNTIME.archType]
    if arch == nil then
        error("no Zeron builds for architecture " .. tostring(RUNTIME.archType))
    end

    local resp = http.get({ url = M.MANIFEST_URL, headers = { Accept = "application/json" } })
    if resp.status_code ~= 200 then
        error(string.format("Zeron release manifest returned HTTP %d for %s", resp.status_code, M.MANIFEST_URL))
    end

    local ok, manifest = pcall(json.decode, resp.body)
    if not ok or type(manifest) ~= "table" or type(manifest.version) ~= "string" or type(manifest.files) ~= "table" then
        error("Zeron release manifest changed shape (expected {version, files}): " .. resp.body:sub(1, 200))
    end

    -- The version becomes both a tag and part of a URL path component.
    if not manifest.version:match("^%d[%w.+%-]*$") then
        error("invalid Zeron release version")
    end
    local name = M.asset_name(manifest.version, arch)
    local entry = manifest.files[name]
    local sha256 = type(entry) == "table" and entry.sha256 or nil
    if type(sha256) ~= "string" or sha256:match("^%x+$") == nil or #sha256 ~= 64 then
        error(string.format("Zeron release manifest has no SHA-256 for %s", name))
    end

    return {
        version = manifest.version,
        url = string.format("https://github.com/zeronsh/zeron/releases/download/v%s/%s", manifest.version, name),
        sha256 = sha256:lower(),
        minimum_macos = type(manifest.minimumMacOS) == "string" and manifest.minimumMacOS or nil,
    }
end

--- Verifies an app bundle before it is installed: an intact signature, the
--- signer's Team ID, a notarized Developer ID per Gatekeeper, and the bundle
--- ID.
---@param app string
---@param expected ZeronApp
function M.verify(app, expected)
    local env = { APP = app }

    cmd.exec('codesign --verify --deep --strict "$APP"', { env = env })

    local signature = cmd.exec('codesign --display --verbose=2 "$APP" 2>&1', { env = env })
    local raw_team = ("\n" .. signature):match("\nTeamIdentifier=([^\n]*)")
    local team = raw_team and raw_team:match("^%w+$")
    if team ~= M.TEAM_ID then
        error(string.format("%s is signed by Team ID %s, expected %s", app, tostring(team), M.TEAM_ID))
    end

    local assessment = cmd.exec('spctl --assess --type execute --verbose=2 "$APP" 2>&1', { env = env })
    if not ("\n" .. assessment .. "\n"):find("\nsource=Notarized Developer ID\n", 1, true) then
        error(app .. " is not a notarized Developer ID app: " .. M.trim(assessment))
    end

    local bundle_id = M.bundle_value(app, "CFBundleIdentifier")
    if bundle_id ~= expected.bundle_id then
        error(string.format("%s has bundle ID %s, expected %s", app, bundle_id, expected.bundle_id))
    end
end

return M
