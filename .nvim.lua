-- Project settings for Neovim (exrc; run `:trust` once): the counterpart of
-- .zed/settings.json, through Neovim's own idioms. Every language formats on
-- save with the formatter hk runs (.config/hk.pkl) and reports what hk's
-- linters report: through the tool's own language server (nvim-lspconfig's
-- configs), or through nvim-lint for linters with none (Zed runs those through
-- .config/efm-langserver.yaml). Every tool is the copy mise installs for this
-- repository (mise.toml), found on PATH. packages/neovim's
-- lua/plugins/conform.lua and nvim-lint.lua read the vim.g tables below.

-- Mark the first column beyond each Zed guide.
vim.o.colorcolumn = "81,101"

local mise_installs = vim.fs.joinpath(
    vim.env.MISE_DATA_DIR
        or vim.fs.joinpath(
            vim.env.XDG_DATA_HOME or vim.fs.joinpath(assert(vim.env.HOME, "HOME is unset"), ".local", "share"),
            "mise"
        ),
    "installs"
)

-- Extensionless config files whose names don't say what they are (Zed's
-- file_types).
vim.filetype.add({
    extension = { lean = "lean" },
    pattern = {
        [".*/files/git/config"] = "gitconfig",
        [".*/files/git/profiles/.*"] = "gitconfig",
        [".*/files/ssh/config"] = "sshconfig",
        [".*/files/ssh/config%.d/.*"] = "sshconfig",
    },
})

-- Language servers: nvim-lspconfig's configs, adjusted where this repository
-- differs (Zed's "lsp" settings).
-- tsrs, TypeScript 7's language server ported to Rust (lspconfig's tsc
-- config looks only for tsc and tsgo).
local ecmascript = { "javascript", "javascriptreact", "typescript", "typescriptreact" }
vim.lsp.config("tsrs", {
    cmd = { "tsrs", "--lsp", "--stdio" },
    filetypes = ecmascript,
    root_markers = { "bun.lock", ".git" },
})
-- Oxfmt formats JSON from the command line (below), as in Zed; its server
-- serves JavaScript and TypeScript only.
vim.lsp.config("oxfmt", { filetypes = ecmascript })
-- Clippy, as hk's clippy step (levels in Cargo.toml).
vim.lsp.config("rust_analyzer", {
    settings = { ["rust-analyzer"] = { check = { command = "clippy" } } },
})
-- Swift only, as in Zed (lspconfig also attaches it to C and Objective-C).
vim.lsp.config("sourcekit", { filetypes = { "swift" } })
-- agnix-lsp: Agent Skills and agent-config linter (as hk's agnix step).
vim.lsp.config("agnix", {
    cmd = { "agnix-lsp" },
    filetypes = { "markdown" },
    root_markers = { ".git", "SKILL.md", "AGENTS.md", "CLAUDE.md" },
})
-- Standalone proofs use the compiler and standard library pinned by mise.
vim.lsp.config("lean", {
    cmd = { "lean", "--server", "-DwarningAsError=true" },
    filetypes = { "lean" },
    root_markers = { "mise.toml" },
})
-- Quint language server for formal state-machine specifications (*.qnt).
vim.lsp.config("quint", {
    cmd = { "quint-language-server", "--stdio" },
    filetypes = { "quint" },
    root_markers = { ".git" },
})
-- Blood's language server, built into the compiler. Its first answer waits for
-- the package to load (seconds); later ones are immediate.
vim.lsp.config("blood", {
    cmd = { "blood", "lsp" },
    filetypes = { "blood" },
    root_markers = { "workspace.blood", "package.blood", ".git" },
})
-- Cross-language comment prose linter (matches hk's harper step).
vim.lsp.config("harper_ls", {
    cmd = { "harper-ls", "--stdio" },
    filetypes = {
        "javascript",
        "javascriptreact",
        "lua",
        "rust",
        "sh",
        "swift",
        "toml",
        "typescript",
        "typescriptreact",
    },
    settings = {
        ["harper-ls"] = {
            dialect = "American",
            linters = {
                Dashes = false,
                DisjointPrefixes = false,
                EllipsisLength = false,
                ExpandArgument = false,
                ExpandConfiguration = false,
                ExpandDependencies = false,
                ExpandDirectory = false,
                ExpandStandardInputAndOutput = false,
                NumericRangeEnDash = false,
                OrthographicConsistency = false,
                SentenceCapitalization = false,
                Spaces = false,
                SpellCheck = false,
                SplitWords = false,
                UseEllipsisCharacter = false,
            },
        },
    },
})
vim.lsp.enable({
    "agnix",
    "bashls", -- ShellCheck
    "blood",
    "emmylua_ls",
    "harper_ls",
    "jsonls", -- schema from each file's $schema, as v8r
    "lean",
    "oxfmt",
    "oxlint",
    "quint",
    "rumdl",
    "rust_analyzer",
    "sourcekit",
    "tombi",
    "ts_query_ls",
    "tsrs",
    "typos_lsp",
    "yamlls",
})

-- Formatters (Zed's "formatter" per language). Command-line formatters:
vim.g.formatters_by_ft = {
    blood = { "bloodfmt" },
    json = { "oxfmt" },
    jsonc = { "oxfmt" },
    lua = { "stylua" },
    pkl = { "pkl_format" },
    sh = { "shfmt" },
    swift = { "swift" },
    yaml = { "yamlfmt" },
    zsh = { "shfmt" },
    -- Every other filetype (git and SSH config, Tera, environment.d,
    -- .gitignore, .editorconfig): no formatter exists, so hk's hygiene
    -- fixers (trailing-whitespace, newlines).
    ["_"] = { "trim_whitespace", "trim_newlines" },
}
vim.g.formatters = {
    bloodfmt = { command = "bloodfmt", stdin = true },
    oxfmt = { command = "oxfmt", args = { "--stdin-filepath", "$FILENAME" }, stdin = true },
    -- pkl-lsp formats the file on disk, not the buffer, when the buffer
    -- changed before the server started, so saving would revert those edits;
    -- the CLI formats what it's given. Exit code 11: it changed something.
    pkl_format = { command = "pkl", args = { "format", "-" }, stdin = true, exit_codes = { 0, 11 } },
    stylua = { prepend_args = { "--config-path", ".config/stylua.toml" } },
    swift = { args = { "format", "--configuration", ".config/swift-format.json", "$FILENAME", "--in-place" } },
    yamlfmt = { prepend_args = { "-conf", ".config/yamlfmt.yaml" } },
}
-- …and the language servers that format their own files:
vim.g.lsp_formatters = {
    javascript = "oxfmt",
    javascriptreact = "oxfmt",
    markdown = "rumdl",
    query = "ts_query_ls",
    rust = "rust_analyzer",
    toml = "tombi",
    typescript = "oxfmt",
    typescriptreact = "oxfmt",
}
-- Oxlint's safe fixes, applied before Oxfmt formats.
vim.g.code_actions_on_format = {
    javascript = { "source.fixAll.oxc" },
    javascriptreact = { "source.fixAll.oxc" },
    typescript = { "source.fixAll.oxc" },
    typescriptreact = { "source.fixAll.oxc" },
}

-- Linters with no language server (.config/efm-langserver.yaml's, for Zed).
vim.g.linters_by_ft = {
    gitconfig = { "editorconfig-checker" },
    lua = { "selene" },
    sshconfig = { "editorconfig-checker" },
    swift = { "swift_format", "swiftlint" },
    yaml = { "yamllint" },
    zsh = { "zsh" },
}
local by_ft = vim.g.linters_by_ft
for _, ft in ipairs({
    "lua",
    "swift",
    "yaml",
    "zsh",
    "markdown",
    "typescript",
    "typescriptreact",
    "javascript",
    "toml",
    "json",
    "jsonc",
    "rust",
}) do
    by_ft[ft] = by_ft[ft] or {}
    table.insert(by_ft[ft], "repository_policy")
end
vim.g.linters_by_ft = by_ft
vim.g.linters = {
    selene = { args = { "--config", ".config/selene/selene.toml", "--display-style", "json", "-" } },
    -- SwiftLint loads SourceKit from mise's swift.org toolchain (see
    -- .config/hk.pkl). nvim-lint runs a linter that sets env with that env
    -- alone, so it keeps Neovim's own.
    swiftlint = {
        args = { "lint", "--config", ".config/swiftlint.yml", "--use-stdin" },
        env = vim.tbl_extend("force", vim.fn.environ(), {
            TOOLCHAIN_DIR = vim.fs.joinpath(mise_installs, "swift", "latest"),
        }),
    },
}
-- nvim-lint ships no built-in linter for `swift format lint --strict` (as hk's
-- swift-format step and .config/efm-langserver.yaml run it); register it once
-- nvim-lint is on runtimepath.
vim.api.nvim_create_autocmd({ "BufReadPre", "FileType" }, {
    pattern = { "*.swift", "swift" },
    callback = function()
        local ok, lint = pcall(require, "lint")
        if not ok or lint.linters.swift_format ~= nil then
            return
        end
        lint.linters.swift_format = {
            cmd = "swift",
            stdin = false,
            append_fname = true,
            args = { "format", "lint", "--configuration", ".config/swift-format.json", "--strict" },
            stream = "stderr",
            ignore_exitcode = true,
            parser = require("lint.parser").from_pattern(
                "[^:]+:(%d+):(%d+): (%w+): (.+)",
                { "lnum", "col", "severity", "message" },
                {
                    error = vim.diagnostic.severity.ERROR,
                    warning = vim.diagnostic.severity.WARN,
                },
                { source = "swift-format" }
            ),
        }
    end,
})

vim.api.nvim_create_autocmd({ "BufReadPre", "FileType" }, {
    callback = function()
        local ok, lint = pcall(require, "lint")
        if not ok or lint.linters.repository_policy ~= nil then
            return
        end
        lint.linters.repository_policy = {
            cmd = "bun",
            stdin = false,
            append_fname = true,
            args = { "--no-install", "packages/repository-policy/src/Bin.ts", "diagnose" },
            stream = "stdout",
            ignore_exitcode = true,
            parser = require("lint.parser").from_pattern(
                "^.-:(%d+):(%d+): error: (.+)",
                { "lnum", "col", "message" },
                nil,
                { source = "repository-policy", severity = vim.diagnostic.severity.ERROR }
            ),
        }
    end,
})
