# neovim

[Neovim](https://neovim.io) with [rocks.nvim](https://github.com/nvim-neorocks/rocks.nvim), which
installs plugins as [LuaRocks](https://luarocks.org) packages.

## What it provides

- **Tools:** Neovim, LuaRocks and [LuaJIT](https://luajit.org) (both from [conda-forge](https://conda-forge.org)), and the
  [tree-sitter](https://tree-sitter.github.io/tree-sitter/) CLI. Native rocks must build against Lua 5.1 headers to load in
  Neovim's LuaJIT, and [`files/nvim/init.lua`](files/nvim/init.lua) points
  rocks.nvim at that install. The tree-sitter CLI builds parser rocks that
  have no prebuilt binary for the platform.
- **Plugins** (declared in [`rocks.toml`](files/nvim/rocks.toml)):
  `rocks-config.nvim` loads each plugin's settings from
  [`files/nvim/lua/plugins`](files/nvim/lua/plugins); `rocks-git.nvim` installs
  plugins that aren't on LuaRocks; [Catppuccin](https://catppuccin.com) follows the terminal's light or
  dark background (Latte, Frappé).
- **Sidebars:** `<leader>e` toggles the file explorer on the left
  ([neo-tree](https://github.com/nvim-neo-tree/neo-tree.nvim), replacing
  netrw; tabs across its top switch between files, open buffers and git
  status; git-ignored files and `.git` hidden), and `<leader>o` the symbol
  outline on the right ([Aerial](https://github.com/stevearc/aerial.nvim),
  from the language server or else the Tree-sitter parser). Both draw
  ASCII, arrows, shapes and box drawing, so they need no Nerd Font. Tested
  in [`tests/sidebars_nvim_test.lua`](tests/sidebars_nvim_test.lua).
- **Tree-sitter highlighting** through rocks-treesitter.nvim, for every file
  type with a parser. Parsers for the repository's formats are declared in
  `rocks.toml`; others prompt on first open and are added there.
- **Tree-sitter text objects, motions and swaps** through
  [nvim-treesitter-textobjects](https://github.com/nvim-treesitter/nvim-treesitter-textobjects), mapped in
  [`files/nvim/lua/plugins/nvim-treesitter-textobjects.lua`](files/nvim/lua/plugins/nvim-treesitter-textobjects.lua):
  `a`/`i` plus `f` function, `c` class, `a` parameter, `u` call, `i`
  conditional, `l` loop, `r` return, `=` assignment, `o` block, `/` comment,
  `@` attribute, `R` regex, `d` number, `S` statement; `]f`/`[f` and `]c`/`[c`
  to the next or previous function or class (capitals for the end), repeated
  with `;` and `,`; `<leader>a`/`<leader>A` swap parameters.
  [`files/nvim/queries`](files/nvim/queries) extends upstream's queries
  where they fall short (Neovim's query path, so it can't sit by module).
- **Coverage, tested:**
  [`tests/textobjects_nvim_test.lua`](tests/textobjects_nvim_test.lua) lists
  every installed parser with the constructs it lacks and why; every other
  construct must be defined and must match its sample.
- **Editor display:** every line shows its absolute and relative number side
  by side ([`files/nvim/lua/statuscolumn.lua`](files/nvim/lua/statuscolumn.lua),
  tested in
  [`tests/statuscolumn_nvim_test.lua`](tests/statuscolumn_nvim_test.lua)),
  rulers after columns 80 and 100, and whitespace marked by kind, as in Zed.
- **`~/.config/nvim`**, linked as a whole directory to
  [`files/nvim`](files/nvim), so `:Rocks install`, `update` and `prune`
  rewrite [`rocks.toml`](files/nvim/rocks.toml) here, ready to commit.
- **A project's tools on save:** with `exrc` on, a repository's `.nvim.lua`
  (`:trust` it once) enables its language servers through
  [nvim-lspconfig](https://github.com/neovim/nvim-lspconfig)'s configs and
  fills `vim.g` tables that
  [`lua/plugins/conform.lua`](files/nvim/lua/plugins/conform.lua) and
  [`lua/plugins/nvim-lint.lua`](files/nvim/lua/plugins/nvim-lint.lua) read:
  [conform.nvim](https://github.com/stevearc/conform.nvim) formats on save (a command-line formatter, or the one
  language server named for the file type, after the code actions listed for
  it, [`lua/code_actions.lua`](files/nvim/lua/code_actions.lua)), and
  [nvim-lint](https://github.com/mfussenegger/nvim-lint) runs the linters with no server on read and write. The same
  formatting runs on demand
  ([`lua/formatting.lua`](files/nvim/lua/formatting.lua), tested in
  [`tests/formatting_nvim_test.lua`](tests/formatting_nvim_test.lua)):
  `<leader>f` or `:Format` formats the buffer as saving does, `:[range]Format`
  and Visual `<leader>f` a range, and `gq` with any motion or text object
  (`gqq`, `gqaf`, `gggqG`) goes through conform too. A project's `"_"`
  formatters (this repository's trim whitespace, as hk does) cover file
  types with no formatter, never one a language server formats or a diff.
  Plugins load after `.nvim.lua` runs, so it declares data and requires
  nothing.
- **Zsh completions**, in [`completions.toml`](completions.toml).

Plugins are pinned to exact versions in `rocks.toml`, and plugins from git
(Catppuccin, nvim-treesitter-textobjects) to a full commit.
