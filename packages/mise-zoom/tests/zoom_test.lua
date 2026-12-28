--- Unit tests for lib/zoom.lua. mise's `cmd` and `file` modules and the RUNTIME
--- global are replaced with fakes, so nothing touches the network or the
--- system. Run by hk's lua-test step under LuaJIT (Lua 5.1, like mise).

local lu = require("luaunit")

--- What the fake modules return and record; each test sets these.
---@class ZoomTestFake
---@field exec table<string, string|fun(): string> Command pattern -> output, or a function that returns it
---@field commands string[] Commands run, in order
---@field envs table<string, string>[] Each command's environment, in the same order
---@field listings table<string, string[]> Directory -> file.list result
---@field entries table<string, string> Path -> "dir" or "file", for file.stat

---@type ZoomTestFake
local fake = { exec = {}, commands = {}, envs = {}, listings = {}, entries = {} }

package.preload["cmd"] = function()
    return {
        exec = function(command, opts)
            table.insert(fake.commands, command)
            table.insert(fake.envs, opts ~= nil and opts.env or {})
            for pattern, output in pairs(fake.exec) do
                if command:find(pattern, 1, true) then
                    if type(output) == "function" then
                        return output()
                    end
                    return output
                end
            end
            error("unexpected command: " .. command)
        end,
    }
end
package.preload["file"] = function()
    return {
        -- Like mise's: an error for a directory that doesn't exist.
        list = function(dir)
            local listing = fake.listings[dir]
            if listing == nil then
                error("No such file or directory (os error 2)")
            end
            return listing
        end,
        -- Like mise's: nil for a missing path, and an error for one under a
        -- regular file.
        stat = function(path)
            local parent = path:match("^(.*)/[^/]+$")
            while parent ~= nil and parent ~= "" do
                if fake.entries[parent] == "file" then
                    error("Not a directory (os error 20)")
                end
                parent = parent:match("^(.*)/[^/]+$")
            end
            local kind = fake.entries[path]
            if kind == nil then
                return nil
            end
            return { size = 0, is_file = kind == "file", is_dir = kind == "dir", is_symlink = false }
        end,
    }
end

-- mise sets RUNTIME before loading a plugin; reset() restores these values.
RUNTIME = { osType = "darwin", archType = "arm64" }

local zoom = require("zoom")

local WORKPLACE = zoom.package("workplace")

local function reset()
    fake.exec = {}
    fake.commands = {}
    fake.envs = {}
    fake.listings = {}
    fake.entries = {}
    RUNTIME.osType = "darwin"
    RUNTIME.archType = "arm64"
end

local TestPackage = {}
TestPackage.setUp = reset

function TestPackage.testKnownPackage()
    lu.assertEquals(WORKPLACE.app, "zoom.us.app")
    lu.assertEquals(WORKPLACE.bundle_id, "us.zoom.xos")
end

function TestPackage.testUnknownPackageNamesTheKnownOnes()
    lu.assertErrorMsgContains('unknown Zoom package "rooms" (expected workplace)', zoom.package, "rooms")
end

local TestTrim = {}

function TestTrim.testStripsTrailingWhitespaceOnly()
    lu.assertEquals(zoom.trim("  value \n\t"), "  value")
    lu.assertEquals(zoom.trim(""), "")
end

local TestInstallerUrl = {}
TestInstallerUrl.setUp = reset

function TestInstallerUrl.testAsksForAppleSiliconBuild()
    lu.assertEquals(
        zoom.installer_url(WORKPLACE),
        "https://zoom.us/client/latest/zoomusInstallerFull.pkg?archType=arm64"
    )
end

function TestInstallerUrl.testIntelBuildIsTheDefault()
    RUNTIME.archType = "amd64"
    lu.assertEquals(zoom.installer_url(WORKPLACE), "https://zoom.us/client/latest/zoomusInstallerFull.pkg")
end

function TestInstallerUrl.testRejectsOtherPlatforms()
    RUNTIME.osType = "linux"
    lu.assertErrorMsgContains("macOS only", zoom.installer_url, WORKPLACE)
end

function TestInstallerUrl.testRejectsUnknownArchitecture()
    RUNTIME.archType = "riscv64"
    lu.assertErrorMsgContains("no Zoom builds for architecture riscv64", zoom.installer_url, WORKPLACE)
end

local TestVerifyInstaller = {}
TestVerifyInstaller.setUp = reset

---@param origin string The signer Gatekeeper reports
local function assessed_installer(origin)
    fake.exec["spctl --assess --type install"] = "/tmp/Zoom.pkg: accepted\nsource=Notarized Developer ID\norigin="
        .. origin
        .. "\n"
end

function TestVerifyInstaller.testAcceptsZoomsInstaller()
    assessed_installer("Developer ID Installer: Zoom Communications, Inc. (" .. zoom.TEAM_ID .. ")")
    zoom.verify_installer("/tmp/Zoom.pkg")
    lu.assertEquals(#fake.commands, 1)
end

function TestVerifyInstaller.testRejectsUnnotarizedInstaller()
    fake.exec["spctl --assess --type install"] = "/tmp/Zoom.pkg: rejected\nsource=Unnotarized Developer ID\n"
    lu.assertErrorMsgContains("not a notarized", zoom.verify_installer, "/tmp/Zoom.pkg")
end

function TestVerifyInstaller.testRejectsOtherTeam()
    assessed_installer("Developer ID Installer: Somebody Else (ABCDE12345)")
    lu.assertErrorMsgContains("Team ID ABCDE12345", zoom.verify_installer, "/tmp/Zoom.pkg")
end

function TestVerifyInstaller.testReadsTheTeamIdFromTheEndOfTheName()
    assessed_installer("Developer ID Installer: Zoom (" .. zoom.TEAM_ID .. ") Lookalike (ABCDE12345)")
    lu.assertErrorMsgContains("Team ID ABCDE12345", zoom.verify_installer, "/tmp/Zoom.pkg")
end

function TestVerifyInstaller.testRejectsAnAppSigningCertificate()
    assessed_installer("Developer ID Application: Zoom Communications, Inc. (" .. zoom.TEAM_ID .. ")")
    lu.assertErrorMsgContains("Team ID nil", zoom.verify_installer, "/tmp/Zoom.pkg")
end

local TestUnpack = {}
TestUnpack.setUp = reset

--- An unpacked product archive as pkgutil leaves it: a Distribution file, a
--- Resources directory and one directory per component package.
---@param component table<string, string> The component's entries, path -> kind
local function expanded(component)
    fake.exec["pkgutil --expand-full"] = ""
    fake.listings["/tmp/expanded"] =
        { "/tmp/expanded/Distribution", "/tmp/expanded/Resources", "/tmp/expanded/zoomus.pkg" }
    fake.entries = {
        ["/tmp/expanded/Distribution"] = "file",
        ["/tmp/expanded/Resources"] = "dir",
        ["/tmp/expanded/zoomus.pkg"] = "dir",
    }
    for path, kind in pairs(component) do
        fake.entries["/tmp/expanded/zoomus.pkg/" .. path] = kind
    end
end

function TestUnpack.testReturnsTheAppInAComponentsPayload()
    expanded({ Payload = "dir", ["Payload/zoom.us.app"] = "dir" })
    lu.assertEquals(
        zoom.unpack("/tmp/Zoom.pkg", "/tmp/expanded", WORKPLACE),
        "/tmp/expanded/zoomus.pkg/Payload/zoom.us.app"
    )
    lu.assertEquals(#fake.commands, 1)
end

function TestUnpack.testRejectsAPackageWithoutTheApp()
    expanded({ Payload = "dir", ["Payload/other.app"] = "dir" })
    lu.assertErrorMsgContains(
        "has no zoom.us.app in a payload",
        zoom.unpack,
        "/tmp/Zoom.pkg",
        "/tmp/expanded",
        WORKPLACE
    )
end

function TestUnpack.testRejectsAPayloadLeftPacked()
    expanded({ Payload = "file" })
    lu.assertErrorMsgContains(
        "has no zoom.us.app in a payload",
        zoom.unpack,
        "/tmp/Zoom.pkg",
        "/tmp/expanded",
        WORKPLACE
    )
end

local TestVerifyApp = {}
TestVerifyApp.setUp = reset

local function trusted_app()
    fake.exec["codesign --verify"] = ""
    fake.exec["codesign --display"] = "Authority=Developer ID Application\nTeamIdentifier=" .. zoom.TEAM_ID .. "\n"
    fake.exec["spctl --assess --type execute"] = "/tmp/zoom.us.app: accepted\nsource=Notarized Developer ID\n"
    fake.exec["plutil -extract"] = "us.zoom.xos\n"
end

function TestVerifyApp.testAcceptsTrustedApp()
    trusted_app()
    zoom.verify_app("/tmp/zoom.us.app", WORKPLACE)
    lu.assertEquals(#fake.commands, 4)
end

function TestVerifyApp.testRejectsOtherTeam()
    trusted_app()
    fake.exec["codesign --display"] = "TeamIdentifier=ABCDE12345\n"
    lu.assertErrorMsgContains("Team ID ABCDE12345", zoom.verify_app, "/tmp/zoom.us.app", WORKPLACE)
end

function TestVerifyApp.testRejectsUnnotarizedApp()
    trusted_app()
    fake.exec["spctl --assess --type execute"] = "/tmp/zoom.us.app: rejected\n"
    lu.assertErrorMsgContains("not a notarized", zoom.verify_app, "/tmp/zoom.us.app", WORKPLACE)
end

function TestVerifyApp.testRejectsWrongBundleId()
    trusted_app()
    fake.exec["plutil -extract"] = "us.zoom.ZoomRooms\n"
    lu.assertErrorMsgContains("expected us.zoom.xos", zoom.verify_app, "/tmp/zoom.us.app", WORKPLACE)
end

local AGENTS = os.getenv("HOME") .. "/Library/LaunchAgents"

--- The user's LaunchAgents directory, holding the named property lists.
---@param names string[]
local function launch_agents(names)
    local listing = {}
    for _, name in ipairs(names) do
        table.insert(listing, AGENTS .. "/" .. name)
    end
    fake.entries[AGENTS] = "dir"
    fake.listings[AGENTS] = listing
end

local TestUpdaterRegistered = {}
TestUpdaterRegistered.setUp = reset

function TestUpdaterRegistered.testFindsThisUsersAgent()
    launch_agents({ "dev.mise.xdg-env.plist", "us.zoom.updater.gui.501.plist" })
    lu.assertEquals(zoom.updater_registered(WORKPLACE), true)
end

function TestUpdaterRegistered.testIgnoresTheUpdatersOtherAgents()
    launch_agents({
        "us.zoom.updater.gui.501.login.check.plist",
        "us.zoom.updater.gui.plist",
        "us.zoom.updater.plist",
    })
    lu.assertEquals(zoom.updater_registered(WORKPLACE), false)
end

function TestUpdaterRegistered.testNoLaunchAgentsDirectory()
    lu.assertEquals(zoom.updater_registered(WORKPLACE), false)
end

local TestRegisterUpdater = {}
TestRegisterUpdater.setUp = reset

function TestRegisterUpdater.testRunsTheAppsUpdaterAndWaitsForItsAgent()
    launch_agents({})
    fake.exec["--async_install"] = ""
    local sleeps = 0
    fake.exec["sleep"] = function()
        sleeps = sleeps + 1
        if sleeps == 2 then
            launch_agents({ "us.zoom.updater.gui.501.plist" })
        end
        return ""
    end

    zoom.register_updater("/tmp/zoom.us.app", WORKPLACE)
    lu.assertEquals(fake.commands[1], '"$UPDATER" --async_install')
    lu.assertEquals(fake.envs[1], {
        UPDATER = "/tmp/zoom.us.app/Contents/Library/LaunchAgents/ZoomUpdater.app/Contents/MacOS/ZoomUpdater",
    })
    lu.assertEquals(sleeps, 2)
end

function TestRegisterUpdater.testFailsWhenTheAgentNeverAppears()
    launch_agents({})
    fake.exec["--async_install"] = ""
    fake.exec["sleep"] = ""
    lu.assertErrorMsgContains(
        "did not register its LaunchAgent (us.zoom.updater.gui.<uid>)",
        zoom.register_updater,
        "/tmp/zoom.us.app",
        WORKPLACE
    )
end

local runner = lu.LuaUnit.new()
runner:runSuiteByInstances({
    { "TestPackage", TestPackage },
    { "TestTrim", TestTrim },
    { "TestInstallerUrl", TestInstallerUrl },
    { "TestVerifyInstaller", TestVerifyInstaller },
    { "TestUnpack", TestUnpack },
    { "TestVerifyApp", TestVerifyApp },
    { "TestUpdaterRegistered", TestUpdaterRegistered },
    { "TestRegisterUpdater", TestRegisterUpdater },
})
os.exit(runner.result.notSuccessCount == 0 and 0 or 1)
