-- treesj (rocks.toml, from git; loaded by rocks-config.nvim): split a syntax
-- node (arguments, a table, an object, an array…) across lines, or join it
-- onto one, with gS. Its own keys are off: they hard-code <space> rather than
-- the leader and claim `<space>s` and `<space>j`. `gS` is splitjoin.vim's and
-- mini.splitjoin's key, unmapped in Neovim; . repeats it.
require("treesj").setup({ use_default_keymaps = false })

vim.keymap.set("n", "gS", function()
    require("treesj").toggle()
end, { desc = "Split or join the syntax node" })
