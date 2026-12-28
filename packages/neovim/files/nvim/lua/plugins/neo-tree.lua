-- neo-tree.nvim (rocks.toml; loaded by rocks-config.nvim): the file explorer,
-- a sidebar on the left toggled with <leader>e, with tabs across its top for
-- its three sources (files, open buffers, git status; < and > switch). The
-- symbol outline is on the right (lua/plugins/aerial.lua). init.lua turns off
-- netrw, which neo-tree replaces, before any plugin loads.
--
-- Glyphs are ASCII, basic arrows, geometric shapes and box drawing that
-- monospace fonts commonly include, so they render in the terminal's own
-- font: the defaults are Nerd Font icons (boxes without one) and symbols
-- (✚ ✖ ▏ ▕ ➛) that come from a fallback font.
-- missing-fields is off in this file: neo-tree types its config `(partial)`
-- (LuaLS: every field optional, defaults filled in by setup), which EmmyLua
-- reads as every field required, nested tables included.
---@diagnostic disable: missing-fields
require("neo-tree").setup({
    source_selector = {
        winbar = true,
        separator = "│",
        sources = {
            { source = "filesystem", display_name = " Files " },
            { source = "buffers", display_name = " Buffers " },
            { source = "git_status", display_name = " Git " },
        },
    },
    default_component_configs = {
        indent = { expander_collapsed = "▶", expander_expanded = "▼" },
        icon = {
            -- Folders get arrows; files a blank, so names line up below them
            folder_closed = "▶",
            folder_open = "▼",
            folder_empty = "▷",
            folder_empty_open = "▽",
            default = " ",
            selected = "■",
            -- No per-file-type icons: the default provider takes them from
            -- nvim-web-devicons (a dependency of the neo-tree rock), which
            -- draws Nerd Font glyphs
            provider = function() end,
        },
        git_status = {
            symbols = {
                -- What changed…
                added = "+",
                modified = "~",
                deleted = "−",
                renamed = "→",
                untracked = "?",
                ignored = "◌",
                conflict = "≠",
                -- …and whether it's staged: • when it is, nothing when not
                staged = "•",
                unstaged = "",
            },
        },
        symlink_target = { text_format = " → %s" },
    },
    filesystem = {
        filtered_items = {
            hide_dotfiles = false, -- dotfiles are configuration here
            hide_gitignored = true, -- hide what git ignores, as hk skips it
            -- and git's own directory, as Zed does
            hide_by_name = { ".git", ".DS_Store" },
        },
        follow_current_file = { enabled = true }, -- reveal the current file
        -- `a/b/c` on one line when `a` and `b` hold one folder each
        group_empty_dirs = true,
        use_libuv_file_watcher = true, -- refresh when files change on disk
    },
    buffers = { follow_current_file = { enabled = true } },
})

vim.keymap.set("n", "<leader>e", function()
    require("neo-tree.command").execute({ toggle = true, reveal = true })
end, { desc = "Toggle the file explorer" })
