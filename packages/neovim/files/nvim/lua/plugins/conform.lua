-- conform.nvim (rocks.toml; loaded by rocks-config.nvim): format with what the
-- project declares in its .nvim.lua, which runs first (exrc):
--   vim.g.formatters_by_ft       file type -> command-line formatters ("_":
--                                file types with none, kept from those below)
--   vim.g.formatters             formatter definitions and adjustments
--   vim.g.lsp_formatters         file type -> the one language server that
--                                formats it (Zed's { "language_server" })
--   vim.g.code_actions_on_format file type -> code action kinds applied first
-- A file type with none of these is left as it is. Formatting runs on save,
-- through :Format [range] and <leader>f, and through gq (lua/formatting.lua).
local conform = require("conform")
local formatting = require("formatting")

-- File types whose whitespace is content: a diff's context line can be a
-- single space, so the project's "_" fallback (such as trim_whitespace)
-- never touches them.
local VERBATIM = { diff = true }

--- The project's formatters_by_ft, with its "_" fallback (formatters for file
--- types that have none) kept from file types a language server formats
--- (conform would run the fallback instead of the server) and from VERBATIM.
---@return table<string, conform.FiletypeFormatter>
local function formatters_by_ft()
    local by_ft = vim.deepcopy(vim.g.formatters_by_ft or {})
    local fallback = by_ft["_"]
    if fallback then
        by_ft["_"] = function(bufnr)
            local filetype = vim.bo[bufnr].filetype
            return ((vim.g.lsp_formatters or {})[filetype] or VERBATIM[filetype]) and {} or fallback
        end
    end
    return by_ft
end

conform.setup({
    formatters_by_ft = formatters_by_ft(),
    formatters = vim.g.formatters,
    ---@param bufnr integer
    format_on_save = function(bufnr)
        formatting.apply_code_actions(bufnr)
        return formatting.options(bufnr)
    end,
})

-- gq{motion}, gqq and Visual gq format through conform; global, so a
-- language server attaching later doesn't replace it with vim.lsp.formatexpr
vim.o.formatexpr = "v:lua.require'formatting'.formatexpr()"

vim.api.nvim_create_user_command("Format", function(args)
    if args.range == 0 then
        formatting.format()
    else
        formatting.format(args.line1, args.line2)
    end
end, { range = true, desc = "Format the buffer or the range" })

vim.keymap.set("n", "<leader>f", formatting.format, { desc = "Format the buffer" })
vim.keymap.set("x", "<leader>f", function()
    vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "nx", false)
    formatting.format(vim.fn.line("'<"), vim.fn.line("'>"))
end, { desc = "Format the selection" })
