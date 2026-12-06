local apple_sdk = require("apple_sdk")

--- Exports SDKROOT pointing at the installed MacOSX*.sdk directory. Leaves
--- DEVELOPER_DIR unset so xcrun can still locate Xcode-only tools (actool,
--- ibtoold, xcodebuild) when full Xcode is installed alongside the pinned SDK.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx BackendExecEnvCtx
---@return BackendExecEnvResult
---@diagnostic disable-next-line: unused
function PLUGIN:BackendExecEnv(ctx)
    return { env_vars = apple_sdk.exec_env(ctx.install_path) }
end
