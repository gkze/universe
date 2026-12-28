-- trouble.nvim (rocks.toml; loaded by rocks-config.nvim): live-updating
-- diagnostics and LSP lists grouped by file, toggled with <leader>d.
--
-- Glyphs are ASCII, basic arrows and box drawing so they render without a Nerd
-- Font (as neo-tree.lua and aerial.lua do); file_icon is cleared because
-- nvim-web-devicons (pulled in by neo-tree) would otherwise draw Nerd Font
-- icons beside filenames.
-- trouble/init.lua returns setmetatable(M, ...), which hides its class from
-- EmmyLua; casting back to `trouble` restores full type checking.
local trouble = require("trouble") --[[@as trouble]]

-- trouble.Config marks every default field required even though setup() merges
-- partial tables into defaults.
---@diagnostic disable-next-line: missing-fields
trouble.setup({
    formatters = {
        file_icon = function()
            return ""
        end,
    },
    icons = {
        indent = {
            fold_open = "▼ ",
            fold_closed = "▶ ",
        },
        folder_closed = "▶ ",
        folder_open = "▼ ",
        kinds = {
            Array = "[A] ",
            Boolean = "[B] ",
            Class = "[C] ",
            Constant = "[c] ",
            Constructor = "[+] ",
            Enum = "[E] ",
            EnumMember = "[e] ",
            Event = "[!] ",
            Field = "[f] ",
            File = "[F] ",
            Function = "[fn] ",
            Interface = "[I] ",
            Key = "[k] ",
            Method = "[m] ",
            Module = "[M] ",
            Namespace = "[N] ",
            Null = "[0] ",
            Number = "[#] ",
            Object = "[O] ",
            Operator = "[o] ",
            Package = "[P] ",
            Property = "[p] ",
            String = "[s] ",
            Struct = "[S] ",
            TypeParameter = "[T] ",
            Variable = "[v] ",
        },
    },
} --[[@as trouble.Config]])

vim.keymap.set("n", "<leader>d", function()
    trouble.toggle("diagnostics")
end, { desc = "Toggle diagnostics list" })
