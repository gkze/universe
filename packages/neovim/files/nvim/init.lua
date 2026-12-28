-- Neovim entry point (linked to ~/.config/nvim by packages/neovim).
--
-- Plugins are LuaRocks packages managed by rocks.nvim and declared in
-- rocks.toml next to this file. LuaRocks and LuaJIT come from mise
-- (packages/neovim/mise.toml), not from rocks.nvim's own bootstrap.

-- netrw off before any plugin loads: neo-tree is the file explorer
-- (lua/plugins/neo-tree.lua) and opens directories instead.
vim.g.loaded_netrw = 1
vim.g.loaded_netrwPlugin = 1

--- These stdpath keys each yield one directory. Other keys can return lists.
---@param key "data"|"config"|"run"|"cache"
---@return string
local function stdpath(key)
    local path = vim.fn.stdpath(key)
    assert(type(path) == "string", "expected one directory for " .. key)
    return path
end

-- Resolve mise's conda:luajit (Lua 5.1 ABI, as Neovim embeds; LuaRocks builds
-- native rocks against it) and conda:luarocks by install path. Neovim may start
-- with only mise shims on PATH, or no mise entries at all (GUI or launchd).
local mise_installs = vim.fs.joinpath(
    vim.env.MISE_DATA_DIR
        or vim.fs.joinpath(
            vim.env.XDG_DATA_HOME or vim.fs.joinpath(assert(vim.env.HOME, "HOME is unset"), ".local", "share"),
            "mise"
        ),
    "installs"
)
local lua_dir = vim.fs.joinpath(mise_installs, "conda-luajit", "latest")

-- Apple's filetype plugin starts the server, including outside projects.
vim.g.pkl_neovim = {
    start_command = {
        vim.fs.joinpath(mise_installs, "java", "latest", "bin", "java"),
        "-jar",
        vim.fs.joinpath(mise_installs, "github-apple-pkl-lsp", "latest", "pkl-lsp.jar"),
    },
    pkl_cli_path = vim.fs.joinpath(mise_installs, "pkl", "latest", "pkl"),
}

-- rocks.nvim: install tree, LuaRocks binary and the Lua it targets. The
-- binary is mise's activation wrapper, which puts the conda prefix on PATH.
local rocks_path = vim.fs.joinpath(stdpath("data"), "rocks")
local luarocks = vim.fs.joinpath(mise_installs, "conda-luarocks", "latest", ".mise-bins", "luarocks")

vim.g.rocks_nvim = {
    rocks_path = rocks_path,
    luarocks_binary = luarocks,
    auto_sync = true, -- install what rocks.toml declares without prompting
    luarocks_config = {
        variables = {
            -- The interpreter by path: unset, LuaRocks probes for `luajit` on
            -- PATH and may hit a mise shim with no version set.
            LUA = vim.fs.joinpath(lua_dir, "bin", "luajit"),
            LUA_DIR = lua_dir,
            LUA_BINDIR = vim.fs.joinpath(lua_dir, "bin"),
            LUA_INCDIR = vim.fs.joinpath(lua_dir, "include", "luajit-2.1"),
        },
    },
}

-- Module and runtime paths for rocks in the tree (upstream's bootstrap layout)
package.path = table.concat({
    package.path,
    vim.fs.joinpath(rocks_path, "share", "lua", "5.1", "?.lua"),
    vim.fs.joinpath(rocks_path, "share", "lua", "5.1", "?", "init.lua"),
}, ";")
package.cpath = table.concat({
    package.cpath,
    vim.fs.joinpath(rocks_path, "lib", "lua", "5.1", "?.so"),
    vim.fs.joinpath(rocks_path, "lib64", "lua", "5.1", "?.so"),
}, ";")
vim.opt.runtimepath:append(vim.fs.joinpath(rocks_path, "lib", "luarocks", "rocks-5.1", "rocks.nvim", "*"))

--- LuaRocks platform name the way rocks.nvim's generated config spells it.
--- LuaRocks' own detection can land on the universal /bin/sh and read its
--- first slice, reporting Apple silicon as macosx-x86_64: it then misses the
--- macosx-aarch64 binary rocks and builds from source (docs/gotchas.md).
---@return string
local function luarocks_arch()
    local uname = assert(vim.uv.os_uname(), "cannot determine system architecture")
    local os = ({ Linux = "linux", Darwin = "macosx" })[uname.sysname] or uname.sysname:lower()
    local machine = ({ arm64 = "aarch64" })[uname.machine] or uname.machine
    return os .. "-" .. machine
end

--- First run: install rocks.nvim at the version rocks.toml pins, with mise's
--- LuaRocks. Prebuilt binary rocks come from rocks.nvim's binary server. Once
--- loaded, rocks.nvim writes its own LuaRocks config (arch included).
local function bootstrap_rocks()
    local config_path = vim.fs.joinpath(stdpath("config"), "rocks.toml")
    local toml = table.concat(vim.fn.readfile(config_path), "\n")
    local version = toml:match('"rocks%.nvim"%s*=%s*"([^"]+)"')
    assert(version, "rocks.toml must pin rocks.nvim")
    assert(vim.fn.executable(luarocks) == 1, luarocks .. " not found; run `mise install`")

    local luarocks_config = vim.fs.joinpath(stdpath("run"), "rocks-bootstrap-luarocks.lua")
    vim.fn.writefile({
        ("arch = %q"):format(luarocks_arch()),
        ("local_cache = %q"):format(vim.fs.joinpath(stdpath("cache"), "luarocks")),
    }, luarocks_config)

    vim.notify("Installing rocks.nvim " .. version .. "…")
    local result = vim.system({
        luarocks,
        "--lua-version=5.1",
        "--lua-dir=" .. lua_dir,
        "--tree=" .. rocks_path,
        "--server=https://lux.lumen-labs.org/rocks-binaries/",
        "install",
        "rocks.nvim",
        version,
    }, { text = true, env = { LUAROCKS_CONFIG = luarocks_config } }):wait()
    vim.fn.delete(luarocks_config)
    assert(result.code == 0, "installing rocks.nvim failed:\n" .. (result.stderr or ""))
end

if not pcall(require, "rocks") then
    bootstrap_rocks()
end

-- Register Blood, Quint and PklProject. Zed's settings and keymaps allow
-- JSON comments (project .zed/ and ~/.config/zed/).
vim.filetype.add({
    extension = { blood = "blood", qnt = "quint" },
    filename = { PklProject = "pkl" },
    pattern = {
        [".*/%.?zed/[^/]+%.json"] = "jsonc",
    },
})

-- Editor options
vim.g.mapleader = " "
vim.g.maplocalleader = " "

-- vim.o exposes the scalar type of each option and uses :set semantics.
local opt = vim.o
-- Project-local settings: a repository's .nvim.lua declares its language
-- servers, formatters, and linters (lua/plugins/conform.lua, nvim-lint.lua).
-- Neovim asks once per file before running it (:trust).
opt.exrc = true
opt.number = true
opt.relativenumber = true
-- Absolute and relative numbers side by side (lua/statuscolumn.lua)
opt.statuscolumn = "%!v:lua.require'statuscolumn'.render()"
opt.signcolumn = "yes"
opt.mouse = "a"
opt.clipboard = "unnamedplus"
opt.expandtab = true
opt.shiftwidth = 4
opt.tabstop = 4
opt.ignorecase = true
opt.smartcase = true
opt.splitright = true
opt.splitbelow = true
opt.undofile = true
opt.termguicolors = true

-- Rulers after columns 80 and 100, as Zed's wrap_guides draw them: the
-- highlighted column is the first one past the limit.
opt.colorcolumn = "81,101"

-- Whitespace, shown everywhere as Zed's show_whitespaces = "all" does, each
-- kind with its own glyph (drawn in the theme's faint Whitespace color)
opt.list = true
-- The second tab glyph is a literal space.
opt.listchars = "space:·,tab:→ ,trail:•,nbsp:¬,extends:›,precedes:‹"
opt.showbreak = "… " -- start of a wrapped continuation line

-- Diagnostics: show full multi-line messages inline on the cursor line, sort
-- by severity, and keep on-demand floats for the current line or cursor.
vim.diagnostic.config({
    virtual_lines = { current_line = true },
    severity_sort = true,
    float = { border = "rounded", source = "if_many" },
})

vim.keymap.set("n", "gl", function()
    vim.diagnostic.open_float({ scope = "line" })
end, { desc = "Show line diagnostics" })
vim.keymap.set("n", "gL", function()
    vim.diagnostic.open_float({ scope = "cursor" })
end, { desc = "Show cursor diagnostics" })
