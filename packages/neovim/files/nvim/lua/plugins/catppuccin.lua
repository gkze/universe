-- Catppuccin (rocks.toml; loaded by rocks-config.nvim). Latte when the
-- terminal is light, Frappé when it's dark, matching Starship and Rex:
-- "auto" follows 'background', which Neovim sets from the terminal.
require("catppuccin").setup({
    flavour = "auto",
    background = { light = "latte", dark = "frappe" },
    integrations = {
        lsp_trouble = true,
        native_lsp = {
            enabled = true,
            inlay_hints = { background = true },
        },
        render_markdown = true,
    },
})
vim.cmd.colorscheme("catppuccin")
