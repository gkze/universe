-- nvim-lint (rocks.toml; loaded by rocks-config.nvim): run the linters that
-- have no language server when a file is read and written, as declared in
-- the project's .nvim.lua (exrc):
--   vim.g.linters_by_ft  file type -> nvim-lint's built-in linters
--   vim.g.linters        linter -> fields to override (such as env)
-- Re-sourcing .nvim.lua (after :trust) reapplies the vim.g tables without
-- restarting Neovim.
local lint = require("lint")

-- Preserve each built-in linter before any project override wraps it so
-- reconfiguring after sourcing .nvim.lua stays idempotent.
local base_linters = {}

local function configure()
    lint.linters_by_ft = vim.g.linters_by_ft or {}

    -- Restore removed overrides too, before wrapping the current selection.
    for name, base in pairs(base_linters) do
        lint.linters[name] = base
    end
    base_linters = {}

    -- A built-in linter is a table or a function returning one; either way the
    -- project's fields win.
    for name, overrides in pairs(vim.g.linters or {}) do
        local base = lint.linters[name]
        base_linters[name] = base
        lint.linters[name] = function()
            local linter = type(base) == "function" and base() or base
            return vim.tbl_deep_extend("force", linter, overrides)
        end
    end
end

configure()

local group = vim.api.nvim_create_augroup("nvim-lint", { clear = true })
vim.api.nvim_create_autocmd({ "BufReadPost", "BufWritePost" }, {
    group = group,
    callback = function()
        lint.try_lint()
    end,
})
vim.api.nvim_create_autocmd("SourcePost", {
    group = group,
    pattern = { "*/.nvim.lua", ".nvim.lua" },
    callback = configure,
})
