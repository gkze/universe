-- Structural editing (files/nvim/lua/plugins/treesj.lua and treewalker.lua):
-- gS splits and joins a node, <C-h/j/k/l> move between nodes, and
-- <leader>h/j/k/l swap them, on a Lua buffer (Neovim ships the parser). Runs
-- inside Neovim with LuaUnit on LUA_PATH (hk's nvim-test step), against the
-- plugins its rocks installed.
local lu = require("luaunit")

-- This file is <package>/tests/structural_editing_nvim_test.lua
local source = assert(debug.getinfo(1, "S"), "no source information").source:sub(2)
local package_dir = vim.fs.dirname(vim.fs.dirname(vim.fn.fnamemodify(source, ":p")))
local config = vim.fs.joinpath(package_dir, "files", "nvim")
local start = vim.fs.joinpath(vim.fn.stdpath("data") --[[@as string]], "site", "pack", "rocks", "start")
for _, plugin in ipairs({ "treesj", "treewalker" }) do
    vim.opt.runtimepath:append(vim.fs.joinpath(start, plugin))
end
-- The :Treewalker command (a plugin/ file, which a runtime path added after
-- startup doesn't load)
vim.cmd.source(vim.fs.joinpath(start, "treewalker", "plugin", "init.lua"))

vim.g.mapleader = " "
vim.o.shiftwidth = 4
vim.o.expandtab = true
for _, plugin in ipairs({ "treesj", "treewalker" }) do
    dofile(vim.fs.joinpath(config, "lua", "plugins", plugin .. ".lua"))
end

local FUNCTIONS = {
    "local function a()",
    "    return 1",
    "end",
    "",
    "local function b()",
    "    return f(x, y, z)",
    "end",
}

--- Parse the current buffer's syntax tree.
local function parse()
    assert(vim.treesitter.get_parser(0), "no parser"):parse()
end

--- A Lua buffer holding the given lines, highlighted with Tree-sitter, the
--- cursor at row, col (1-based row, 0-based column).
---@param lines string[]
---@param row integer
---@param col integer
local function buffer(lines, row, col)
    vim.api.nvim_set_current_buf(vim.api.nvim_create_buf(true, false))
    vim.bo.filetype = "lua"
    vim.api.nvim_buf_set_lines(0, 0, -1, false, lines)
    vim.treesitter.start(0, "lua")
    -- Parse now: in the editor the highlighter has parsed by the first redraw,
    -- and treewalker reads the tree without parsing; a headless run never
    -- redraws.
    parse()
    vim.api.nvim_win_set_cursor(0, { row, col })
end

--- Press keys, then reparse, as the next redraw would in the editor.
---@param keys string
local function press(keys)
    vim.api.nvim_feedkeys(vim.keycode(keys), "x", false)
    parse()
end

---@return string[]
local function lines()
    return vim.api.nvim_buf_get_lines(0, 0, -1, false)
end

local TestStructuralEditing = {}

function TestStructuralEditing.test_gS_splits_then_joins()
    buffer(FUNCTIONS, 6, 14) -- on the argument list
    press("gS")
    lu.assertEquals(
        vim.list_slice(lines(), 6, 10),
        { "    return f(", "        x,", "        y,", "        z", "    )" }
    )
    press("gS")
    lu.assertEquals(lines(), FUNCTIONS)
end

function TestStructuralEditing.test_moves_between_sibling_nodes()
    buffer(FUNCTIONS, 5, 0)
    press("<C-k>")
    lu.assertEquals(vim.api.nvim_win_get_cursor(0), { 1, 0 })
    press("<C-j>")
    lu.assertEquals(vim.api.nvim_win_get_cursor(0), { 5, 0 })
end

function TestStructuralEditing.test_moves_into_and_out_of_a_node()
    buffer(FUNCTIONS, 5, 0)
    press("<C-l>")
    lu.assertEquals(vim.api.nvim_win_get_cursor(0)[1], 6) -- into the body
    press("<C-h>")
    -- Back to the function.
    lu.assertEquals(vim.api.nvim_win_get_cursor(0)[1], 5)
end

function TestStructuralEditing.test_swaps_a_node_with_its_neighbour()
    buffer(FUNCTIONS, 5, 0)
    press("<leader>k")
    lu.assertEquals(lines(), {
        "local function b()",
        "    return f(x, y, z)",
        "end",
        "",
        "local function a()",
        "    return 1",
        "end",
    })
    press("<leader>j")
    lu.assertEquals(lines(), FUNCTIONS)
end

function TestStructuralEditing.test_swaps_arguments_sideways()
    buffer(FUNCTIONS, 6, 13) -- on x
    press("<leader>l")
    lu.assertEquals(lines()[6], "    return f(y, x, z)")
    press("<leader>h")
    lu.assertEquals(lines()[6], "    return f(x, y, z)")
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestStructuralEditing", TestStructuralEditing } }))
