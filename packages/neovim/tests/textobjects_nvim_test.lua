-- Tree-sitter text object coverage, per language. Runs inside Neovim (it needs
-- vim.treesitter): nvim --clean -l
-- packages/neovim/tests/textobjects_nvim_test.lua with LuaUnit on LUA_PATH
-- (hk's nvim-test step).
--
-- Each language lists the construct groups it lacks, with the reason; every
-- other group is required. For each language the textobjects query must load
-- against the installed parser, define every required capture and match each
-- one in the sample, and must not define a group marked as lacking (a stale
-- reason). Every installed parser must appear here or in NO_TEXTOBJECTS.
local lu = require("luaunit")

-- This file is <package>/tests/textobjects_nvim_test.lua
local source = assert(debug.getinfo(1, "S"), "no source information").source:sub(2)
local package_dir = vim.fs.dirname(vim.fs.dirname(vim.fn.fnamemodify(source, ":p")))
local data = vim.fn.stdpath("data") --[[@as string]]
local rocks_parsers = vim.fs.joinpath(data, "rocks", "lib", "lua", "5.1")
local textobjects = vim.fs.joinpath(data, "site", "pack", "rocks", "start", "nvim-treesitter-textobjects")
local git_parsers = vim.fs.joinpath(data, "site", "pack", "rocks", "start", "tree-sitter-*")

-- Our queries (files/nvim/queries), upstream's, and the parsers from rocks and
-- from git (Blood, Quint)
vim.opt.runtimepath:prepend(vim.fs.joinpath(package_dir, "files", "nvim"))
vim.opt.runtimepath:append(textobjects)
vim.opt.runtimepath:append(rocks_parsers)
vim.opt.runtimepath:append(git_parsers)
dofile(vim.fs.joinpath(package_dir, "files", "nvim", "lua", "plugins", "nvim-treesitter-textobjects.lua"))

--- Construct groups and their captures, as nvim-treesitter-textobjects names
--- them. Language-specific captures are listed with their samples.
---@type table<string, string[]>
local GROUPS = {
    assignment = { "assignment.inner", "assignment.lhs", "assignment.outer", "assignment.rhs" },
    attribute = { "attribute.inner", "attribute.outer" },
    block = { "block.inner", "block.outer" },
    call = { "call.inner", "call.outer" },
    class = { "class.inner", "class.outer" },
    comment = { "comment.inner", "comment.outer" },
    conditional = { "conditional.inner", "conditional.outer" },
    ["function"] = { "function.inner", "function.outer" },
    loop = { "loop.inner", "loop.outer" },
    number = { "number.inner" },
    parameter = { "parameter.inner", "parameter.outer" },
    regex = { "regex.inner", "regex.outer" },
    ["return"] = { "return.inner", "return.outer" },
    statement = { "statement.outer" },
}

-- Reasons shared by the data formats
local DATA = {
    attribute = "no attributes",
    call = "no calls",
    class = "no classes",
    conditional = "no conditionals",
    ["function"] = "no functions",
    loop = "no loops",
    regex = "no regex literals",
    ["return"] = "no returns",
}

--- Parsers with no textobjects query, and why.
local NO_TEXTOBJECTS = {
    markdown_inline = "inline spans inside Markdown; markdown's query covers the document",
    vimdoc = "help text has no code structure",
}

---@class TextobjectsLanguage
---@field lang string
---@field lacks table<string, string> group or capture -> reason
---@field extra? string[] language-specific captures
---@field sample string

---@param extra table<string, string>
---@return table<string, string>
local function data_format(extra)
    return vim.tbl_extend("error", DATA, extra)
end

-- Samples use each language's own indentation (a diff's one-space context
-- lines, git config's tabs), not this file's.
-- editorconfig-checker-disable
---@param lang string
---@return TextobjectsLanguage
local function shell_language(lang)
    return {
        lang = lang,
        lacks = {
            attribute = "no attributes",
            class = "no classes",
        },
        sample = [==[
# comment
greet() {
    local name=$1
    echo "hi $name" | tr a-z A-Z
    if [[ $name =~ ^a ]]; then return 0; fi
    for x in a b; do echo $x; done
    while true; do break; done
    case $1 in a) echo a ;; esac
    { echo grouped; }
    return 1
}
greet world 42
]==],
    }
end

---@type TextobjectsLanguage[]
local LANGUAGES = {
    shell_language("bash"),
    {
        lang = "blood",
        lacks = { regex = "no regex literals" },
        sample = [==[
namespace demo
// line comment
/// doc comment
@derive(Clone)
pub struct Point { pub x: u64, y: u64 }
fn add(a: u64, b: u64) -> u64 {
    let c: u64 = a + 1
    c = c * 2
    if c > 1 { return c } else { c = 0 }
    for i in 0..3 { print(i, c) }
    while c > 0 { c = c - 1 }
    match c { 0 => add(c, b), _ => c }
    let f = |v, w| v + w
    c
}
]==],
    },
    {
        lang = "c",
        lacks = { regex = "no regex literals" },
        sample = [==[
// line comment
/* block comment */
__attribute__((unused)) static int g;
struct P { int x; };
[[nodiscard]] int add(int a, int b) {
    int c = a + b;
    c = c * 2;
    if (c > 1) { return c; } else { c = 0; }
    for (int i = 0; i < 3; i++) { printf("%d", i); }
    while (c) { c--; }
    return 0;
}
]==],
    },
    {
        lang = "diff",
        lacks = {
            assignment = "no assignments",
            attribute = "no attributes",
            call = "no calls",
            comment = "no comments",
            conditional = "no conditionals",
            ["function"] = "no functions",
            loop = "no loops",
            number = "line ranges aren't values",
            parameter = "no parameters",
            regex = "no regex literals",
            ["return"] = "no returns",
        },
        sample = [==[
diff --git a/f b/f
index 83db48f..bf269f4 100644
--- a/f
+++ b/f
@@ -1,2 +1,2 @@
 context
-old
+new
]==],
    },
    {
        lang = "editorconfig",
        lacks = data_format({
            number = "values are untyped strings",
            parameter = "no lists",
        }),
        sample = [==[
# comment
root = true
[*.lua]
indent_size = 4
[*]
charset = utf-8
]==],
    },
    {
        lang = "git_config",
        lacks = data_format({
            number = "values are untyped strings",
            parameter = "no lists",
        }),
        sample = [==[
# comment
[core]
	editor = nvim
[includeIf "gitdir:~/x/"]
	path = ~/y
]==],
    },
    {
        lang = "gitcommit",
        lacks = data_format({
            number = "no numbers",
            parameter = "no lists",
            statement = "message lines are prose",
        }),
        sample = [==[
feat: subject

Body text.

Signed-off-by: A <a@example.com>
# Please enter the commit message for your changes.
# On branch main
]==],
    },
    {
        lang = "gitignore",
        lacks = data_format({
            assignment = "no assignments",
            block = "no blocks",
            number = "no numbers",
            parameter = "no lists",
        }),
        sample = [==[
# comment
*.log
!keep.log
]==],
    },
    {
        lang = "javascript",
        lacks = {},
        sample = [==[
// line comment
/* block */
@dec class C { m() {} }
function f(a, b) {
  let x = 1;
  x = 2;
  if (x) { return x; } else { x = 3; }
  for (let i = 0; i < 3; i++) { g(i); }
  while (false) {}
  const r = /ab+c/g;
  const el = <div id="a">t</div>;
  return a;
}
]==],
    },
    {
        lang = "json",
        lacks = data_format({}),
        sample = [==[
// comment
{ "name": "x", "n": 1.5, "list": [1, 2, { "a": true }] }
]==],
    },
    {
        lang = "jsonc",
        lacks = data_format({}),
        sample = [==[
// line comment
/* block comment */
{ "name": "x", "n": 1, "list": [1, 2] }
]==],
    },
    {
        lang = "latex",
        lacks = {
            attribute = "no decorators",
            conditional = "TeX conditionals parse as separate commands",
            loop = "loop macros have no dedicated syntax",
            regex = "no regex literals",
            ["return"] = "macros expand in place",
        },
        extra = { "frame.inner", "frame.outer" },
        sample = [==[
% A slide
\newcommand{\greet}[1]{Hello #1}
\setcounter{page}{3}
\section{Welcome}
\begin{frame}
\greet{world}
\end{frame}
]==],
    },
    {
        lang = "lua",
        lacks = {
            attribute = "no attributes in Lua 5.1 (LuaJIT)",
            class = "no classes",
            regex = "Lua patterns are plain strings",
        },
        sample = [==[
-- line comment
--[[ block ]]
local x = 1
local function f(a, b)
    if a then return a else x = 2 end
    for i = 1, 3 do print(i) end
    while false do end
    return b
end
local t = { 1, 2 }
f(x, t)
]==],
    },
    {
        lang = "markdown",
        lacks = {
            assignment = "no assignments",
            attribute = "no attributes",
            call = "no calls",
            ["comment.inner"] = "an HTML comment's block ends after its newline, so an offset can't cut -->",
            conditional = "no conditionals",
            ["function"] = "no functions",
            loop = "no loops",
            number = "no numbers",
            parameter = "no parameters",
            regex = "no regex literals",
            ["return"] = "no returns",
            statement = "paragraphs and lists are blocks",
        },
        sample = [==[
# Heading

<!-- a comment -->

Text.

```lua
local x = 1
```
]==],
    },
    {
        lang = "pkl",
        lacks = {
            regex = 'regexes are Regex("…") calls, not literals',
            ["return"] = "expression-based: no return statements",
        },
        sample = [==[
/// doc comment
// line comment
/* block */
module example
import "pkl:math"
class Bird {
  name: String
  function greet(other: String): String = "hi \(other)"
}
local n = 42
@Deprecated { message = "old" }
f = 1.5
biggest = math.max(1, 2)
bird: Bird = new { name = "x" }
list = new Listing { 1; 2 }
mapped = list.toList().map((x) -> x + 1)
cond = if (n > 1) "a" else "b"
items { for (x in list) { x } when (n == 42) { extra = true } }
]==],
    },
    {
        lang = "query",
        lacks = {
            assignment = "no assignments",
            attribute = "no attributes",
            class = "no classes",
            conditional = "alternations aren't conditionals",
            ["function"] = "no functions",
            loop = "quantifiers aren't loops",
            number = "no numbers",
            regex = "patterns are strings given to predicates",
            ["return"] = "no returns",
        },
        sample = [==[
; comment
(function_definition
  name: (identifier) @name) @function.outer
((identifier) @x
  (#eq? @x "y"))
]==],
    },
    {
        lang = "quint",
        lacks = {
            attribute = "no attributes",
            loop = "no loops",
            regex = "no regex literals",
            ["return"] = "no returns",
        },
        sample = [==[
// line comment
/// doc comment
module demo {
  /* block comment */
  var n: int
  pure val two = 1 + 1
  pure def add(a: int, b: int): int = a + b
  action init = n' = 0
  action step = any {
    n' = add(n, two),
    all { n > 3, n' = if (n > 5) 0 else 1 },
  }
  val doubled = Set(1, 2).map(x => x * 2)
}
]==],
    },
    {
        lang = "rust",
        lacks = { regex = "no regex literals" },
        sample = [==[
#![allow(dead_code)]
#[derive(Debug)]
struct S { a: i32 }
/// doc comment
// line comment
/* block */
fn f(x: i32, y: i32) -> i32 {
    let mut z = x + 1;
    z = z * 2;
    if z > 1 { return z; } else { z = 0; }
    for i in 0..3 { println!("{}", i); }
    while false {}
    g(z, y)
}
]==],
    },
    {
        lang = "swift",
        lacks = {},
        sample = [==[
@MainActor
struct Point: Equatable {
    var x: Int = 0
    func move(by dx: Int, label: String) -> Int {
        let y = dx + 1
        if y > 2 { return y } else { x = 3 }
        guard y > 0 else { return 0 }
        switch y { case 1: break; default: break }
        for i in 0..<3 { print(i) }
        while y < 10 { }
        repeat { } while false
        let r = /ab+c/
        do { try foo() } catch { }
        return y
    }
}
protocol Shape { func area() -> Double }
extension Point { }
enum E { case a, b }
// line comment
/* block comment */
]==],
    },
    {
        lang = "toml",
        lacks = data_format({}),
        sample = [==[
# comment
title = "x"
n = 42
[table]
key = { a = 1, b = 2 }
arr = [1, 2]
[[items]]
name = "y"
]==],
    },
    {
        lang = "typescript",
        lacks = {},
        sample = [==[
// line comment
/* block */
@dec class C { m(a: number): number { return a } }
function f(a: number, b: string): number {
  let x = 1;
  x = 2;
  if (x) { return x; } else { x = 3; }
  for (let i = 0; i < 3; i++) { g(i); }
  while (false) {}
  const r = /ab+c/g;
  return a;
}
]==],
    },
    {
        lang = "vim",
        lacks = {
            attribute = "no attributes",
            class = "no classes",
        },
        sample = [==[
" comment
function! F(a, b) abort
  let x = 1
  call F(1, 2)
  echo len(x)
  if x =~# '^a'
    let x = 2
  endif
  for i in range(3)
    echo i
  endfor
  while 0
  endwhile
  return x
endfunction
syntax match Foo /ab\+/
s/foo/bar/g
]==],
    },
    {
        lang = "yaml",
        lacks = data_format({}),
        sample = [==[
# comment
key: value
n: 3
list:
  - a
  - b
map: { a: 1, b: 2 }
seq: [1, 2]
]==],
    },
    shell_language("zsh"),
}
-- editorconfig-checker-enable

--- The captures a language must have: every group's, minus what it lacks.
---@param language TextobjectsLanguage
---@return string[]
local function required(language)
    local captures = vim.list_extend({}, language.extra or {})
    for group, members in pairs(GROUPS) do
        if not language.lacks[group] then
            vim.list_extend(
                captures,
                vim.tbl_filter(function(capture)
                    return not language.lacks[capture]
                end, members)
            )
        end
    end
    table.sort(captures)
    return captures
end

--- The capture names a query defines, and those matching in the sample.
---@param language TextobjectsLanguage
---@return table<string, boolean> defined, table<string, boolean> matched
local function coverage(language)
    local query = vim.treesitter.query.get(language.lang, "textobjects")
    assert(query, language.lang .. ": no textobjects query")
    local defined = {} ---@type table<string, boolean>
    for _, name in ipairs(query.captures) do
        defined[name] = true
    end
    local trees = vim.treesitter.get_string_parser(language.sample, language.lang):parse()
    assert(trees and #trees > 0, language.lang .. ": the sample doesn't parse")
    local root = trees[1]:root()
    assert(not root:has_error(), language.lang .. ": the sample doesn't parse cleanly")
    local matched = {} ---@type table<string, boolean>
    for id in query:iter_captures(root, language.sample) do
        matched[query.captures[id]] = true
    end
    return defined, matched
end

local TestTextobjects = {}

-- Check the plugin’s selection too. A capture can match but still include the marker.
function TestTextobjects.test_comment_ranges()
    local shared = require("nvim-treesitter-textobjects.shared")
    for lang, marker in pairs({ bash = "#", zsh = "#", latex = "%" }) do
        local buf = vim.api.nvim_create_buf(false, true)
        vim.api.nvim_buf_set_lines(buf, 0, -1, false, { marker .. " hello" })
        vim.bo[buf].filetype = lang
        assert(vim.treesitter.get_parser(buf, lang)):parse()
        local inner = shared.textobject_at_point("@comment.inner", "textobjects", buf, { 1, 3 })
        local outer = shared.textobject_at_point("@comment.outer", "textobjects", buf, { 1, 3 })
        vim.api.nvim_buf_delete(buf, { force = true })
        lu.assertEquals(inner, { 0, 1, 1, 0, 7, 7 }, lang)
        lu.assertEquals(outer, { 0, 0, 0, 0, 7, 7 }, lang)
    end
end

for _, language in ipairs(LANGUAGES) do
    TestTextobjects["test_" .. language.lang] = function()
        local defined, matched = coverage(language)
        local missing, unmatched, stale = {}, {}, {}
        for _, capture in ipairs(required(language)) do
            if not defined[capture] then
                table.insert(missing, capture)
            elseif not matched[capture] then
                table.insert(unmatched, capture)
            end
        end
        for lacking in pairs(language.lacks) do
            for _, capture in ipairs(GROUPS[lacking] or { lacking }) do
                if defined[capture] then
                    table.insert(stale, lacking)
                    break
                end
            end
        end
        table.sort(stale)
        lu.assertEquals(missing, {}, language.lang .. ": required captures the query doesn't define")
        lu.assertEquals(unmatched, {}, language.lang .. ": required captures that match nothing in the sample")
        lu.assertEquals(stale, {}, language.lang .. ": marked as lacking, but the query defines them")
    end
end

function TestTextobjects.test_every_parser_is_covered()
    local covered = vim.tbl_extend("error", NO_TEXTOBJECTS, {})
    for _, language in ipairs(LANGUAGES) do
        covered[language.lang] = "listed"
    end
    local uncovered = {}
    for _, file in ipairs(vim.api.nvim_get_runtime_file("parser/*.so", true)) do
        local lang = vim.fn.fnamemodify(file, ":t:r")
        if not covered[lang] then
            table.insert(uncovered, lang)
        end
    end
    table.sort(uncovered)
    lu.assertEquals(uncovered, {}, "parsers without a coverage entry")
end

local runner = lu.LuaUnit.new()
runner:runSuiteByInstances({
    { "TestTextobjects", TestTextobjects },
})
os.exit(runner.result.notSuccessCount == 0 and 0 or 1)
