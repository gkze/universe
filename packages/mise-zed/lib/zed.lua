--- Shared logic for the Zed package-manager plugin: channels, paths, Zed's
--- release feed and bundle verification.
---
--- Zed publishes no schema for its release feed. The de facto contract is the
--- ReleaseAsset { version, url } struct in Zed's open-source updater
--- (crates/auto_update), so responses are checked field by field and any other
--- shape fails loudly.

local cmd = require("cmd")
local http = require("http")
local json = require("json")

local M = {}

--- Zed Industries, Inc.'s Apple Developer Team ID.
M.TEAM_ID = "MQ55VZLNZQ"

---@class ZedChannel
---@field app string Bundle name in the app directory
---@field bundle_id string Expected CFBundleIdentifier

---@type table<string, ZedChannel>
M.CHANNELS = {
    stable = { app = "Zed.app", bundle_id = "dev.zed.Zed" },
    preview = { app = "Zed Preview.app", bundle_id = "dev.zed.Zed-Preview" },
    nightly = { app = "Zed Nightly.app", bundle_id = "dev.zed.Zed-Nightly" },
}

--- Feed architecture names for mise's RUNTIME.archType values.
local FEED_ARCH = { arm64 = "aarch64", amd64 = "x86_64" }

---@param name string Package name, which is the channel
---@return ZedChannel
function M.channel(name)
    local channel = M.CHANNELS[name]
    if channel == nil then
        error(string.format("unknown Zed channel %q (expected stable, preview or nightly)", name))
    end
    return channel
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

---@param channel ZedChannel
---@return string
function M.app_path(channel)
    return M.app_dir() .. "/" .. channel.app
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

---@class ZedRelease
---@field version string
---@field url string

--- Asks Zed's release feed for the latest build of a channel on this platform.
---@param name string
---@return ZedRelease
function M.latest(name)
    if RUNTIME.osType ~= "darwin" then
        error("the zed plugin supports macOS only")
    end
    local arch = FEED_ARCH[RUNTIME.archType]
    if arch == nil then
        error("no Zed builds for architecture " .. tostring(RUNTIME.archType))
    end

    local url = string.format("https://cloud.zed.dev/releases/%s/latest/asset?asset=zed&os=macos&arch=%s", name, arch)
    local resp = http.get({ url = url, headers = { Accept = "application/json" } })
    if resp.status_code ~= 200 then
        error(string.format("Zed release feed returned HTTP %d for %s", resp.status_code, url))
    end

    local ok, release = pcall(json.decode, resp.body)
    if not ok or type(release) ~= "table" or type(release.version) ~= "string" or type(release.url) ~= "string" then
        error("Zed release feed changed shape (expected {version, url}): " .. resp.body:sub(1, 200))
    end
    if not release.url:match("^https://") then
        error("Zed release feed returned a non-HTTPS download URL: " .. release.url)
    end
    return { version = release.version, url = release.url }
end

--- Verifies an app bundle before it is installed: an intact signature, Zed's
--- Team ID, a notarized Developer ID per Gatekeeper, and the channel's bundle
--- ID.
---@param app string
---@param channel ZedChannel
function M.verify(app, channel)
    local env = { APP = app }

    cmd.exec('codesign --verify --deep --strict "$APP"', { env = env })

    local signature = cmd.exec('codesign --display --verbose=2 "$APP" 2>&1', { env = env })
    local raw_team = signature:match("TeamIdentifier=([^\n]*)")
    local team = raw_team and raw_team:match("^%w+$")
    if team ~= M.TEAM_ID then
        error(string.format("%s is signed by Team ID %s, expected %s", app, tostring(team), M.TEAM_ID))
    end

    local assessment = cmd.exec('spctl --assess --type execute --verbose=2 "$APP" 2>&1 || true', { env = env })
    if not assessment:find("source=Notarized Developer ID", 1, true) then
        error(app .. " is not a notarized Developer ID app: " .. M.trim(assessment))
    end

    local bundle_id = M.bundle_value(app, "CFBundleIdentifier")
    if bundle_id ~= channel.bundle_id then
        error(string.format("%s has bundle ID %s, expected %s", app, bundle_id, channel.bundle_id))
    end
end

return M
