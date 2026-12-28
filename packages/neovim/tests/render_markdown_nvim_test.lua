-- Markdown rendering (lua/plugins/render-markdown.lua): in-buffer extmarks on
-- Markdown constructs (headings, lists, checkboxes, code blocks, tables) and
-- toggling via the plugin API. Runs inside Neovim with LuaUnit on LUA_PATH
-- (hk's nvim-test step), against the rocks installed by rocks.nvim.
local lu = require("luaunit")

-- This file is <package>/tests/render_markdown_nvim_test.lua
local source = assert(debug.getinfo(1, "S"), "no source information").source:sub(2)
local package_dir = vim.fs.dirname(vim.fs.dirname(vim.fn.fnamemodify(source, ":p")))
local config = vim.fs.joinpath(package_dir, "files", "nvim")
local data = vim.fn.stdpath("data") --[[@as string]]
local rocks = vim.fs.joinpath(data, "rocks", "share", "lua", "5.1")
vim.opt.runtimepath:prepend(config)
vim.opt.runtimepath:append(vim.fs.joinpath(data, "rocks", "rocks_rtp"))
package.path = table.concat({
    package.path,
    vim.fs.joinpath(rocks, "?.lua"),
    vim.fs.joinpath(rocks, "?", "init.lua"),
}, ";")

-- Load our rocks-config setup file and run the initialization steps that
-- render-markdown.nvim's plugin/render-markdown.lua performs at startup
-- (skipped by `nvim --clean -l`).
dofile(vim.fs.joinpath(config, "lua", "plugins", "render-markdown.lua"))
require("render-markdown.core.colors").init()
require("render-markdown.core.command").init()
require("render-markdown.core.manager").init()

local render_markdown = require("render-markdown") --[[@as render.md.Init]]

local buf = vim.api.nvim_create_buf(true, false)
vim.api.nvim_buf_set_name(buf, vim.fs.joinpath(package_dir, "render_markdown_fixture.md"))
vim.api.nvim_buf_set_lines(buf, 0, -1, false, {
    "# Heading",
    "",
    "- [x] Done",
    "- [ ] Pending",
    "",
    "| A | B |",
    "| - | - |",
    "| 1 | 2 |",
    "",
    "```lua",
    "local x = 1",
    "```",
})
vim.api.nvim_set_current_buf(buf)
vim.bo[buf].filetype = "markdown"
vim.treesitter.start(buf, "markdown")
vim.api.nvim_exec_autocmds("FileType", { buffer = buf, modeline = false })

---@return integer
local function extmark_count()
    local ns = vim.api.nvim_get_namespaces()["render-markdown.nvim"]
    if ns == nil then
        return 0
    end
    return #vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, {})
end

---@param predicate fun(): boolean
local function wait_for(predicate)
    vim.wait(3000, predicate, 20)
end

local TestRenderMarkdown = {}

function TestRenderMarkdown.test_renders_markdown_and_toggles()
    wait_for(function()
        return extmark_count() > 0
    end)
    lu.assertIsTrue(extmark_count() > 0)

    render_markdown.disable()
    wait_for(function()
        return extmark_count() == 0
    end)
    lu.assertEquals(extmark_count(), 0)

    render_markdown.enable()
    wait_for(function()
        return extmark_count() > 0
    end)
    lu.assertIsTrue(extmark_count() > 0)
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestRenderMarkdown", TestRenderMarkdown } }))
