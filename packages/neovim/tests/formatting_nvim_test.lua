-- Formatting (files/nvim/lua/formatting.lua and lua/plugins/conform.lua):
-- the options built from a project's vim.g tables, and :Format, <leader>f and
-- gq on a real buffer through StyLua. Runs inside Neovim with LuaUnit on
-- LUA_PATH and StyLua on PATH (hk's nvim-test step, inside this repository).
local lu = require("luaunit")

-- This file is <package>/tests/formatting_nvim_test.lua
local source = assert(debug.getinfo(1, "S"), "no source information").source:sub(2)
local package_dir = vim.fs.dirname(vim.fs.dirname(vim.fn.fnamemodify(source, ":p")))
local config = vim.fs.joinpath(package_dir, "files", "nvim")
local rocks = vim.fs.joinpath(vim.fn.stdpath("data") --[[@as string]], "rocks", "share", "lua", "5.1")
vim.opt.runtimepath:prepend(config)
package.path = table.concat({
    package.path,
    vim.fs.joinpath(rocks, "?.lua"),
    vim.fs.joinpath(rocks, "?", "init.lua"),
}, ";")

-- What a project's .nvim.lua declares, then the plugin config that reads it
vim.g.mapleader = " "
vim.g.formatters_by_ft = { lua = { "stylua" }, ["_"] = { "trim_whitespace", "trim_newlines" } }
vim.g.lsp_formatters = { toml = "tombi" }
dofile(vim.fs.joinpath(config, "lua", "plugins", "conform.lua"))

local formatting = require("formatting")

local UNFORMATTED = { "local a   =  1", "local b   =  2", "local c   =  3" }

--- A Lua buffer holding UNFORMATTED, cursor on the first line.
---@return integer
local function lua_buffer()
    local bufnr = vim.api.nvim_create_buf(true, false)
    vim.api.nvim_set_current_buf(bufnr)
    vim.bo[bufnr].filetype = "lua"
    vim.api.nvim_buf_set_lines(bufnr, 0, -1, false, UNFORMATTED)
    return bufnr
end

---@param bufnr integer
---@return string[]
local function lines(bufnr)
    return vim.api.nvim_buf_get_lines(bufnr, 0, -1, false)
end

local TestFormatting = {}

function TestFormatting.test_options_name_the_project_server()
    local bufnr = vim.api.nvim_create_buf(true, false)
    vim.bo[bufnr].filetype = "toml"
    local options = formatting.options(bufnr)
    lu.assertEquals(options.name, "tombi")
    lu.assertEquals(options.lsp_format, "fallback")
end

function TestFormatting.test_options_without_a_server_use_command_line_formatters()
    local options = formatting.options(lua_buffer())
    lu.assertIsNil(options.name)
    lu.assertEquals(options.lsp_format, "never")
end

function TestFormatting.test_format_command_formats_the_buffer()
    local bufnr = lua_buffer()
    vim.cmd.Format()
    lu.assertEquals(lines(bufnr), { "local a = 1", "local b = 2", "local c = 3" })
end

function TestFormatting.test_format_command_formats_a_range()
    local bufnr = lua_buffer()
    vim.cmd("2,3Format")
    lu.assertEquals(lines(bufnr), { UNFORMATTED[1], "local b = 2", "local c = 3" })
end

function TestFormatting.test_gq_formats_through_conform()
    local bufnr = lua_buffer()
    vim.cmd("normal! 2Ggqq")
    lu.assertEquals(lines(bufnr), { UNFORMATTED[1], "local b = 2", UNFORMATTED[3] })
end

function TestFormatting.test_leader_f_formats_the_buffer()
    local bufnr = lua_buffer()
    vim.api.nvim_feedkeys(vim.keycode("<leader>f"), "x", false)
    lu.assertEquals(lines(bufnr), { "local a = 1", "local b = 2", "local c = 3" })
end

function TestFormatting.test_server_without_range_formatting_leaves_a_range()
    local bufnr = vim.api.nvim_create_buf(true, false)
    vim.api.nvim_set_current_buf(bufnr)
    vim.bo[bufnr].filetype = "toml"
    vim.api.nvim_buf_set_lines(bufnr, 0, -1, false, { "x   =   1", "y   =   2" })
    vim.cmd("1Format")
    lu.assertEquals(lines(bufnr), { "x   =   1", "y   =   2" })
end

--- A buffer of the given filetype holding the given lines, formatted.
---@param filetype string
---@param content string[]
---@return string[]
local function formatted(filetype, content)
    local bufnr = vim.api.nvim_create_buf(true, false)
    vim.api.nvim_set_current_buf(bufnr)
    vim.bo[bufnr].filetype = filetype
    vim.api.nvim_buf_set_lines(bufnr, 0, -1, false, content)
    formatting.format()
    return lines(bufnr)
end

function TestFormatting.test_fallback_trims_file_types_without_formatters()
    lu.assertEquals(formatted("gitconfig", { "[core]  ", "\tpager = less ", "", "" }), { "[core]", "\tpager = less" })
end

function TestFormatting.test_fallback_leaves_server_formatted_file_types()
    -- tombi isn't running here, so nothing formats: the fallback must not
    -- step in for the server
    lu.assertEquals(formatted("toml", { "x = 1  " }), { "x = 1  " })
end

function TestFormatting.test_fallback_leaves_diffs_verbatim()
    lu.assertEquals(formatted("diff", { "@@ -1 +1 @@", " ", "-a  ", "+b" }), { "@@ -1 +1 @@", " ", "-a  ", "+b" })
end

function TestFormatting.test_pkl_formats_unsaved_buffer()
    lu.assertEquals(formatted("pkl", { "answer   =   42" }), { "answer = 42" })
end

function TestFormatting.test_defaults_format_json_without_project_config()
    local saved_by_ft, saved_lsp = vim.g.formatters_by_ft, vim.g.lsp_formatters
    vim.g.formatters_by_ft = nil
    vim.g.lsp_formatters = nil
    vim.api.nvim_exec_autocmds("SourcePost", { pattern = ".nvim.lua" })

    local out = formatted("json", { '{"a":1,"b":2}' })
    lu.assertNotEquals(out, { '{"a":1,"b":2}' })

    vim.g.formatters_by_ft = saved_by_ft
    vim.g.lsp_formatters = saved_lsp
    vim.api.nvim_exec_autocmds("SourcePost", { pattern = ".nvim.lua" })
end

function TestFormatting.test_source_post_drops_default_cli_when_project_names_lsp()
    local saved_by_ft, saved_lsp = vim.g.formatters_by_ft, vim.g.lsp_formatters
    vim.g.formatters_by_ft = nil
    vim.g.lsp_formatters = nil
    vim.api.nvim_exec_autocmds("SourcePost", { pattern = ".nvim.lua" })
    lu.assertEquals(require("conform").formatters_by_ft.toml, { "tombi" })

    vim.g.formatters_by_ft = saved_by_ft
    vim.g.lsp_formatters = saved_lsp
    vim.api.nvim_exec_autocmds("SourcePost", { pattern = ".nvim.lua" })
    lu.assertIsNil(require("conform").formatters_by_ft.toml)
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestFormatting", TestFormatting } }))
