-- Status column (files/nvim/lua/statuscolumn.lua): number layout, and the
-- expression rendered in a real window. Runs inside Neovim with LuaUnit on
-- LUA_PATH (hk's nvim-test step).
local lu = require("luaunit")

-- This file is <package>/tests/statuscolumn_nvim_test.lua
local source = assert(debug.getinfo(1, "S"), "no source information").source:sub(2)
local package_dir = vim.fs.dirname(vim.fs.dirname(vim.fn.fnamemodify(source, ":p")))
vim.opt.runtimepath:prepend(vim.fs.joinpath(package_dir, "files", "nvim"))

local statuscolumn = require("statuscolumn")

local TestStatuscolumn = {}

function TestStatuscolumn.test_numbers_are_right_aligned()
    lu.assertEquals(statuscolumn.numbers(7, 3, 0, 120, 40), "  7  3")
    lu.assertEquals(statuscolumn.numbers(120, 0, 0, 120, 40), "120  0")
end

function TestStatuscolumn.test_wrapped_and_virtual_lines_are_blank()
    lu.assertEquals(statuscolumn.numbers(7, 3, 1, 120, 40), "      ")
    lu.assertEquals(statuscolumn.numbers(7, 3, -1, 120, 40), "      ")
end

function TestStatuscolumn.test_window_shows_both_numbers()
    vim.api.nvim_buf_set_lines(0, 0, -1, false, vim.fn["repeat"]({ "x" }, 12) --[[@as string[] ]])
    vim.o.number = true
    vim.o.relativenumber = true
    vim.o.signcolumn = "no"
    vim.o.statuscolumn = "%!v:lua.require'statuscolumn'.render()"
    vim.api.nvim_win_set_cursor(0, { 3, 0 })
    vim.cmd.redraw()
    local height = vim.api.nvim_win_get_height(0)
    for row, relnum in pairs({ [1] = 2, [3] = 0, [12] = 9 }) do
        local expected = statuscolumn.numbers(row, relnum, 0, 12, height) .. " "
        local cells = {}
        for col = 1, #expected do
            cells[col] = vim.fn.screenstring(row, col)
        end
        local shown = table.concat(cells)
        lu.assertEquals(shown, expected)
    end
end

function TestStatuscolumn.test_window_without_numbers_shows_none()
    vim.cmd.vnew()
    vim.api.nvim_buf_set_lines(0, 0, -1, false, { "sidebar" })
    vim.wo.number = false
    vim.wo.relativenumber = false
    vim.wo.signcolumn = "no"
    vim.cmd.redraw()
    -- The text starts at column 1.
    lu.assertEquals(vim.fn.screenstring(1, 1), "s")
    vim.cmd.close()
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestStatuscolumn", TestStatuscolumn } }))
