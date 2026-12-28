-- conform.nvim (rocks.toml; loaded by rocks-config.nvim): global defaults for
-- the languages and formats this machine uses, overridden by what a project
-- declares in its .nvim.lua (exrc):
--   vim.g.formatters_by_ft       file type -> command-line formatters ("_":
--                                file types with none, kept from those below)
--   vim.g.formatters             formatter definitions and adjustments
--   vim.g.lsp_formatters         file type -> the one language server that
--                                formats it (Zed's { "language_server" })
--   vim.g.code_actions_on_format file type -> code action kinds applied first
-- Formatting runs on save, through :Format [range] and <leader>f, and through
-- gq (lua/formatting.lua). Re-sourcing .nvim.lua (after :trust) reapplies the
-- vim.g tables without restarting Neovim.
local conform = require("conform")
local formatting = require("formatting")

-- File types whose whitespace is content: a diff's context line can be a
-- single space, so the "_" fallback (such as trim_whitespace) never touches
-- them.
local VERBATIM = { diff = true }

-- Global defaults: formatters already installed globally (jq, tombi, rustfmt,
-- xmllint, plus conform's pure-Lua whitespace trimmers) work anywhere; repo
-- formatters run automatically whenever their binary is on PATH. A project's
-- vim.g.formatters_by_ft or vim.g.lsp_formatters overrides these per file type.
local DEFAULT_FORMATTERS_BY_FT = {
    bash = { "shfmt" },
    c = { "clang_format" },
    javascript = { "oxfmt" },
    javascriptreact = { "oxfmt" },
    json = function(bufnr)
        return conform.get_formatter_info("oxfmt", bufnr).available and { "oxfmt" } or { "jq" }
    end,
    jsonc = { "oxfmt" },
    lua = { "stylua" },
    markdown = { "rumdl" },
    pkl = { "pkl_format" },
    python = { "ruff_format" },
    rust = { "rustfmt" },
    sh = { "shfmt" },
    swift = { "swift" },
    toml = { "tombi" },
    typescript = { "oxfmt" },
    typescriptreact = { "oxfmt" },
    xml = { "xmllint" },
    yaml = { "yamlfmt" },
    zsh = { "shfmt" },
    ["_"] = { "trim_whitespace", "trim_newlines" },
}

-- Formatter definitions conform.nvim 9.1.0 does not ship built in.
local DEFAULT_FORMATTERS = {
    oxfmt = { command = "oxfmt", args = { "--stdin-filepath", "$FILENAME" }, stdin = true },
    -- Exit code 11: pkl format changed something.
    pkl_format = { command = "pkl", args = { "format", "-" }, stdin = true, exit_codes = { 0, 11 } },
    rumdl = { command = "rumdl", args = { "fmt", "--silent", "--stdin-filename", "$FILENAME", "-" }, stdin = true },
}

--- Merged formatters_by_ft: defaults overlaid with the project's
--- vim.g.formatters_by_ft, with defaults dropped for file types a project's
--- language server formats (vim.g.lsp_formatters) and "_" kept from those
--- and from VERBATIM.
---@return table<string, conform.FiletypeFormatter>
local function formatters_by_ft()
    local project = vim.g.formatters_by_ft or {}
    local lsp = vim.g.lsp_formatters or {}
    local by_ft = vim.tbl_extend("force", vim.deepcopy(DEFAULT_FORMATTERS_BY_FT), vim.deepcopy(project))
    for filetype in pairs(lsp) do
        if project[filetype] == nil then
            by_ft[filetype] = nil
        end
    end
    local fallback = by_ft["_"]
    ---@param bufnr integer
    ---@return conform.FiletypeFormatter
    by_ft["_"] = function(bufnr)
        local filetype = vim.bo[bufnr].filetype
        return ((vim.g.lsp_formatters or {})[filetype] or VERBATIM[filetype]) and {} or fallback
    end
    return by_ft
end

--- Apply (or reapply, after sourcing .nvim.lua) conform's configuration from
--- defaults and vim.g. Resetting conform's tables prevents stale entries from
--- surviving conform.setup's tbl_extend merge.
local function configure()
    conform.formatters_by_ft = {}
    conform.formatters = {}
    conform.setup({
        formatters_by_ft = formatters_by_ft(),
        formatters = vim.tbl_deep_extend("force", vim.deepcopy(DEFAULT_FORMATTERS), vim.g.formatters or {}),
        ---@param bufnr integer
        format_on_save = function(bufnr)
            formatting.apply_code_actions(bufnr)
            return formatting.options(bufnr)
        end,
    })
end

configure()

vim.api.nvim_create_autocmd("SourcePost", {
    group = vim.api.nvim_create_augroup("conform-project-reload", { clear = true }),
    pattern = { "*/.nvim.lua", ".nvim.lua" },
    callback = configure,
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
