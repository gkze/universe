local sparkle = require("sparkle")

--- Installs one version into the app directory, verified; see lib/sparkle.lua.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx BackendInstallCtx
---@return BackendInstallResult
---@diagnostic disable-next-line: unused
function PLUGIN:BackendInstall(ctx)
    local target = sparkle.install(ctx.version, ctx.install_path, ctx.download_path, sparkle.options(ctx.options))
    if target ~= nil then
        print(string.format("installed sparkle:%s %s to %s", ctx.tool, ctx.version, target))
    end
    return {}
end
