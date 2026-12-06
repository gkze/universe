--- An app adds nothing to the environment: it lives in the app directory, not
--- on PATH. mise still adds install_path/bin, which doesn't exist.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param _ctx BackendExecEnvCtx
---@return BackendExecEnvResult
---@diagnostic disable-next-line: unused
function PLUGIN:BackendExecEnv(_ctx)
    return { env_vars = {} }
end
