local lu = require("luaunit")
local write = require("atomic_file")
local TestReceipt = {}

function TestReceipt.testAtomicReplacement()
    local path = os.tmpname()
    write(path, "previous")
    write(path, "replacement")
    local handle = assert(io.open(path, "rb"))
    local bytes = handle:read("*a")
    handle:close()
    os.remove(path)
    lu.assertEquals(bytes, "replacement")
    lu.assertEquals(io.open(path .. ".tmp", "rb"), nil)
end

function TestReceipt.testMissingParent()
    local path = os.tmpname()
    os.remove(path)
    lu.assertErrorMsgContains("cannot write", write, path .. "/receipt", "bytes")
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestReceipt", TestReceipt } }))
