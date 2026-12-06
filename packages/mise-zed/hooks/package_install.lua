local cmd = require("cmd")
local file = require("file")
local http = require("http")
local zed = require("zed")

--- Downloads the channel's latest disk image into a scratch directory, verifies
--- the app inside it, and copies it into the app directory through a staging
--- path, so a failure never leaves a partial app behind.
---@param name string
---@param dry_run boolean
local function install(name, dry_run)
    local channel = zed.channel(name)
    local target = zed.app_path(channel)
    local release = zed.latest(name)

    if dry_run then
        print(string.format("would install %s %s from %s to %s", channel.app, release.version, release.url, target))
        return
    end
    -- mise only sends missing channels; never replace an app Zed may have updated.
    if file.exists(target) then
        error(target .. " already exists; not overwriting it")
    end

    local work = zed.trim(cmd.exec("mktemp -d"))
    local dmg = work .. "/zed.dmg"
    local mount = work .. "/mnt"
    local staging = zed.app_dir() .. "/." .. channel.app .. ".partial"
    ---@type string|nil
    local device = nil

    -- Everything after the scratch directory exists runs protected, so the image
    -- is always ejected and the directory and staging path are always removed.
    local ok, err = pcall(function()
        print(string.format("downloading %s %s", channel.app, release.version))
        http.download_file({ url = release.url }, dmg)

        -- The image carries Zed's General Terms of Service as a license agreement,
        -- and diskutil asks on stdin before accepting it (it has no flag for
        -- this). Declaring a zed: package is the owner's acceptance of those terms
        -- (docs/decisions.md), so answer yes.
        local attached = cmd.exec(
            'mkdir "$MNT" && printf "y\\n" | diskutil image attach --readOnly --nobrowse --mountPoint "$MNT" "$DMG"',
            { env = { MNT = mount, DMG = dmg } }
        )
        device = attached:match("(/dev/disk%d+)")
        if device == nil then
            error("diskutil image attach did not report a device for " .. dmg)
        end

        local app = mount .. "/" .. channel.app
        if not file.exists(app) then
            error("disk image has no " .. channel.app)
        end
        zed.verify(app, channel)

        local env = { DIR = zed.app_dir(), APP = app, STAGING = staging, TARGET = target }
        cmd.exec('mkdir -p "$DIR" && rm -rf "$STAGING" && ditto "$APP" "$STAGING"', { env = env })
        cmd.exec('codesign --verify --deep --strict "$STAGING"', { env = env })
        cmd.exec('mv "$STAGING" "$TARGET"', { env = env })
    end)

    local stderr = io.stderr
    if device ~= nil then
        local eject_ok, eject_err = pcall(cmd.exec, 'diskutil eject "$DEV"', { env = { DEV = device } })
        if not eject_ok then
            stderr:write(string.format("warning: failed to eject %s: %s\n", device, tostring(eject_err)))
        end
    end
    local rm_ok, rm_err = pcall(cmd.exec, 'rm -rf "$WORK" "$STAGING"', { env = { WORK = work, STAGING = staging } })
    if not rm_ok then
        stderr:write(string.format("warning: failed to remove scratch files: %s\n", tostring(rm_err)))
    end
    if not ok then
        error(err, 0)
    end
    print(string.format("installed %s %s to %s", channel.app, release.version, target))
end

--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx MisePackageContext
---@diagnostic disable-next-line: unused
function PLUGIN:PackageInstall(ctx)
    for _, pkg in ipairs(ctx.packages) do
        install(pkg.name, ctx.dry_run == true)
    end
end
