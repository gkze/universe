-- Completion (lua/plugins/blink-cmp.lua, blink.cmp from rocks.toml): default
-- sources include the built-in path source, which completes files from a
-- directory. Runs inside Neovim with LuaUnit on LUA_PATH (hk's nvim-test
-- step), against the plugins its rocks installed.
local lu = require("luaunit")

-- This file is <package>/tests/completion_nvim_test.lua
local source = assert(debug.getinfo(1, "S"), "no source information").source:sub(2)
local package_dir = vim.fs.dirname(vim.fs.dirname(vim.fn.fnamemodify(source, ":p")))
local config = vim.fs.joinpath(package_dir, "files", "nvim")
local data = vim.fn.stdpath("data") --[[@as string]]
local blink = vim.fs.joinpath(data, "site", "pack", "rocks", "start", "blink.cmp")
vim.opt.runtimepath:prepend(config)
vim.opt.runtimepath:append(blink)
package.path = table.concat({
    package.path,
    vim.fs.joinpath(blink, "lua", "?.lua"),
    vim.fs.joinpath(blink, "lua", "?", "init.lua"),
}, ";")

-- Load our rocks-config setup file. The fuzzy matcher check runs
-- asynchronously, while the merged configuration is available immediately.
dofile(vim.fs.joinpath(config, "lua", "plugins", "blink-cmp.lua"))

local TestCompletion = {}

function TestCompletion.test_default_sources_include_path()
    local blink_config = require("blink.cmp.config") --[[@as { sources: { default: string[] } }]]
    lu.assertIsTrue(vim.tbl_contains(blink_config.sources.default, "path"))
end

function TestCompletion.test_uses_rust_fuzzy_matcher()
    vim.wait(3000, function()
        return require("blink.cmp.fuzzy").implementation_type == "rust"
    end, 20)
    lu.assertEquals(require("blink.cmp.fuzzy").implementation_type, "rust")
end

function TestCompletion.test_path_source_completes_files()
    local dir = vim.fn.tempname()
    vim.fn.mkdir(vim.fs.joinpath(dir, "subdir"), "p")
    vim.fn.writefile({ "alpha" }, vim.fs.joinpath(dir, "alpha.txt"))
    local path_source = require("blink.cmp.sources.path").new({
        trailing_slash = true,
        label_trailing_slash = true,
        get_cwd = function()
            return dir
        end,
        show_hidden_files_by_default = false,
        ignore_root_slash = false,
        max_entries = 10000,
    }) --[[@as blink.cmp.Source]]
    local buf = vim.api.nvim_create_buf(true, false)
    vim.api.nvim_buf_set_lines(buf, 0, -1, false, { "./al" })
    vim.api.nvim_set_current_buf(buf)
    vim.api.nvim_win_set_cursor(0, { 1, 3 })
    local context_module = require("blink.cmp.completion.trigger.context") --[[@as { new: fun(opts: blink.cmp.ContextOpts): blink.cmp.Context }]]
    local context = context_module.new({
        id = 1,
        providers = { "path" },
        initial_trigger_kind = "manual",
        trigger_kind = "manual",
    })
    ---@type blink.cmp.CompletionResponse?
    local response
    local get_completions = assert(path_source.get_completions, "path source has get_completions")
    get_completions(path_source, context, function(result)
        response = result
    end)
    vim.wait(2000, function()
        return response ~= nil
    end, 10)
    lu.assertNotIsNil(response)
    ---@cast response blink.cmp.CompletionResponse
    local labels = vim.tbl_map(function(item)
        return item.label
    end, response.items)
    lu.assertIsTrue(vim.tbl_contains(labels, "alpha.txt"))
    lu.assertIsTrue(vim.tbl_contains(labels, "subdir/"))
    vim.api.nvim_buf_delete(buf, { force = true })
    vim.fn.delete(dir, "rf")
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestCompletion", TestCompletion } }))
