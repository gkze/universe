-- aerial.nvim (rocks.toml; loaded by rocks-config.nvim): the symbol outline,
-- a sidebar on the right toggled with <leader>o. Symbols come from the
-- buffer's language server, or from its Tree-sitter parser where no server
-- provides them. The file explorer is on the left (lua/plugins/neo-tree.lua).
require("aerial").setup({
    layout = {
        default_direction = "right",
        placement = "edge", -- the editor's right edge, whatever the splits
    },
    attach_mode = "global", -- one outline, following the current window
    nerd_font = false, -- text labels ([F], [C], …), as neo-tree's glyphs
    show_guides = true,
})

vim.keymap.set("n", "<leader>o", function()
    require("aerial").toggle({ focus = false })
end, { desc = "Toggle the symbol outline" })
