-- treewalker.nvim (rocks.toml, from git; loaded by rocks-config.nvim): move
-- through the syntax tree and move code with it. It maps no keys; these follow
-- its README for moving (<C-l> takes over Neovim's redraw and clear-highlight
-- key; :nohlsearch still clears). Swaps go on the leader instead of its
-- suggested <C-S-…>, which a terminal sends only with an extended keyboard
-- protocol. Parameters also swap with <leader>a / <leader>A
-- (lua/plugins/nvim-treesitter-textobjects.lua).
require("treewalker").setup({})

--- Treewalker subcommands per key: moves in Normal and Visual mode (Visual
--- extends the selection), swaps in Normal mode.
---@type { key: string, command: string, desc: string, modes: string[] }[]
local KEYS = {
    { key = "<C-k>", command = "Up", desc = "Previous node at this level", modes = { "n", "x" } },
    { key = "<C-j>", command = "Down", desc = "Next node at this level", modes = { "n", "x" } },
    { key = "<C-h>", command = "Left", desc = "Out to the parent node", modes = { "n", "x" } },
    { key = "<C-l>", command = "Right", desc = "In to the child node", modes = { "n", "x" } },
    { key = "<leader>k", command = "SwapUp", desc = "Swap the node with the one above", modes = { "n" } },
    { key = "<leader>j", command = "SwapDown", desc = "Swap the node with the one below", modes = { "n" } },
    { key = "<leader>h", command = "SwapLeft", desc = "Swap the node with the one before", modes = { "n" } },
    { key = "<leader>l", command = "SwapRight", desc = "Swap the node with the one after", modes = { "n" } },
}

for _, map in ipairs(KEYS) do
    vim.keymap.set(map.modes, map.key, "<Cmd>Treewalker " .. map.command .. "<CR>", { desc = map.desc })
end
