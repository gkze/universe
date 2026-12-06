--- Shared logic for the Zoom package-manager plugin: packages, paths, Zoom's
--- download endpoint, verification of an installer package and of the app
--- bundle inside it, and Zoom's background updater.
---
--- Zoom ships its macOS apps only as installer packages. The plugin never runs
--- one: an installer's scripts are what need root, add Zoom's root update
--- helper and launch the app. pkgutil unpacks the package instead, and the app
--- bundle in its payload (complete, signed and notarized on its own) is what
--- gets installed. The one useful thing those scripts do for a per-user
--- install, registering Zoom's updater, the plugin does itself.

local cmd = require("cmd")
local file = require("file")

local M = {}

--- Zoom Communications, Inc.'s Apple Developer Team ID.
M.TEAM_ID = "BJ4HAAB9B3"

---@class ZoomPackage
---@field app string Bundle name, in the installer's payload and in the app directory
---@field bundle_id string Expected CFBundleIdentifier
---@field installer string File name of the installer package at Zoom's download endpoint
---@field updater string Zoom's updater program, relative to the app bundle
---@field agent string Label of the updater's LaunchAgent, which a per-user one ends with ".gui.<uid>"

---@type table<string, ZoomPackage>
M.PACKAGES = {
    workplace = {
        app = "zoom.us.app",
        bundle_id = "us.zoom.xos",
        installer = "zoomusInstallerFull.pkg",
        updater = "Contents/Library/LaunchAgents/ZoomUpdater.app/Contents/MacOS/ZoomUpdater",
        agent = "us.zoom.updater",
    },
}

--- The download endpoint's query string for mise's RUNTIME.archType values: it
--- serves the Intel build unless asked for the Apple silicon one.
local ARCH_QUERY = { arm64 = "?archType=arm64", amd64 = "" }

--- How many half-second polls to wait for the updater's LaunchAgent: the
--- updater registers it from a launchd job, after its own command returned.
local REGISTRATION_POLLS = 20

---@param name string Package name
---@return ZoomPackage
function M.package(name)
    local pkg = M.PACKAGES[name]
    if pkg == nil then
        local known = {}
        for package_name in pairs(M.PACKAGES) do
            table.insert(known, package_name)
        end
        table.sort(known)
        error(string.format("unknown Zoom package %q (expected %s)", name, table.concat(known, ", ")))
    end
    return pkg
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

---@param pkg ZoomPackage
---@return string
function M.app_path(pkg)
    return M.app_dir() .. "/" .. pkg.app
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

--- Where Zoom serves the latest installer package for this platform. The
--- endpoint redirects to that build's file on Zoom's CDN, so there is no
--- version to ask for: the app in the payload says which build it is.
---@param pkg ZoomPackage
---@return string
function M.installer_url(pkg)
    if RUNTIME.osType ~= "darwin" then
        error("the zoom plugin supports macOS only")
    end
    local query = ARCH_QUERY[RUNTIME.archType]
    if query == nil then
        error("no Zoom builds for architecture " .. tostring(RUNTIME.archType))
    end
    return "https://zoom.us/client/latest/" .. pkg.installer .. query
end

--- Verifies a downloaded installer package before it is unpacked: Gatekeeper
--- must accept it as a notarized Developer ID installer, and its signing
--- certificate must be Zoom's. An installer package has no TeamIdentifier of
--- its own; Apple ends a Developer ID certificate's name with the Team ID in
--- parentheses, which is what Gatekeeper reports as the origin. Only -vv
--- prints that line: spctl counts --verbose=2 as a single level.
---@param installer string
function M.verify_installer(installer)
    local assessment = cmd.exec('spctl --assess --type install -vv "$PKG" 2>&1 || true', {
        env = { PKG = installer },
    })
    if not assessment:find("source=Notarized Developer ID", 1, true) then
        error(installer .. " is not a notarized Developer ID installer package: " .. M.trim(assessment))
    end

    local team = assessment:match("origin=Developer ID Installer: [^\n]*%((%w+)%)")
    if team ~= M.TEAM_ID then
        error(string.format("%s is signed by Team ID %s, expected %s", installer, tostring(team), M.TEAM_ID))
    end
end

--- Whether path is a directory. mise's file functions raise ("Not a
--- directory") for a path under a regular file, so callers check a path's
--- parents with this first.
---@param path string
---@return boolean
local function is_dir(path)
    local entry = file.stat(path)
    return entry ~= nil and entry.is_dir
end

--- Unpacks an installer package into dir (pkgutil creates it, and refuses one
--- that exists) without running any of its scripts, and returns the app bundle
--- in its payload. A product archive unpacks to one directory per component
--- package, each holding that component's Payload.
---@param installer string
---@param dir string
---@param pkg ZoomPackage
---@return string
function M.unpack(installer, dir, pkg)
    cmd.exec('pkgutil --expand-full "$PKG" "$DIR"', { env = { PKG = installer, DIR = dir } })
    for _, component in ipairs(file.list(dir)) do
        local payload = component .. "/Payload"
        local app = payload .. "/" .. pkg.app
        if is_dir(component) and is_dir(payload) and is_dir(app) then
            return app
        end
    end
    error(string.format("%s has no %s in a payload", installer, pkg.app))
end

--- Verifies an app bundle before it is installed, or before its updater is
--- run: an intact signature, Zoom's Team ID, a notarized Developer ID per
--- Gatekeeper, and the package's bundle ID.
---@param app string
---@param pkg ZoomPackage
function M.verify_app(app, pkg)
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
    if bundle_id ~= pkg.bundle_id then
        error(string.format("%s has bundle ID %s, expected %s", app, bundle_id, pkg.bundle_id))
    end
end

--- Whether Zoom's background updater is registered for this user: its
--- LaunchAgent, labelled <agent>.gui.<uid>, has a property list in
--- ~/Library/LaunchAgents. (Its other agents, such as the login check, come
--- and go with it and don't count on their own.)
---@param pkg ZoomPackage
---@return boolean
function M.updater_registered(pkg)
    local agents = os.getenv("HOME") .. "/Library/LaunchAgents"
    if not is_dir(agents) then
        return false
    end
    local prefix = agents .. "/" .. pkg.agent .. ".gui."
    for _, entry in ipairs(file.list(agents)) do
        if entry:sub(1, #prefix) == prefix and entry:find("^%d+%.plist$", #prefix + 1) then
            return true
        end
    end
    return false
end

--- Registers Zoom's background updater for this user, as Zoom's installer does
--- once the app is in place: the updater in the bundle adds its LaunchAgents
--- (an hourly update check and a check at login) to ~/Library/LaunchAgents,
--- pointing into the app. Its command only starts that work, in a launchd job
--- of its own, so this waits until the agent is there and fails if it never
--- appears.
---@param app string The installed app bundle
---@param pkg ZoomPackage
function M.register_updater(app, pkg)
    cmd.exec('"$UPDATER" --async_install', { env = { UPDATER = app .. "/" .. pkg.updater } })
    for _ = 1, REGISTRATION_POLLS do
        if M.updater_registered(pkg) then
            return
        end
        cmd.exec("sleep 0.5")
    end
    error(
        string.format(
            "Zoom's updater did not register its LaunchAgent (%s.gui.<uid>) in ~/Library/LaunchAgents",
            pkg.agent
        )
    )
end

return M
