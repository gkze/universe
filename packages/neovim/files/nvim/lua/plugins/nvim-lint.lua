-- nvim-lint (rocks.toml; loaded by rocks-config.nvim): run the linters that
-- have no language server when a file is read and written, as declared in
-- the project's .nvim.lua, which runs first (exrc):
--   vim.g.linters_by_ft  file type -> nvim-lint's built-in linters
--   vim.g.linters        linter -> fields to override (such as env)
local lint = require("lint")

lint.linters_by_ft = vim.g.linters_by_ft or {}

-- A built-in linter is a table or a function returning one; either way the
-- project's fields win.
for name, overrides in pairs(vim.g.linters or {}) do
    local base = lint.linters[name]
    lint.linters[name] = function()
        local linter = type(base) == "function" and base() or base
        return vim.tbl_deep_extend("force", linter, overrides)
    end
end

vim.api.nvim_create_autocmd({ "BufReadPost", "BufWritePost" }, {
    group = vim.api.nvim_create_augroup("nvim-lint", {}),
    callback = function()
        lint.try_lint()
    end,
})
