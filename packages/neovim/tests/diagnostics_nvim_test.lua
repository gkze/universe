-- Diagnostics (files/nvim/init.lua and lua/plugins/trouble.lua): dynamic
-- inline virtual lines on the cursor line, gl/gL floats, and <leader>d for
-- the trouble.nvim diagnostics list without Nerd Font icons. Runs inside
-- Neovim with LuaUnit on LUA_PATH (hk's nvim-test step), against the plugins
-- its rocks installed.
local lu = require("luaunit")

-- This file is <package>/tests/diagnostics_nvim_test.lua
local source = assert(debug.getinfo(1, "S"), "no source information").source:sub(2)
local package_dir = vim.fs.dirname(vim.fs.dirname(vim.fn.fnamemodify(source, ":p")))
local config = vim.fs.joinpath(package_dir, "files", "nvim")
local data = vim.fn.stdpath("data") --[[@as string]]
local rocks = vim.fs.joinpath(data, "rocks", "share", "lua", "5.1")
-- config for lua/statuscolumn.lua; rocks_rtp for trouble.nvim's sources
vim.opt.runtimepath:prepend(config)
vim.opt.runtimepath:append(vim.fs.joinpath(data, "rocks", "rocks_rtp"))
vim.opt.runtimepath:append(vim.fs.joinpath(data, "site", "pack", "rocks", "start", "nvim-lint"))
package.path = table.concat({
    package.path,
    vim.fs.joinpath(rocks, "?.lua"),
    vim.fs.joinpath(rocks, "?", "init.lua"),
}, ";")

-- Load init.lua's diagnostic configuration and trouble's plugin config.
package.loaded.rocks = {} -- Never bootstrap plugins from a test.
dofile(vim.fs.joinpath(config, "init.lua"))
dofile(vim.fs.joinpath(config, "lua", "plugins", "trouble.lua"))
dofile(vim.fs.joinpath(config, "lua", "plugins", "nvim-lint.lua"))

local ns = vim.api.nvim_create_namespace("diagnostics_nvim_test")
local buf = vim.api.nvim_create_buf(true, false)
vim.api.nvim_buf_set_name(buf, vim.fs.joinpath(package_dir, "diagnostics_fixture.lua"))
vim.api.nvim_buf_set_lines(buf, 0, -1, false, {
    "local alpha = 1",
    "local beta = 2",
})
vim.api.nvim_set_current_buf(buf)
local code = vim.api.nvim_get_current_win()

vim.diagnostic.set(ns, buf, {
    {
        lnum = 0,
        col = 6,
        end_col = 11,
        severity = vim.diagnostic.severity.ERROR,
        message = "unused variable alpha",
        source = "selene",
    },
    {
        lnum = 1,
        col = 6,
        end_col = 10,
        severity = vim.diagnostic.severity.WARN,
        message = "unused variable beta",
        source = "selene",
    },
})

---@param keys string
local function press(keys)
    vim.api.nvim_set_current_win(code)
    vim.api.nvim_feedkeys(vim.keycode(keys), "x", false)
end

---@return integer?
local function float_window()
    for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        if vim.api.nvim_win_get_config(win).zindex ~= nil then
            return win
        end
    end
end

---@param filetype string
---@return integer?
local function window(filetype)
    for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        if vim.bo[vim.api.nvim_win_get_buf(win)].filetype == filetype then
            return win
        end
    end
end

---@param filetype string
---@param open? boolean
---@return integer?
local function await(filetype, open)
    vim.wait(3000, function()
        return (window(filetype) ~= nil) == (open ~= false)
    end, 20)
    return window(filetype)
end

local TestDiagnostics = {}

function TestDiagnostics.test_first_pkl_buffer_starts_server()
    vim.opt.packpath:prepend(vim.fs.joinpath(data, "site"))
    vim.opt.runtimepath:append(vim.fs.joinpath(data, "rocks", "lib", "lua", "5.1"))
    local pkl = vim.api.nvim_create_buf(true, false)
    vim.bo[pkl].filetype = "pkl"
    -- Exercise Apple's ftplugin, stopping at the process boundary.
    local start = vim.lsp.start
    local command
    ---@param server vim.lsp.ClientConfig
    vim.lsp.start = function(server)
        command = server.cmd
    end
    vim.api.nvim_buf_call(pkl, function()
        vim.cmd("runtime! ftplugin/pkl.vim")
        dofile(vim.fs.joinpath(config, "after", "ftplugin", "pkl.lua"))
    end)
    vim.lsp.start = start
    lu.assertEquals(command, vim.g.pkl_neovim.start_command)
    lu.assertEquals(vim.fn.exists(":Pkl"), 2)
end

function TestDiagnostics.test_removing_project_override_restores_builtin_linter()
    local lint = require("lint")
    local builtin = lint.linters.selene
    vim.g.linters = { selene = { cmd = "project-selene" } }
    vim.api.nvim_exec_autocmds("SourcePost", { pattern = ".nvim.lua" })
    local overridden = lint.linters.selene
    lu.assertEquals((type(overridden) == "function" and overridden() or overridden).cmd, "project-selene")
    vim.g.linters = nil
    vim.api.nvim_exec_autocmds("SourcePost", { pattern = ".nvim.lua" })
    lu.assertEquals(lint.linters.selene, builtin)
end

function TestDiagnostics.setUp()
    local trouble = require("trouble") --[[@as trouble]]
    trouble.close()
    await("trouble", false)
    for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        if vim.api.nvim_win_get_config(win).zindex ~= nil then
            vim.api.nvim_win_close(win, true)
        end
    end
    vim.api.nvim_set_current_win(code)
end

function TestDiagnostics.test_inline_diagnostic_config()
    local cfg = vim.diagnostic.config() or {}
    lu.assertEquals(cfg.virtual_lines, { current_line = true })
    lu.assertIsTrue(cfg.severity_sort)
    lu.assertEquals(cfg.float, { border = "rounded", source = "if_many" })
end

function TestDiagnostics.test_gl_opens_line_diagnostic_float()
    -- Cursor on column 0 (before the diagnostic span at col 6), still on line 1
    vim.api.nvim_win_set_cursor(code, { 1, 0 })
    press("gl")
    local win = float_window()
    lu.assertNotIsNil(win)
    ---@cast win integer
    local text = table.concat(vim.api.nvim_buf_get_lines(vim.api.nvim_win_get_buf(win), 0, -1, false), "\n")
    lu.assertStrContains(text, "unused variable alpha")
end

function TestDiagnostics.test_gL_opens_cursor_diagnostic_float()
    vim.api.nvim_win_set_cursor(code, { 1, 0 })
    press("gL")
    lu.assertIsNil(float_window())
    -- Cursor inside the diagnostic span (col 6..11) on line 1
    vim.api.nvim_win_set_cursor(code, { 1, 7 })
    press("gL")
    local win = float_window()
    lu.assertNotIsNil(win)
    ---@cast win integer
    local text = table.concat(vim.api.nvim_buf_get_lines(vim.api.nvim_win_get_buf(win), 0, -1, false), "\n")
    lu.assertStrContains(text, "unused variable alpha")
end

function TestDiagnostics.test_trouble_toggles_and_draws_no_icon_font_glyphs()
    press("<leader>d")
    local trouble_win = await("trouble")
    lu.assertNotIsNil(trouble_win)
    ---@cast trouble_win integer
    vim.wait(2000, function()
        local lines = vim.api.nvim_buf_get_lines(vim.api.nvim_win_get_buf(trouble_win), 0, -1, false)
        return table.concat(lines, "\n"):find("unused variable alpha", 1, true) ~= nil
    end, 20)
    local text = table.concat(vim.api.nvim_buf_get_lines(vim.api.nvim_win_get_buf(trouble_win), 0, -1, false), "\n")
    lu.assertStrContains(text, "unused variable alpha")
    -- Nerd Font icons live in Unicode's private use areas (U+E000 and up,
    -- U+F0000 and up), which encode in UTF-8 from \238 (0xEE) and \243 (0xF3)
    lu.assertIsNil(text:find("[\238\239\243]"))
    press("<leader>d")
    lu.assertIsNil(await("trouble", false))
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestDiagnostics", TestDiagnostics } }))
