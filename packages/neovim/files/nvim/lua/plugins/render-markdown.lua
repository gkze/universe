-- render-markdown.nvim (rocks.toml; loaded by rocks-config.nvim): in-buffer
-- Markdown rendering (headings, code blocks, lists, tables, callouts, and
-- checkboxes) using Neovim's bundled Tree-sitter Markdown parsers.
-- render-markdown/init.lua returns setmetatable(M, ...), which hides its class
-- from EmmyLua; casting back to `render.md.Init` restores full type checking.
local render_markdown = require("render-markdown") --[[@as render.md.Init]]

render_markdown.setup({})
