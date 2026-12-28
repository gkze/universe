-- blink.cmp (rocks.toml; loaded by rocks-config.nvim): completion from LSP,
-- buffer, snippets and the built-in path source for OS file paths (relative
-- to the current file, ~/, $VAR/ and absolute paths). Default sources are
-- lsp, path, snippets, and buffer; the keymaps accept with Enter, navigate
-- with Tab/S-Tab and scroll documentation with C-d/C-f.
-- missing-fields is off in this file: blink.cmp's partial config types
-- inherit exact classes with every field required, nested tables included,
-- though setup() deep-merges a partial config into its defaults.
---@diagnostic disable: missing-fields
require("blink.cmp").setup({
    completion = {
        ghost_text = { enabled = true },
        trigger = { prefetch_on_insert = true },
        documentation = { auto_show = true, auto_show_delay_ms = 100 },
    },
    keymap = {
        ["<Enter>"] = { "select_and_accept", "fallback" },
        ["<Tab>"] = { "select_next", "fallback" },
        ["<S-Tab>"] = { "select_prev", "fallback" },
        ["<C-d>"] = { "scroll_documentation_down" },
        ["<C-f>"] = { "scroll_documentation_up" },
        ["<C-Tab>"] = { "snippet_forward", "fallback" },
        ["<C-S-Tab>"] = { "snippet_backward", "fallback" },
    },
    signature = { enabled = true },
} --[[@as blink.cmp.Config]])
