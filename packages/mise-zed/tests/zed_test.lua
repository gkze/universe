--- Unit tests for lib/zed.lua. mise's `cmd`, `http` and `json` modules and the
--- RUNTIME global are replaced with fakes, so nothing touches the network or
--- the system. Run by hk's lua-test step under LuaJIT (Lua 5.1, like mise).

local lu = require("luaunit")

-- Each test sets these to control what the fake modules return.
local fake = {
    exec = {}, -- command pattern -> output
    commands = {}, -- commands run, in order
    response = nil, -- http.get result
    decoded = nil, -- json.decode result (nil makes it fail)
}

package.preload["cmd"] = function()
    return {
        exec = function(command, _opts)
            table.insert(fake.commands, command)
            for pattern, output in pairs(fake.exec) do
                if command:find(pattern, 1, true) then
                    return output
                end
            end
            error("unexpected command: " .. command)
        end,
    }
end
package.preload["http"] = function()
    return {
        get = function(_opts)
            return fake.response
        end,
    }
end
package.preload["json"] = function()
    return {
        decode = function(_body)
            if fake.decoded == nil then
                error("invalid JSON")
            end
            return fake.decoded
        end,
    }
end

-- mise sets RUNTIME before loading a plugin; reset() restores these values.
RUNTIME = { osType = "darwin", archType = "arm64" }

local zed = require("zed")

local function reset()
    fake.exec = {}
    fake.commands = {}
    fake.response = { status_code = 200, body = "{}" }
    fake.decoded = nil
    RUNTIME.osType = "darwin"
    RUNTIME.archType = "arm64"
end

local TestChannel = {}
TestChannel.setUp = reset

function TestChannel.testKnownChannels()
    lu.assertEquals(zed.channel("stable").app, "Zed.app")
    lu.assertEquals(zed.channel("nightly").bundle_id, "dev.zed.Zed-Nightly")
end

function TestChannel.testUnknownChannel()
    lu.assertErrorMsgContains('unknown Zed channel "beta"', zed.channel, "beta")
end

local TestTrim = {}

function TestTrim.testStripsTrailingWhitespaceOnly()
    lu.assertEquals(zed.trim("  value \n\t"), "  value")
    lu.assertEquals(zed.trim(""), "")
end

local TestLatest = {}
TestLatest.setUp = reset

function TestLatest.testReturnsRelease()
    fake.decoded = { version = "0.300.0", url = "https://zed.dev/Zed.dmg" }
    lu.assertEquals(zed.latest("stable"), { version = "0.300.0", url = "https://zed.dev/Zed.dmg" })
end

function TestLatest.testRejectsOtherPlatforms()
    RUNTIME.osType = "linux"
    lu.assertErrorMsgContains("macOS only", zed.latest, "stable")
end

function TestLatest.testRejectsUnknownArchitecture()
    RUNTIME.archType = "riscv64"
    lu.assertErrorMsgContains("no Zed builds for architecture riscv64", zed.latest, "stable")
end

function TestLatest.testRejectsHttpErrors()
    fake.response = { status_code = 404, body = "" }
    lu.assertErrorMsgContains("HTTP 404", zed.latest, "stable")
end

function TestLatest.testRejectsInvalidJson()
    lu.assertErrorMsgContains("changed shape", zed.latest, "stable")
end

function TestLatest.testRejectsMissingFields()
    fake.decoded = { version = "0.300.0" }
    lu.assertErrorMsgContains("changed shape", zed.latest, "stable")
end

function TestLatest.testRejectsPlainHttpUrl()
    fake.decoded = { version = "0.300.0", url = "http://zed.dev/Zed.dmg" }
    lu.assertErrorMsgContains("non-HTTPS", zed.latest, "stable")
end

local TestVerify = {}
TestVerify.setUp = reset

local function trusted_app()
    fake.exec["codesign --verify"] = ""
    fake.exec["codesign --display"] = "Authority=Developer ID Application\nTeamIdentifier=" .. zed.TEAM_ID .. "\n"
    fake.exec["spctl --assess"] = "/tmp/Zed.app: accepted\nsource=Notarized Developer ID\n"
    fake.exec["plutil -extract"] = "dev.zed.Zed\n"
end

function TestVerify.testAcceptsTrustedApp()
    trusted_app()
    zed.verify("/tmp/Zed.app", zed.channel("stable"))
    lu.assertEquals(#fake.commands, 4)
end

function TestVerify.testRejectsOtherTeam()
    trusted_app()
    fake.exec["codesign --display"] = "TeamIdentifier=ABCDE12345\n"
    lu.assertErrorMsgContains("Team ID ABCDE12345", zed.verify, "/tmp/Zed.app", zed.channel("stable"))
end

function TestVerify.testRejectsUnnotarizedApp()
    trusted_app()
    fake.exec["spctl --assess"] = "/tmp/Zed.app: rejected\n"
    lu.assertErrorMsgContains("not a notarized", zed.verify, "/tmp/Zed.app", zed.channel("stable"))
end

function TestVerify.testRejectsWrongBundleId()
    trusted_app()
    lu.assertErrorMsgContains("expected dev.zed.Zed-Nightly", zed.verify, "/tmp/Zed.app", zed.channel("nightly"))
end

local runner = lu.LuaUnit.new()
runner:runSuiteByInstances({
    { "TestChannel", TestChannel },
    { "TestTrim", TestTrim },
    { "TestLatest", TestLatest },
    { "TestVerify", TestVerify },
})
os.exit(runner.result.notSuccessCount == 0 and 0 or 1)
