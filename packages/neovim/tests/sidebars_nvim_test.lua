-- Sidebars (files/nvim/lua/plugins/neo-tree.lua and aerial.lua): <leader>e
-- toggles the file explorer at the left edge, with its source tabs and no
-- Nerd Font icons, and <leader>o the symbol outline at the right edge, each
-- without the other. Runs inside Neovim with LuaUnit on LUA_PATH (hk's
-- nvim-test step), against the plugins its rocks installed.
local lu = require("luaunit")

-- This file is <package>/tests/sidebars_nvim_test.lua
local source = assert(debug.getinfo(1, "S"), "no source information").source:sub(2)
local package_dir = vim.fs.dirname(vim.fs.dirname(vim.fn.fnamemodify(source, ":p")))
local config = vim.fs.joinpath(package_dir, "files", "nvim")
local data = vim.fn.stdpath("data") --[[@as string]]
local rocks = vim.fs.joinpath(data, "rocks", "share", "lua", "5.1")
-- Aerial's Tree-sitter queries, which rocks.nvim puts on the runtime path
for _, dir in
    ipairs(vim.fn.glob(vim.fs.joinpath(data, "rocks", "lib", "luarocks", "rocks-5.1", "aerial.nvim", "*"), false, true))
do
    vim.opt.runtimepath:append(dir)
end
package.path = table.concat({
    package.path,
    vim.fs.joinpath(rocks, "?.lua"),
    vim.fs.joinpath(rocks, "?", "init.lua"),
}, ";")

vim.g.mapleader = " "
dofile(vim.fs.joinpath(config, "lua", "plugins", "neo-tree.lua"))
dofile(vim.fs.joinpath(config, "lua", "plugins", "aerial.lua"))

-- A file with symbols for the outline: Tree-sitter finds them (Neovim ships
-- the Lua parser), so no language server is needed.
vim.cmd.edit(vim.fs.joinpath(config, "lua", "statuscolumn.lua"))
local code = vim.api.nvim_get_current_win()

---@param keys string
local function press(keys)
    vim.api.nvim_set_current_win(code)
    vim.api.nvim_feedkeys(vim.keycode(keys), "x", false)
end

--- The window showing a buffer of the given filetype, if any.
---@param filetype string
---@return integer?
local function window(filetype)
    for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        if vim.bo[vim.api.nvim_win_get_buf(win)].filetype == filetype then
            return win
        end
    end
end

--- Wait for a window of the given filetype to open (neo-tree opens and
--- renders asynchronously), or to close when `open` is false.
---@param filetype string
---@param open? boolean
---@return integer?
local function await(filetype, open)
    vim.wait(3000, function()
        return (window(filetype) ~= nil) == (open ~= false)
    end, 20)
    return window(filetype)
end

---@param win integer
---@return integer
local function right_edge(win)
    return vim.api.nvim_win_get_position(win)[2] + vim.api.nvim_win_get_width(win)
end

--- Whether a window reaches the editor's right edge: no window ends further
--- right. (A headless run's grid needn't match 'columns'.)
---@param win integer
---@return boolean
local function at_right_edge(win)
    for _, other in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        if right_edge(other) > right_edge(win) then
            return false
        end
    end
    return true
end

-- Neo-tree can create the window before its asynchronous reveal takes focus.
-- Closing it then lets a pending reveal steal focus from the next test.
---@return integer
local function open_explorer()
    press("<leader>e")
    local revealed = vim.wait(3000, function()
        return vim.bo.filetype == "neo-tree"
            and vim.api.nvim_get_current_line():find("statuscolumn.lua", 1, true) ~= nil
    end, 20)
    lu.assertIsTrue(revealed, "expected the explorer to reveal statuscolumn.lua")
    return vim.api.nvim_get_current_win()
end

local TestSidebars = {}

-- Every test starts with both sidebars closed
function TestSidebars.setUp()
    require("neo-tree.command").execute({ action = "close" })
    require("aerial").close_all()
    await("neo-tree", false)
end

function TestSidebars.test_explorer_toggles_on_the_left()
    local tree = open_explorer()
    lu.assertEquals(vim.api.nvim_win_get_position(tree)[2], 0)
    press("<leader>e")
    lu.assertIsNil(await("neo-tree", false))
end

function TestSidebars.test_explorer_has_source_tabs()
    local tree = open_explorer()
    --- The tabs as drawn: the winbar row across the top of the sidebar,
    --- which neo-tree fills once the tree has rendered.
    ---@return string
    local function tabs_row()
        vim.cmd.redraw()
        local cells = {}
        for col = 1, vim.api.nvim_win_get_width(tree) do
            cells[col] = vim.fn.screenstring(1, col)
        end
        return table.concat(cells)
    end
    vim.wait(3000, function()
        return tabs_row():find("%S") ~= nil
    end, 50)
    local tabs = tabs_row()
    for _, name in ipairs({ "Files", "Buffers", "Git" }) do
        lu.assertStrContains(tabs, name)
    end
end

function TestSidebars.test_explorer_draws_no_icon_font_glyphs()
    local tree = open_explorer()
    vim.wait(2000, function()
        return vim.api.nvim_buf_line_count(vim.api.nvim_win_get_buf(tree)) > 3
    end, 20)
    local text = table.concat(vim.api.nvim_buf_get_lines(vim.api.nvim_win_get_buf(tree), 0, -1, false), "\n")
    -- Nerd Font icons live in Unicode's private use areas (U+E000 and up,
    -- U+F0000 and up), which encode in UTF-8 from \238 (0xEE) and \243 (0xF3)
    lu.assertIsNil(text:find("[\238\239\243]"))
end

function TestSidebars.test_outline_toggles_on_the_right_with_symbols()
    press("<leader>o")
    vim.wait(2000, function()
        local win = window("aerial")
        return win ~= nil and vim.api.nvim_buf_get_lines(vim.api.nvim_win_get_buf(win), 0, 1, false)[1] ~= ""
    end)
    local outline = window("aerial")
    lu.assertNotIsNil(outline)
    ---@cast outline integer
    lu.assertIsTrue(at_right_edge(outline))
    lu.assertEquals(
        vim.api.nvim_buf_get_lines(vim.api.nvim_win_get_buf(outline), 0, -1, false),
        { "[F] M.numbers", "[F] M.render" }
    )
    -- focus stays in the code
    lu.assertEquals(vim.api.nvim_get_current_win(), code)
    press("<leader>o")
    lu.assertIsNil(window("aerial"))
end

function TestSidebars.test_both_open_at_once()
    open_explorer()
    press("<leader>o")
    local tree, outline = window("neo-tree"), await("aerial")
    lu.assertNotIsNil(tree)
    lu.assertNotIsNil(outline)
    ---@cast tree integer
    ---@cast outline integer
    lu.assertEquals(vim.api.nvim_win_get_position(tree)[2], 0)
    lu.assertIsTrue(at_right_edge(outline))
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestSidebars", TestSidebars } }))
