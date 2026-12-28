-- Canonical source in mise-zed. hk projects this into standalone plugins.
local cmd = require("cmd")
local file = require("file")

-- Lua's os.rename can replace an empty directory created after file.exists.
-- Darwin checks the destination and renames the bundle in one operation.
local rename_exclusive = [[/usr/bin/swift -e 'import Darwin
if renamex_np(getenv("STAGING")!, getenv("TARGET")!, UInt32(RENAME_EXCL)) != 0 {
    perror("cannot publish")
    exit(1)
}']]

--- Stage a verified bundle on the destination filesystem. Clean only our
--- private staging tree, even if another install wins the rename.
---@param app string
---@param target string
local function publish(app, target)
    local scratch = cmd.exec('mkdir -p "$DIR" && mktemp -d "$DIR/.install.XXXXXX"', {
        env = { DIR = assert(target:match("^(.*)/[^/]+$")) },
    }):gsub("%s+$", "")
    local staged = scratch .. "/staged.app"
    local ok, err = pcall(function()
        local env = { APP = app, STAGING = staged }
        cmd.exec('ditto "$APP" "$STAGING"', { env = env })
        cmd.exec('codesign --verify --deep --strict "$STAGING"', { env = env })
        if file.exists(target) then
            error(target .. " already exists; not overwriting it")
        end
        cmd.exec(rename_exclusive, { env = { STAGING = staged, TARGET = target } })
    end)
    local cleaned, cleanup_err = pcall(cmd.exec, 'rm -rf "$DIR"', { env = { DIR = scratch } })
    if not cleaned then
        local stderr = io.stderr
        stderr:write(string.format("warning: failed to remove %s: %s\n", scratch, tostring(cleanup_err)))
    end
    if not ok then
        error(err, 0)
    end
end

return publish
