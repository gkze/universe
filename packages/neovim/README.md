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
- **[Pkl](https://pkl-lang.org/)** works outside trusted projects too.
  [Apple's plugin](https://github.com/apple/pkl-neovim) loads on the
  [first Pkl buffer](files/nvim/after/ftplugin/pkl.lua) and starts
  [pkl-lsp](https://github.com/apple/pkl-lsp) with the
  [mise-managed tools](mise.toml). Use `:Pkl syncProjects` to refresh
  project dependencies. Formatting uses `pkl format -` on the current buffer.
- **[Blood](https://blood-lang.org) and [Quint](https://quint-lang.org)**
  highlighting and text objects, from
  [Anomaly's](https://github.com/anomalyco/tree-sitter-blood) and
  [LegacyCodeHQ's](https://github.com/LegacyCodeHQ/tree-sitter-quint) grammars.
  Neither is on LuaRocks, so `rocks.toml` compiles them from pinned commits, and
  [`git_grammar.lua`](files/nvim/lua/git_grammar.lua) registers their
  highlights. The [shared Blood pin](../repository-policy/package.json)
  supplies its revision here and in [Zed](../zed-blood).
  Projects enable the language servers themselves.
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
  The [Bash](https://www.gnu.org/software/bash/) and [Zsh](https://www.zsh.org/)
  parsers share [query extensions](files/nvim/queries/zsh/textobjects.scm)
  and a [coverage sample](tests/textobjects_nvim_test.lua).
- **Structural editing** over the same trees:
  [treesj](https://github.com/Wansmer/treesj) splits a node (arguments, a
  table, an object) across lines or joins it onto one with `gS`;
  [treewalker.nvim](https://github.com/aaronik/treewalker.nvim) moves to the
  previous or next node at the same level with `<C-k>`/`<C-j>`, out to the
  parent with `<C-h>` and in to the child with `<C-l>` (Neovim's redraw key;
  `:nohlsearch` still clears), and swaps the node with its neighbour with
  `<leader>k`/`<leader>j` (lines) and `<leader>h`/`<leader>l` (siblings on a
  line). Tested in
  [`tests/structural_editing_nvim_test.lua`](tests/structural_editing_nvim_test.lua).
- **Coverage, tested:**
  [`tests/textobjects_nvim_test.lua`](tests/textobjects_nvim_test.lua) lists
  every installed parser with the constructs it lacks and why; every other
  construct must be defined and must match its sample.
- **Markdown rendering:**
  [render-markdown.nvim](https://github.com/MeanderingProgrammer/render-markdown.nvim)
  renders headings, code blocks, tables, callouts and checkboxes inline in
  Markdown buffers using Neovim's bundled Tree-sitter parsers (with Catppuccin
  highlights).
- **Diagnostics:** Neovim's native `virtual_lines` renders full multi-line
  diagnostics inline below the cursor line (`severity_sort` on), `gl` and `gL`
  open rounded diagnostic floats for the current line or cursor, and `<leader>d`
  toggles [trouble.nvim](https://github.com/folke/trouble.nvim)'s live,
  file-grouped diagnostics list (plain Unicode/ASCII glyphs, no Nerd Font).
  Tested in [`tests/diagnostics_nvim_test.lua`](tests/diagnostics_nvim_test.lua).
- **Completion:** [blink.cmp](https://github.com/Saghen/blink.cmp) completes
  from the language server, the buffer, snippets and its built-in `path`
  source for OS file paths (relative to the current file, `~/`, `$VAR/` and
  absolute paths). Ghost text, signature help and the keymaps (Enter accepts,
  Tab/S-Tab navigate, C-Tab/C-S-Tab move through snippets) are in
  [`lua/plugins/blink-cmp.lua`](files/nvim/lua/plugins/blink-cmp.lua); the
  pinned commit's Rust fuzzy matcher is built with Cargo. Tested in
  [`tests/completion_nvim_test.lua`](tests/completion_nvim_test.lua).
- **Editor display:** every line shows its absolute and relative number side
  by side ([`files/nvim/lua/statuscolumn.lua`](files/nvim/lua/statuscolumn.lua),
  tested in
  [`tests/statuscolumn_nvim_test.lua`](tests/statuscolumn_nvim_test.lua)),
  rulers after columns 80 and 100, and whitespace marked by kind, as in Zed.
- **`~/.config/nvim`**, linked as a whole directory to
  [`files/nvim`](files/nvim), so `:Rocks install`, `update` and `prune`
  rewrite [`rocks.toml`](files/nvim/rocks.toml) here, ready to commit.
- **Formatting and project tools on save:**
  [`lua/plugins/conform.lua`](files/nvim/lua/plugins/conform.lua) configures
  [conform.nvim](https://github.com/stevearc/conform.nvim) with global default
  formatters for the machine's file types (`jq` for JSON, `tombi` for TOML,
  `rustfmt` for Rust, `xmllint` for XML, plus repo formatters such as `oxfmt`,
  `stylua`, `shfmt`, `yamlfmt`, `pkl`, `rumdl`, `swift`, `ruff_format`, and
  `clang_format` whenever on `PATH`, and `trim_whitespace`/`trim_newlines` as
  the `"_"` fallback, never on diffs). With `exrc` on, a repository's
  `.nvim.lua` (`:trust` it once) enables its language servers through
  [nvim-lspconfig](https://github.com/neovim/nvim-lspconfig)'s configs and
  overrides those defaults via `vim.g` tables that
  [`lua/plugins/conform.lua`](files/nvim/lua/plugins/conform.lua) and
  [`lua/plugins/nvim-lint.lua`](files/nvim/lua/plugins/nvim-lint.lua) read (and
  reapply on `SourcePost` if `.nvim.lua` is sourced after startup):
  conform.nvim formats on save (a command-line formatter, or the one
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

[`rocks.toml`](files/nvim/rocks.toml) pins plugins to exact versions or full
commit hashes for plugins installed from Git.
