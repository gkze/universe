-- nvim-treesitter-textobjects (rocks.toml; loaded by rocks-config.nvim):
-- Tree-sitter text objects, motions and swaps. Captures come from upstream's
-- queries plus ../queries/<lang>/textobjects.scm (coverage checked by
-- tests/textobjects_nvim_test.lua).
-- Neovim 0.13 stores #offset! as metadata.offset, but the pinned plugin
-- reads metadata.range. Skip the one-byte shell or LaTeX comment marker.
vim.treesitter.query.add_directive("strip-comment-marker!", function(match, _, _, predicate, metadata)
    local id = predicate[2]
    local row, col, end_row, end_col = assert(match[id][1], "missing comment capture"):range()
    local capture = metadata[id] or {} ---@type vim.treesitter.query.TSMetadata
    capture.range = { row, col + 1, end_row, end_col }
    metadata[id] = capture
end, { force = true })

require("nvim-treesitter-textobjects").setup({
    select = {
        -- from anywhere on the line, jump forward to the next one
        lookahead = true,
        selection_modes = {
            ["@function.outer"] = "V",
            ["@class.outer"] = "V",
        },
    },
    move = { set_jumps = true },
})

local select = require("nvim-treesitter-textobjects.select")
local move = require("nvim-treesitter-textobjects.move")
local swap = require("nvim-treesitter-textobjects.swap")
local repeat_move = require("nvim-treesitter-textobjects.repeatable_move")

--- Text objects: `a<key>` selects `@<group>.outer`, `i<key>` `@<group>.inner`.
--- A group with one capture (`only`) maps both keys to it. Keys avoid Vim's own
--- (`aw`, `as`, `ap`, `ab`, `aB`, `at`, `a(`, `a"`, …) and Neovim 0.12's
--- `an`/`in`.
---@type { key: string, group: string, only?: "inner"|"outer" }[]
local OBJECTS = {
    { key = "f", group = "function" },
    { key = "c", group = "class" },
    { key = "a", group = "parameter" }, -- argument
    { key = "u", group = "call" }, -- usage
    { key = "i", group = "conditional" }, -- if
    { key = "l", group = "loop" },
    { key = "r", group = "return" },
    { key = "=", group = "assignment" },
    { key = "o", group = "block" },
    { key = "/", group = "comment" },
    { key = "@", group = "attribute" },
    { key = "R", group = "regex" },
    { key = "d", group = "number", only = "inner" }, -- digits
    { key = "S", group = "statement", only = "outer" },
}

for _, object in ipairs(OBJECTS) do
    for _, side in ipairs({ { prefix = "a", part = "outer" }, { prefix = "i", part = "inner" } }) do
        local capture = "@" .. object.group .. "." .. (object.only or side.part)
        vim.keymap.set({ "x", "o" }, side.prefix .. object.key, function()
            select.select_textobject(capture, "textobjects")
        end, { desc = "Select " .. capture })
    end
end

--- Motions: ]<key> / [<key> to the next / previous start, ]<KEY> / [<KEY> to
--- the end. Outside diff mode only: there ]c / [c keep jumping between changes.
---@type { key: string, group: string }[]
local MOTIONS = {
    { key = "f", group = "function" },
    { key = "c", group = "class" },
}

---@param lhs string
---@param motion fun()
---@param desc string
local function map_motion(lhs, motion, desc)
    vim.keymap.set({ "n", "x", "o" }, lhs, function()
        if vim.wo.diff then
            vim.cmd.normal({ args = { vim.v.count1 .. lhs }, bang = true })
        else
            motion()
        end
    end, { desc = desc })
end

for _, motion in ipairs(MOTIONS) do
    local capture = "@" .. motion.group .. ".outer"
    local upper = motion.key:upper()
    map_motion("]" .. motion.key, function()
        move.goto_next_start(capture, "textobjects")
    end, "Next " .. motion.group .. " start")
    map_motion("[" .. motion.key, function()
        move.goto_previous_start(capture, "textobjects")
    end, "Previous " .. motion.group .. " start")
    map_motion("]" .. upper, function()
        move.goto_next_end(capture, "textobjects")
    end, "Next " .. motion.group .. " end")
    map_motion("[" .. upper, function()
        move.goto_previous_end(capture, "textobjects")
    end, "Previous " .. motion.group .. " end")
end

-- Repeat the last motion with ; (forward) and , (backward), f/F/t/T included
vim.keymap.set({ "n", "x", "o" }, ";", repeat_move.repeat_last_move_next)
vim.keymap.set({ "n", "x", "o" }, ",", repeat_move.repeat_last_move_previous)
for key, expr in pairs({
    f = repeat_move.builtin_f_expr,
    F = repeat_move.builtin_F_expr,
    t = repeat_move.builtin_t_expr,
    T = repeat_move.builtin_T_expr,
}) do
    vim.keymap.set({ "n", "x", "o" }, key, expr, { expr = true })
end

-- Swap the parameter under the cursor with the next / previous one
vim.keymap.set("n", "<leader>a", function()
    swap.swap_next("@parameter.inner")
end, { desc = "Swap with next parameter" })
vim.keymap.set("n", "<leader>A", function()
    swap.swap_previous("@parameter.inner")
end, { desc = "Swap with previous parameter" })
