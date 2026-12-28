--- Unit tests for lib/zeron.lua. mise's `cmd`, `http` and `json` modules and
--- the RUNTIME global are replaced with fakes, so nothing touches the network
--- or the system. Run by hk's lua-test step under LuaJIT (Lua 5.1, like mise).

local lu = require("luaunit")

-- Each test sets these to control what the fake modules return.
local fake = {
    exists = false,
    published = false,
    cleaned = {},
    version = "0.3.28",
    exec = {}, -- command pattern -> output
    commands = {}, -- commands run, in order
    response = nil, -- http.get result
    decoded = nil, -- json.decode result (nil makes it fail)
}

package.preload["cmd"] = function()
    return {
        exec = function(command, opts)
            table.insert(fake.commands, command)
            if fake.rejected and command:find("spctl", 1, true) and not command:find("|| true", 1, true) then
                error("assessment failed")
            elseif command == "mktemp -d" then
                return "/work"
            elseif command:find("rm -rf", 1, true) then
                table.insert(fake.cleaned, opts.env.WORK or opts.env.DIR)
                return ""
            elseif command:find("renamex_np", 1, true) then
                fake.published = true
                return ""
            elseif command:find("plutil", 1, true) and opts.env.KEY == "CFBundleShortVersionString" then
                return fake.version
            end
            for pattern, output in pairs(fake.exec) do
                if command:find(pattern, 1, true) then
                    return output
                end
            end
            error("unexpected command: " .. command)
        end,
    }
end
package.preload["file"] = function()
    return {
        exists = function()
            return fake.exists
        end,
    }
end
package.preload["http"] = function()
    return {
        download_file = function(_opts, path)
            lu.assertEquals(path, "/work/zeron-app.tar.gz")
        end,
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

local zeron = require("zeron")
local script = assert(arg[0], "missing test path")
local root = assert(script:match("^(.*)/tests/"), "missing plugin directory")
dofile(root .. "/metadata.lua")
dofile(root .. "/hooks/package_install.lua")

local SHA = string.rep("a", 64)

---@param digest? string
---@return table
local function manifest(digest)
    return {
        version = "0.3.28",
        minimumMacOS = "13.0",
        files = { ["zeron-0.3.28-macos-arm64-app.tar.gz"] = { sha256 = digest or SHA } },
    }
end

local function reset()
    fake.rejected = false
    fake.exists = false
    fake.published = false
    fake.cleaned = {}
    fake.version = "0.3.28"
    fake.exec = {}
    fake.commands = {}
    fake.response = { status_code = 200, body = "{}" }
    fake.decoded = manifest()
    RUNTIME.osType = "darwin"
    RUNTIME.archType = "arm64"
end

local TestChannel = {}
TestChannel.setUp = reset

function TestChannel.testKnownApp()
    lu.assertEquals(zeron.channel("app").app, "Zeron.app")
    lu.assertEquals(zeron.channel("app").bundle_id, "sh.zeron.app")
end

function TestChannel.testUnknownPackage()
    lu.assertErrorMsgContains('unknown Zeron package "beta"', zeron.channel, "beta")
end

local TestTrim = {}

function TestTrim.testStripsTrailingWhitespaceOnly()
    lu.assertEquals(zeron.trim("  value \n\t"), "  value")
    lu.assertEquals(zeron.trim(""), "")
end

local TestAsset = {}

function TestAsset.testNamesTheAppArchive()
    lu.assertEquals(zeron.asset_name("0.3.28", "arm64"), "zeron-0.3.28-macos-arm64-app.tar.gz")
end

local TestLatest = {}
TestLatest.setUp = reset

function TestLatest.testReturnsRelease()
    local release = zeron.latest("app")
    lu.assertEquals(release.version, "0.3.28")
    lu.assertEquals(release.sha256, SHA)
    lu.assertEquals(release.minimum_macos, "13.0")
    lu.assertEquals(
        release.url,
        "https://github.com/zeronsh/zeron/releases/download/v0.3.28/zeron-0.3.28-macos-arm64-app.tar.gz"
    )
end

function TestLatest.testRejectsOtherPlatforms()
    RUNTIME.osType = "linux"
    lu.assertErrorMsgContains("macOS only", zeron.latest, "app")
end

function TestLatest.testRejectsUnknownArchitecture()
    RUNTIME.archType = "amd64"
    lu.assertErrorMsgContains("no Zeron builds for architecture amd64", zeron.latest, "app")
end

function TestLatest.testRejectsHttpErrors()
    fake.response = { status_code = 404, body = "" }
    lu.assertErrorMsgContains("HTTP 404", zeron.latest, "app")
end

function TestLatest.testRejectsInvalidJson()
    fake.decoded = nil
    lu.assertErrorMsgContains("changed shape", zeron.latest, "app")
end

function TestLatest.testRejectsMissingFiles()
    fake.decoded = { version = "0.3.28" }
    lu.assertErrorMsgContains("changed shape", zeron.latest, "app")
end

function TestLatest.testRejectsMissingAsset()
    fake.decoded = { version = "0.3.28", files = {} }
    lu.assertErrorMsgContains("no SHA-256", zeron.latest, "app")
end

function TestLatest.testRejectsPathInVersion()
    fake.decoded = { version = "1/other", files = {} }
    lu.assertErrorMsgContains("invalid Zeron release version", zeron.latest, "app")
end

function TestLatest.testNormalizesUppercaseDigest()
    fake.decoded = manifest(SHA:upper())
    lu.assertEquals(zeron.latest("app").sha256, SHA)
end

function TestLatest.testRejectsShortChecksum()
    fake.decoded = { version = "0.3.28", files = { ["zeron-0.3.28-macos-arm64-app.tar.gz"] = { sha256 = "abc" } } }
    lu.assertErrorMsgContains("no SHA-256", zeron.latest, "app")
end

local TestVerify = {}
TestVerify.setUp = reset

local function trusted_app()
    fake.exec["codesign --verify"] = ""
    fake.exec["codesign --display"] = "Authority=Developer ID Application\nTeamIdentifier=" .. zeron.TEAM_ID .. "\n"
    fake.exec["spctl --assess"] = "/tmp/Zeron.app: accepted\nsource=Notarized Developer ID\n"
    fake.exec["plutil -extract"] = "sh.zeron.app\n"
end

function TestVerify.testAcceptsTrustedApp()
    trusted_app()
    zeron.verify("/tmp/Zeron.app", zeron.channel("app"))
    lu.assertEquals(#fake.commands, 4)
end

function TestVerify.testRejectsOtherTeam()
    trusted_app()
    fake.exec["codesign --display"] = "TeamIdentifier=ABCDE12345\n"
    lu.assertErrorMsgContains("Team ID ABCDE12345", zeron.verify, "/tmp/Zeron.app", zeron.channel("app"))
end

function TestVerify.testRejectsUnnotarizedApp()
    trusted_app()
    fake.exec["spctl --assess"] = "/tmp/Zeron.app: rejected\n"
    lu.assertErrorMsgContains("not a notarized", zeron.verify, "/tmp/Zeron.app", zeron.channel("app"))
end

function TestVerify.testRejectsWrongBundleId()
    trusted_app()
    fake.exec["plutil -extract"] = "sh.zeron.other\n"
    lu.assertErrorMsgContains("expected sh.zeron.app", zeron.verify, "/tmp/Zeron.app", zeron.channel("app"))
end

function TestVerify.testRejectsPartialFields()
    trusted_app()
    fake.exec["codesign --display"] = "Identifier=TeamIdentifier=" .. zeron.TEAM_ID .. "\nTeamIdentifier=OTHER"
    lu.assertErrorMsgContains("Team ID OTHER", zeron.verify, "/tmp/Zeron.app", zeron.APP)
    trusted_app()
    fake.exec["spctl --assess"] = "source=Notarized Developer ID (revoked)"
    lu.assertErrorMsgContains("not a notarized", zeron.verify, "/tmp/Zeron.app", zeron.APP)
end

local TestInstall = {}

function TestInstall.setUp()
    reset()
    trusted_app()
    fake.exec["mkdir -p"] = "/stage"
    fake.exec["shasum"] = SHA .. "  archive"
    fake.exec["tar -xzf"] = ""
    fake.exec["test -d"] = ""
    fake.exec["ditto"] = ""
end

local function install()
    local hook = assert(PLUGIN.PackageInstall, "missing install hook")
    hook(PLUGIN, { packages = { { name = "app" } } })
end

function TestInstall.testPublishesAndCleansBothDirectories()
    install()
    lu.assertEquals(fake.published, true)
    lu.assertEquals(fake.cleaned, { "/stage", "/work" })
end

function TestInstall.testExistingAppStopsBeforeDownload()
    fake.exists = true
    lu.assertErrorMsgContains("already exists", install)
    lu.assertEquals(fake.commands, {})
end

function TestInstall.testBadChecksumStopsBeforeExtraction()
    fake.exec["shasum"] = string.rep("b", 64)
    fake.exec["tar -xzf"] = nil
    lu.assertErrorMsgContains("SHA-256", install)
    lu.assertEquals(fake.published, false)
    lu.assertEquals(fake.cleaned, { "/work" })
end

function TestInstall.testVersionMismatchStopsPublication()
    fake.version = "0.3.27"
    lu.assertErrorMsgContains("has version 0.3.27", install)
    lu.assertEquals(fake.published, false)
    lu.assertEquals(fake.cleaned, { "/work" })
end

function TestInstall.testFailedAssessmentOverridesNotarizedSource()
    fake.rejected = true
    lu.assertErrorMsgContains("assessment failed", install)
    lu.assertEquals(fake.published, false)
    lu.assertEquals(fake.cleaned, { "/work" })
end

os.exit(lu.LuaUnit.new():runSuiteByInstancesNoCmdLineParsing({
    { "TestChannel", TestChannel },
    { "TestTrim", TestTrim },
    { "TestAsset", TestAsset },
    { "TestLatest", TestLatest },
    { "TestVerify", TestVerify },
    { "TestInstall", TestInstall },
}))
