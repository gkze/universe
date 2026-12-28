-- Exercise the native directory rename, including the race after file.exists.
local lu = require("luaunit")
local dir, target, scratch = "", "", ""
local failure = ""
---@type fun(): boolean
local exists

---@param path string
local function mkdir(path)
    assert(os.execute('mkdir "' .. path .. '"') == 0, "cannot create " .. path)
end

package.preload["cmd"] = function()
    return {
        exec = function(command, opts)
            if command:find("mktemp", 1, true) then
                lu.assertEquals(opts.env.DIR, dir)
                mkdir(scratch)
                return scratch .. "\n"
            elseif command:find("ditto", 1, true) then
                mkdir(opts.env.STAGING)
                mkdir(opts.env.STAGING .. "/Contents")
                if failure == "ditto" then
                    error("copy failed")
                end
            elseif command:find("codesign", 1, true) then
                if failure == "codesign" then
                    error("verification failed")
                end
            elseif command:find("rm -rf", 1, true) then
                lu.assertEquals(opts.env.DIR, scratch)
                assert(os.execute('rm -rf "' .. scratch .. '"') == 0, "scratch cleanup failed")
            else
                lu.assertEquals(opts.env.TARGET, target)
                lu.assertEquals(opts.env.STAGING, scratch .. "/staged.app")
                local run = string.format('STAGING="%s" TARGET="%s" %s', opts.env.STAGING, target, command)
                assert(os.execute(run) == 0, "cannot publish")
            end
            return ""
        end,
    }
end
package.preload["file"] = function()
    return {
        exists = function(path)
            lu.assertEquals(path, target)
            return exists()
        end,
    }
end

local publish = require("publish")
local TestPublish = {}

function TestPublish.setUp()
    dir = os.tmpname()
    os.remove(dir)
    mkdir(dir)
    target = dir .. "/Example App.app"
    scratch = dir .. "/.install.123456"
    failure = ""
    exists = function()
        return false
    end
end

function TestPublish.tearDown()
    assert(os.execute('rm -rf "' .. dir .. '"') == 0, "scratch cleanup failed")
end

function TestPublish.testPublishesTheBundle()
    publish("/source", target)
    lu.assertEquals(os.execute('test -d "' .. target .. '/Contents"'), 0)
    lu.assertEquals(os.execute('test ! -e "' .. scratch .. '"'), 0)
end

local function assertUnpublished()
    lu.assertEquals(os.execute('test ! -e "' .. target .. '"'), 0)
    lu.assertEquals(os.execute('test ! -e "' .. scratch .. '"'), 0)
end

function TestPublish.testPartialCopyIsRemoved()
    failure = "ditto"
    lu.assertErrorMsgContains("copy failed", publish, "/source", target)
    assertUnpublished()
end

function TestPublish.testFailedVerificationRemovesCopy()
    failure = "codesign"
    lu.assertErrorMsgContains("verification failed", publish, "/source", target)
    assertUnpublished()
end

function TestPublish.testExistingTargetIsPreserved()
    mkdir(target)
    exists = function()
        return true
    end
    lu.assertErrorMsgContains("already exists", publish, "/source", target)
    lu.assertEquals(os.execute('rmdir "' .. target .. '"'), 0)
    lu.assertEquals(os.execute('test ! -e "' .. scratch .. '"'), 0)
end

function TestPublish.testEmptyDirectoryWinsAfterExistenceCheck()
    exists = function()
        mkdir(target)
        return false
    end
    lu.assertErrorMsgContains("cannot publish", publish, "/source", target)
    -- rmdir succeeds only if the competing directory still exists and is empty.
    lu.assertEquals(os.execute('rmdir "' .. target .. '"'), 0)
    lu.assertEquals(os.execute('test ! -e "' .. scratch .. '"'), 0)
end

function TestPublish.testConcurrentInstallWinsEvenAfterExistenceCheck()
    exists = function()
        mkdir(target)
        mkdir(target .. "/Original")
        return false
    end
    lu.assertErrorMsgContains("cannot publish", publish, "/source", target)
    lu.assertEquals(os.execute('test -d "' .. target .. '/Original"'), 0)
    lu.assertEquals(os.execute('test ! -e "' .. target .. '/staged.app"'), 0)
    lu.assertEquals(os.execute('test ! -e "' .. scratch .. '"'), 0)
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({ { "TestPublish", TestPublish } }))
