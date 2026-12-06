local sparkle = require("sparkle")

--- Removes the app when mise removes its version, unless a newer install has
--- already replaced it; see lib/sparkle.lua.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx BackendUninstallCtx
---@diagnostic disable-next-line: unused
function PLUGIN:BackendUninstall(ctx)
    sparkle.uninstall(ctx.install_path)
end
