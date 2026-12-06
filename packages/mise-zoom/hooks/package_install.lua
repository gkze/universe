local cmd = require("cmd")
local file = require("file")
local http = require("http")
local zoom = require("zoom")

--- Downloads the latest installer package into a scratch directory, verifies
--- it, unpacks it and verifies the app in its payload, then copies that app to
--- target through a staging path, so a failure never leaves a partial app
--- behind. None of the installer's scripts run.
---@param pkg ZoomPackage
---@param target string
local function install_app(pkg, target)
    local url = zoom.installer_url(pkg)
    local work = zoom.trim(cmd.exec("mktemp -d"))
    local installer = work .. "/" .. pkg.installer
    local staging = zoom.app_dir() .. "/." .. pkg.app .. ".partial"

    -- Everything after the scratch directory exists runs protected, so the
    -- directory and a half-copied app are always removed.
    local ok, err = pcall(function()
        print("downloading " .. url)
        http.download_file({ url = url }, installer)
        zoom.verify_installer(installer)

        local app = zoom.unpack(installer, work .. "/expanded", pkg)
        zoom.verify_app(app, pkg)

        local env = { DIR = zoom.app_dir(), APP = app, STAGING = staging, TARGET = target }
        cmd.exec('mkdir -p "$DIR" && rm -rf "$STAGING" && ditto "$APP" "$STAGING"', { env = env })
        cmd.exec('codesign --verify --deep --strict "$STAGING"', { env = env })
        cmd.exec('mv "$STAGING" "$TARGET"', { env = env })
    end)

    local stderr = io.stderr
    local rm_ok, rm_err = pcall(cmd.exec, 'rm -rf "$WORK" "$STAGING"', { env = { WORK = work, STAGING = staging } })
    if not rm_ok then
        stderr:write(string.format("warning: failed to remove scratch files: %s\n", tostring(rm_err)))
    end
    if not ok then
        error(err, 0)
    end
    print(string.format("installed %s %s to %s", pkg.app, zoom.bundle_value(target, "CFBundleVersion"), target))
end

--- Brings one package to its installed state: the app in the app directory and
--- Zoom's updater registered. A part already there is left alone, so an app
--- Zoom has updated is never replaced. The app is verified again before its
--- updater runs, since it may have been installed on an earlier run.
---@param name string
---@param dry_run boolean
local function install(name, dry_run)
    local pkg = zoom.package(name)
    local target = zoom.app_path(pkg)
    local has_app = file.exists(target)
    local has_updater = zoom.updater_registered(pkg)

    if dry_run then
        if not has_app then
            print(string.format("would install %s from %s to %s", pkg.app, zoom.installer_url(pkg), target))
        end
        if not has_updater then
            print("would register Zoom's updater from " .. target)
        end
        return
    end

    if not has_app then
        install_app(pkg, target)
    end
    if not has_updater then
        zoom.verify_app(target, pkg)
        zoom.register_updater(target, pkg)
        print(string.format("registered Zoom's updater (%s) from %s", pkg.agent, target))
    end
end

--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx MisePackageContext
---@diagnostic disable-next-line: unused
function PLUGIN:PackageInstall(ctx)
    for _, pkg in ipairs(ctx.packages) do
        install(pkg.name, ctx.dry_run == true)
    end
end
