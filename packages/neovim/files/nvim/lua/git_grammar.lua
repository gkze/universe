-- Tree-sitter grammars installed from git (rocks.toml) keep their highlights in
-- queries/, not in the queries/<language>/ Neovim searches, so register them
-- from there. They follow Zed's capture names: rename those Neovim's color
-- schemes don't know.
local captures = {
    ["comment.doc"] = "comment.documentation",
    error = "comment.error",
    ["variable.special"] = "variable.builtin",
    variant = "constructor",
}

local M = {}

--- Register a grammar's own highlights, if its parser is installed.
---@param language string
function M.register(language)
    local parser = vim.api.nvim_get_runtime_file(("parser/%s.so"):format(language), false)[1]
    if not parser then
        return
    end
    local queries = vim.fs.joinpath(vim.fs.dirname(vim.fs.dirname(parser)), "queries", "highlights.scm")
    local highlights = table.concat(vim.fn.readfile(queries), "\n"):gsub("@([%w_.]+)", function(name)
        return "@" .. (captures[name] or name)
    end)
    vim.treesitter.query.set(language, "highlights", highlights)
end

return M
