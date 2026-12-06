local apple_sdk = require("apple_sdk")

--- Downloads, cryptographically verifies, and unpacks one pinned macOS SDK into
--- ctx.install_path without sudo; see lib/apple_sdk.lua.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx BackendInstallCtx
---@return BackendInstallResult
---@diagnostic disable-next-line: unused
function PLUGIN:BackendInstall(ctx)
    local installed =
        apple_sdk.install(ctx.tool, ctx.version, ctx.install_path, ctx.download_path, apple_sdk.options(ctx.options))
    print(
        string.format(
            "installed apple-sdk:%s %s (%s) to %s",
            ctx.tool,
            ctx.version,
            installed.sdk_name,
            installed.sdk_path
        )
    )
    return {}
end
