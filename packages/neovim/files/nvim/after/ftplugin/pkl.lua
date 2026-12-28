-- rocks-treesitter supplies the parser. Apple prints a warning when its
-- optional nvim-treesitter installer is absent. Keep errors visible.
if vim.fn.exists(":Pkl") == 0 then
    vim.api.nvim_exec2("packadd pkl-neovim", { output = true })
    -- The first FileType event already collected its ftplugins. Neovim's
    -- guarded pkl.vim precedes Apple's on runtimepath, so visit both.
    vim.cmd("runtime! ftplugin/pkl.vim")
end

-- Apple's fold expression calls nvim-treesitter's legacy Vimscript API.
vim.api.nvim_set_option_value("foldexpr", "v:lua.vim.treesitter.foldexpr()", { scope = "local" })
