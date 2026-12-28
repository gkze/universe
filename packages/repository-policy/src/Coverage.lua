-- LuaUnit exits the VM, so each test file gets a fresh interpreter. Enumerate
-- every nested prototype before execution, including functions never called.
-- The Lua 5.1 editor library lacks these LuaJIT built-ins.
---@diagnostic disable-next-line: unresolved-require
local util = require("jit.util")
---@diagnostic disable-next-line: unresolved-require
local runtime = require("jit")
local test = assert(arg[1], "Missing test file")
local output = assert(arg[2], "Missing coverage output path")
local files = {}

---@param fn any LuaJIT function or child bytecode prototype
---@param lines table<integer,integer>
local function enumerate(fn, lines)
    local info = util.funcinfo(fn)
    for pc = 1, info.bytecodes - 1 do
        local line = util.funcinfo(fn, pc).currentline
        if line and line > 0 then
            lines[line] = 0
        end
    end
    for index = 1, info.gcconsts do
        local child = util.funck(fn, -index)
        if type(child) == "proto" then
            enumerate(child, lines)
        end
    end
end

for index = 3, #arg do
    local file = assert(arg[index], "Missing source file argument")
    local lines = {}
    enumerate(loadfile(file), lines)
    files["@" .. file] = lines
end

local exit = os.exit
---@param code integer|nil
local function finish(code)
    -- LuaJIT removes the active hook with the zero-argument overload.
    -- selene: allow(incorrect_standard_library_use)
    debug.sethook()
    if code == 0 or code == nil then
        local stream = assert(io.open(output, "w"))
        for source, lines in pairs(files) do
            for line, hit in pairs(lines) do
                assert(stream:write(source:sub(2), "\t", line, "\t", hit, "\n"))
            end
        end
        assert(stream:close())
    end
    exit(code)
end

runtime.off()
-- In this disposable VM, intercept LuaUnit's exit to flush coverage.
-- selene: allow(incorrect_standard_library_use)
os.exit = finish
-- LuaUnit must see only the test path, without the collector arguments.
-- selene: allow(incorrect_standard_library_use)
arg = { [0] = test }
-- The current-thread overload takes the callback first.
---@diagnostic disable-next-line: param-type-mismatch
debug.sethook(function(_, line)
    local lines = files[assert(debug.getinfo(2, "S")).source]
    if lines and lines[line] then
        lines[line] = 1
    end
end, "l")
dofile(test)
finish(0)
