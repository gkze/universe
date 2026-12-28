--- Unit tests for lib/appcast.lua and lib/sparkle.lua. appcast.lua runs on real
--- feeds through the vendored distilled.xml; for sparkle.lua, mise's `cmd`,
--- `file`, `http` and `json` modules and the RUNTIME global are replaced with
--- fakes, so nothing touches the network or the system. Run by hk's lua-test
--- step under LuaJIT (Lua 5.1, like mise).

local lu = require("luaunit")

-- Each test sets these to control what the fake modules return.
local fake = {
    ---@type table<string, string | fun(env: table<string, string>): string>
    -- exact command or pattern -> output, or a function(env) returning it
    exec = {},
    commands = {}, -- commands run, in order
    response = nil, -- http.get result
    downloads = {}, -- `{ url, dest }` recorded by `http.download_file`
    files = {}, -- path -> true for file.exists
    stats = {}, -- path -> { size = integer } for file.stat
    listing = {}, -- file.list result
}

package.preload["cmd"] = function()
    return {
        exec = function(command, opts)
            table.insert(fake.commands, command)
            local exact = fake.exec[command]
            if type(exact) == "function" then
                return exact(opts and opts.env or {})
            elseif exact ~= nil then
                return exact
            end
            for pattern, output in pairs(fake.exec) do
                if command:find(pattern, 1, true) then
                    if type(output) == "function" then
                        return output(opts and opts.env or {})
                    end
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
        download_file = function(opts, dest)
            table.insert(fake.downloads, { url = opts.url, dest = dest })
        end,
    }
end
package.preload["file"] = function()
    return {
        exists = function(path)
            return fake.files[path] ~= nil
        end,
        list = function(_dir)
            return fake.listing
        end,
        stat = function(path)
            return fake.stats[path]
        end,
    }
end
package.preload["json"] = function()
    return {
        decode = function(body)
            return fake.decoded[(body:gsub("%s+$", ""))]
        end,
        encode = function(value)
            fake.decoded["{}"] = value
            return "{}"
        end,
    }
end

-- mise sets RUNTIME before loading a plugin; reset() restores these values.
RUNTIME = { osType = "darwin", archType = "arm64" }

local appcast = require("appcast")
local sparkle = require("sparkle")

-- Where an installed Town would be: app_dir reads the real environment.
local TOWN_APP = sparkle.app_dir() .. "/Town.app"

--- A list's element, failing the test when it is missing.
---@generic T
---@param items T[]
---@param index integer
---@return T
local function at(items, index)
    local item = items[index]
    if item == nil then
        error(string.format("no element %d (the list has %d)", index, #items))
    end
    return item
end

--- A fake for `plutil -extract`: answers each `Info.plist` key from values,
--- and unset keys with nothing (as the real command does through `|| true`).
---@param values table<string, string|nil>
---@return fun(env: table<string, string>): string
local function plist(values)
    ---@param env table<string, string>
    ---@return string
    return function(env)
        return (values[env.KEY] or "") .. "\n"
    end
end

--- A new empty scratch directory.
---@return string
local function scratch()
    local dir = os.tmpname()
    os.remove(dir)
    assert(os.execute('mkdir "' .. dir .. '"') == 0, "cannot create " .. dir)
    return dir
end

local function reset()
    fake.exec = {}
    fake.commands = {}
    fake.response = { status_code = 200, body = "" }
    fake.downloads = {}
    fake.files = {}
    fake.stats = {}
    fake.listing = {}
    fake.decoded = {}
    RUNTIME.osType = "darwin"
    RUNTIME.archType = "arm64"
end

-- Town's appcast as published (Sparkle 2, one item).
local TOWN = [[<?xml version="1.0" standalone="yes"?>
<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0">
    <channel>
        <title>Town</title>
        <item>
            <title>1.62</title>
            <pubDate>Tue, 10 Nov 2026 22:36:36 +0000</pubDate>
            <sparkle:version>144</sparkle:version>
            <sparkle:shortVersionString>1.62</sparkle:shortVersionString>
            <sparkle:minimumSystemVersion>15.0</sparkle:minimumSystemVersion>
            <sparkle:hardwareRequirements>arm64</sparkle:hardwareRequirements>
            <enclosure url="https://example.com/Town-1.62-144.dmg" length="16850097"
                type="application/x-apple-diskimage" sparkle:edSignature="c2ln"/>
        </item>
    </channel>
</rss>]]

-- Feed covering all parser edge cases: signing comment, CDATA notes, builds
-- sharing a short version, beta channel, and a Sparkle 1 item (enclosure
-- versions). Also includes deltas, an enclosure-less item, a Windows build,
-- and a build for newer macOS.
local MIXED = [==[<?xml version="1.0"?>
<!-- sparkle-sign-warning: signed by Sparkle -->
<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0">
    <channel>
        <item>
            <pubDate>Tue, 24 Nov 2026 20:15:35 +0000</pubDate>
            <sparkle:version>2124</sparkle:version>
            <sparkle:shortVersionString>0.1.0</sparkle:shortVersionString>
            <description sparkle:format="markdown"><![CDATA[Notes with <b>markup</b> & </item> in them]]></description>
            <sparkle:deltas>
                <enclosure url="https://example.com/delta.delta" sparkle:deltaFrom="2123"/>
            </sparkle:deltas>
            <enclosure url="https://example.com/App-0.1.0-2124.dmg?sig=a&amp;b=c" length="10"/>
        </item>
        <item>
            <pubDate>Mon, 23 Nov 2026 10:00:00 -0800</pubDate>
            <sparkle:version>2123</sparkle:version>
            <sparkle:shortVersionString>0.1.0</sparkle:shortVersionString>
            <enclosure url="https://example.com/App-0.1.0-2123.dmg"/>
        </item>
        <item>
            <sparkle:channel>beta</sparkle:channel>
            <sparkle:version>2125</sparkle:version>
            <sparkle:shortVersionString>0.2.0</sparkle:shortVersionString>
            <enclosure url="https://example.com/App-0.2.0-2125.dmg"/>
        </item>
        <item>
            <pubDate>Sun, 1 Nov 2026 09:05 PST</pubDate>
            <enclosure url="https://example.com/App-0.0.9.zip" sparkle:version="2000" sparkle:shortVersionString="0.0.9"/>
        </item>
        <item>
            <sparkle:informationalUpdate/>
            <sparkle:version>3000</sparkle:version>
        </item>
        <item>
            <sparkle:version>2126</sparkle:version>
            <enclosure sparkle:os="windows" url="https://example.com/App.msi"/>
        </item>
        <item>
            <sparkle:version>2200</sparkle:version>
            <sparkle:minimumSystemVersion>99.0</sparkle:minimumSystemVersion>
            <enclosure url="https://example.com/App-future.dmg"/>
        </item>
    </channel>
</rss>]==]

local MAC = { arch = "arm64", macos = "15.4" }

local TestParse = {}

function TestParse.testTownFeed()
    local releases = appcast.parse(TOWN)
    lu.assertEquals(#releases, 1)
    lu.assertEquals(at(releases, 1), {
        version = "1.62-144",
        build = "144",
        short = "1.62",
        url = "https://example.com/Town-1.62-144.dmg",
        length = 16850097,
        ed_signature = "c2ln",
        created_at = "2026-11-10T22:36:36+00:00",
        minimum_system = "15.0",
        maximum_system = nil,
        hardware = { "arm64" },
        channel = nil,
    })
end

function TestParse.testMixedFeed()
    local releases = appcast.parse(MIXED)
    local versions = {}
    for _, r in ipairs(releases) do
        table.insert(versions, r.version)
    end
    -- The informational item and the Windows-only item have no macOS enclosure.
    lu.assertEquals(versions, { "0.1.0-2124", "0.1.0-2123", "0.2.0-2125", "0.0.9-2000", "2200" })
    lu.assertEquals(at(releases, 1).url, "https://example.com/App-0.1.0-2124.dmg?sig=a&b=c")
    lu.assertEquals(at(releases, 2).created_at, "2026-11-23T10:00:00-08:00")
    lu.assertEquals(at(releases, 3).channel, "beta")
    -- PST is ambiguous: undated
    lu.assertEquals(at(releases, 4).created_at, nil)
end

function TestParse.testRejectsNonXml()
    lu.assertErrorMsgContains("not valid XML", appcast.parse, "<html><body>Not Found</html>")
end

function TestParse.testRejectsNonRss()
    lu.assertErrorMsgContains("no <rss><channel>", appcast.parse, "<feed><entry/></feed>")
end

function TestParse.testEmptyChannel()
    lu.assertEquals(appcast.parse("<rss><channel><title>Empty</title></channel></rss>"), {})
end

function TestParse.testRejectsEnclosureWithoutVersion()
    lu.assertErrorMsgContains(
        "without a URL or sparkle:version",
        appcast.parse,
        '<rss><channel><item><enclosure url="https://example.com/a.dmg"/></item></channel></rss>'
    )
end

function TestParse.testRejectsNonHttpsEnclosureUrl()
    lu.assertErrorMsgContains(
        "must use HTTPS",
        appcast.parse,
        '<rss><channel><item><enclosure url="http://example.com/a.dmg" sparkle:version="1"/></item></channel></rss>'
    )
end

function TestParse.testIgnoresMalformedEnclosure()
    lu.assertEquals(appcast.parse("<rss><channel><item><enclosure>123</enclosure></item></channel></rss>"), {})
end

local TestDates = {}

function TestDates.testFormats()
    lu.assertEquals(appcast.rfc3339("Tue, 10 Nov 2026 22:36:36 +0000"), "2026-11-10T22:36:36+00:00")
    lu.assertEquals(appcast.rfc3339("Tue, 10 Nov 2026 22:36:36 GMT"), "2026-11-10T22:36:36Z")
    lu.assertEquals(appcast.rfc3339("10 Nov 2026 22:36:36 +0530"), "2026-11-10T22:36:36+05:30")
    lu.assertEquals(appcast.rfc3339("Tue, 3 Nov 2026 07:05 +0000"), "2026-11-03T07:05:00+00:00")
end

function TestDates.testUnparsable()
    lu.assertEquals(appcast.rfc3339(nil), nil)
    lu.assertEquals(appcast.rfc3339("2026-11-10"), nil)
    lu.assertEquals(appcast.rfc3339("Tue, 10 Foo 2026 22:36:36 +0000"), nil)
    lu.assertEquals(appcast.rfc3339("Tue, 10 Nov 2026 22:36:36 EST"), nil)
    lu.assertEquals(appcast.rfc3339("Tue, 10 Nov 2026 22:36:5 +0000"), nil)
    lu.assertEquals(appcast.rfc3339("Tue, 10 Nov 2026 22:36123 +0000"), nil)
end

local TestVersions = {}

function TestVersions.testCompare()
    lu.assertEquals(appcast.compare("2123", "2124"), -1)
    lu.assertEquals(appcast.compare("10", "9"), 1)
    lu.assertEquals(appcast.compare("15", "15.0"), 0)
    lu.assertEquals(appcast.compare("1.2.10", "1.2.9"), 1)
    lu.assertEquals(appcast.compare("1.0b2", "1.0b1"), 1)
end

function TestVersions.testName()
    lu.assertEquals(appcast.version("1.62", "144"), "1.62-144")
    lu.assertEquals(appcast.version(nil, "144"), "144")
    lu.assertEquals(appcast.version("144", "144"), "144")
end

local TestSelect = {}

---@param releases SparkleRelease[]
---@return string[]
local function versions_of(releases)
    local out = {}
    for _, r in ipairs(releases) do
        table.insert(out, r.version)
    end
    return out
end

function TestSelect.testDefaultChannelOldestFirst()
    lu.assertEquals(
        versions_of(appcast.select(appcast.parse(MIXED), MAC)),
        { "0.0.9-2000", "0.1.0-2123", "0.1.0-2124" }
    )
end

function TestSelect.testReusedBuildOrdersShortVersionsNumerically()
    local releases = {}
    for _, short in ipairs({ "1.10", "144", "1.9" }) do
        local release = at(appcast.parse(TOWN), 1)
        release.short = short
        release.version = appcast.version(short, release.build)
        table.insert(releases, release)
    end
    lu.assertEquals(versions_of(appcast.select(releases, MAC)), { "144", "1.9-144", "1.10-144" })
    lu.assertEquals(appcast.compare_release("144", nil, "144", "144"), 0)
    lu.assertEquals(appcast.compare_release("145", nil, "144", "1.10"), 1)
end

function TestSelect.testExtraChannel()
    local platform = { arch = "arm64", macos = "15.4", channel = "beta" }
    lu.assertEquals(
        versions_of(appcast.select(appcast.parse(MIXED), platform)),
        { "0.0.9-2000", "0.1.0-2123", "0.1.0-2124", "0.2.0-2125" }
    )
end

function TestSelect.testHardwareAndSystem()
    local town = appcast.parse(TOWN)
    lu.assertEquals(#appcast.select(town, { arch = "amd64", macos = "15.4" }), 0)
    lu.assertEquals(#appcast.select(town, { arch = "arm64", macos = "14.7" }), 0)
    lu.assertEquals(#appcast.select(town, { arch = "arm64", macos = "15" }), 1)
end

function TestSelect.testMaximumSystem()
    local r = at(appcast.parse(TOWN), 1)
    r.maximum_system = "15.9"
    lu.assertEquals(appcast.installable(r, MAC), true)
    lu.assertEquals(appcast.installable(r, { arch = "arm64", macos = "16.0" }), false)
end

local TestOptions = {}
TestOptions.setUp = reset

function TestOptions.testDecodes()
    local opts = sparkle.options({
        appcast = "https://example.com/appcast.xml",
        team_id = "2RCWSL8M2A",
        app = "Town.app",
        self_update = "true",
    })
    lu.assertEquals(opts.appcast, "https://example.com/appcast.xml")
    lu.assertEquals(opts.team_id, "2RCWSL8M2A")
    lu.assertEquals(opts.app, "Town.app")
    lu.assertEquals(opts.self_update, true)
    lu.assertEquals(sparkle.options({ appcast = "https://example.com/a.xml" }).self_update, false)
end

function TestOptions.testRequiresHttpsAppcast()
    lu.assertErrorMsgContains("appcast option", sparkle.options, {})
    lu.assertErrorMsgContains("appcast option", sparkle.options, { appcast = "http://example.com/a.xml" })
end

-- The SHA-256 of a self-signed signing certificate, as tools pin it.
local CERT = string.rep("ab", 32)

function TestOptions.testDecodesACertificate()
    local opts = sparkle.options({
        appcast = "https://example.com/appcast.xml",
        certificate = CERT:upper(),
        bundle_id = "io.example.App",
        ed_key = "a2V5",
    })
    lu.assertEquals(opts.certificate, CERT)
    lu.assertEquals(opts.team_id, nil)
end

function TestOptions.testCertificateNeedsItsPins()
    local feed = "https://example.com/a.xml"
    lu.assertErrorMsgContains("SHA-256", sparkle.options, { appcast = feed, certificate = "abc" })
    lu.assertErrorMsgContains("not both", sparkle.options, {
        appcast = feed,
        certificate = CERT,
        team_id = "2RCWSL8M2A",
        bundle_id = "io.example.App",
        ed_key = "a2V5",
    })
    lu.assertErrorMsgContains("bundle_id and ed_key", sparkle.options, { appcast = feed, certificate = CERT })
    lu.assertErrorMsgContains(
        "bundle_id and ed_key",
        sparkle.options,
        { appcast = feed, certificate = CERT, bundle_id = "io.example.App" }
    )
end

function TestOptions.testRejectsMalformedValues()
    local feed = "https://example.com/a.xml"
    lu.assertErrorMsgContains("Team ID", sparkle.options, { appcast = feed, team_id = "nope" })
    lu.assertErrorMsgContains("self_update", sparkle.options, { appcast = feed, self_update = "yes" })
    lu.assertErrorMsgContains("allow_downgrade", sparkle.options, { appcast = feed, allow_downgrade = "1" })
end

local TestReleases = {}
TestReleases.setUp = reset

local TOWN_OPTS = {
    appcast = "https://example.com/appcast.xml",
    team_id = "2RCWSL8M2A",
    self_update = false,
    allow_downgrade = false,
}

function TestReleases.testFindsVersion()
    fake.response = { status_code = 200, body = TOWN }
    fake.exec["sw_vers"] = "15.4\n"
    lu.assertEquals(sparkle.release(TOWN_OPTS, "1.62-144").build, "144")
end

function TestReleases.testMissingVersionNamesWhatExists()
    fake.response = { status_code = 200, body = TOWN }
    fake.exec["sw_vers"] = "15.4\n"
    lu.assertErrorMsgContains(
        "no longer lists version 1.61-140 (it has: 1.62-144)",
        sparkle.release,
        TOWN_OPTS,
        "1.61-140"
    )
end

function TestReleases.testHttpError()
    fake.response = { status_code = 403, body = "" }
    lu.assertErrorMsgContains("HTTP 403", sparkle.releases, TOWN_OPTS)
end

function TestReleases.testRejectsOtherPlatforms()
    fake.response = { status_code = 200, body = TOWN }
    RUNTIME.osType = "linux"
    lu.assertErrorMsgContains("installs macOS apps", sparkle.releases, TOWN_OPTS)
end

local TestVerifyApp = {}
TestVerifyApp.setUp = reset

local RELEASE = at(appcast.parse(TOWN), 1)

local function trusted_app()
    fake.exec["codesign --verify"] = ""
    fake.exec["codesign --display"] =
        "Authority=Developer ID Application: Town.com, Inc. (2RCWSL8M2A)\nTeamIdentifier=2RCWSL8M2A\n"
    fake.exec["spctl --assess"] = "/tmp/Town.app: accepted\nsource=Notarized Developer ID\n"
    fake.exec["plutil -extract"] = plist({
        CFBundleIdentifier = "com.town.TownAssistantMac",
        CFBundleVersion = "144",
        CFBundleShortVersionString = "1.62",
        SUPublicEDKey = "a2V5",
    })
end

function TestVerifyApp.testAcceptsTrustedApp()
    trusted_app()
    lu.assertEquals(sparkle.verify_app("/tmp/Town.app", TOWN_OPTS, RELEASE), {
        path = "/tmp/Town.app",
        bundle_id = "com.town.TownAssistantMac",
        build = "144",
        short = "1.62",
        team_id = "2RCWSL8M2A",
        ed_key = "a2V5",
    })
end

-- What `codesign --display` and the certificate digest print for an app signed
-- with its author's own certificate. One fake answers both commands: the
-- certificate command also contains "codesign --display", and each parser
-- reads only its own line.
local SELF_SIGNED = CERT .. " *cert0\nAuthority=Town Release\nTeamIdentifier=not set\n"

local CERT_OPTS = {
    appcast = TOWN_OPTS.appcast,
    certificate = CERT,
    bundle_id = "com.town.TownAssistantMac",
    ed_key = "a2V5",
    self_update = false,
    allow_downgrade = false,
}

function TestVerifyApp.testAcceptsAPinnedCertificate()
    trusted_app()
    fake.exec["codesign --display"] = SELF_SIGNED
    fake.exec["spctl --assess"] = nil
    local app = sparkle.verify_app("/tmp/Town.app", CERT_OPTS, RELEASE)
    lu.assertEquals(app.certificate, CERT)
    lu.assertEquals(app.team_id, nil)
    lu.assertStrContains(sparkle.describe(app), "not notarized, pinned certificate " .. CERT)
end

function TestVerifyApp.testRejectsAnotherCertificate()
    trusted_app()
    fake.exec["codesign --display"] = string.rep("cd", 32) .. " *cert0\nTeamIdentifier=not set\n"
    lu.assertErrorMsgContains("expected " .. CERT, sparkle.verify_app, "/tmp/Town.app", CERT_OPTS, RELEASE)
end

function TestVerifyApp.testCertificateIsNotForDeveloperIdApps()
    trusted_app()
    lu.assertErrorMsgContains(
        'use team_id = "2RCWSL8M2A" instead',
        sparkle.verify_app,
        "/tmp/Town.app",
        CERT_OPTS,
        RELEASE
    )
end

function TestVerifyApp.testNoTeamIdSuggestsTheCertificate()
    trusted_app()
    fake.exec["codesign --display"] = SELF_SIGNED
    lu.assertErrorMsgContains(
        'use certificate = "' .. CERT .. '"',
        sparkle.verify_app,
        "/tmp/Town.app",
        TOWN_OPTS,
        RELEASE
    )
end

function TestVerifyApp.testMissingTeamIdNamesTheSigner()
    trusted_app()
    local opts = { appcast = TOWN_OPTS.appcast, self_update = false, allow_downgrade = false }
    lu.assertErrorMsgContains(
        'Town.com, Inc. (2RCWSL8M2A); add team_id = "2RCWSL8M2A"',
        sparkle.verify_app,
        "/tmp/Town.app",
        opts,
        RELEASE
    )
end

function TestVerifyApp.testRejectsOtherTeam()
    trusted_app()
    fake.exec["codesign --display"] = "TeamIdentifier=ABCDE12345\n"
    lu.assertErrorMsgContains(
        "Team ID ABCDE12345, expected 2RCWSL8M2A",
        sparkle.verify_app,
        "/tmp/Town.app",
        TOWN_OPTS,
        RELEASE
    )
end

function TestVerifyApp.testRejectsUnnotarizedApp()
    trusted_app()
    fake.exec["spctl --assess"] = "/tmp/Town.app: rejected\nsource=Unnotarized Developer ID\n"
    lu.assertErrorMsgContains("not a notarized", sparkle.verify_app, "/tmp/Town.app", TOWN_OPTS, RELEASE)
end

function TestVerifyApp.testRejectsOtherBundleId()
    trusted_app()
    local opts = {
        appcast = TOWN_OPTS.appcast,
        team_id = "2RCWSL8M2A",
        bundle_id = "com.other",
        self_update = false,
        allow_downgrade = false,
    }
    lu.assertErrorMsgContains("expected com.other", sparkle.verify_app, "/tmp/Town.app", opts, RELEASE)
end

function TestVerifyApp.testAcceptsMatchingBuildOnlyRelease()
    trusted_app()
    local release = at(appcast.parse(TOWN), 1)
    release.short = nil
    release.version = release.build
    for _, short in ipairs({ "", release.build }) do
        fake.exec["plutil -extract"] = plist({
            CFBundleIdentifier = "com.town.TownAssistantMac",
            CFBundleVersion = release.build,
            CFBundleShortVersionString = short,
            SUPublicEDKey = "a2V5",
        })
        lu.assertEquals(sparkle.verify_app("/tmp/Town.app", TOWN_OPTS, release).build, release.build)
    end
end

function TestVerifyApp.testRejectsBuildMismatch()
    trusted_app()
    local r = at(appcast.parse(TOWN), 1)
    r.build = "145"
    lu.assertErrorMsgContains("lists it as 145", sparkle.verify_app, "/tmp/Town.app", TOWN_OPTS, r)
end

local TestSignature = {}
TestSignature.setUp = reset

-- A public Ed25519 key and signature from Town's feed; openssl itself is faked.
local KEY = "IqoE7AHwtsTZAX7rJI5NuoCXcrUkHnXPueZhUd+1vOI=" -- gitleaks:allow
-- gitleaks:allow (a signature)
local SIG = "7TlxkvRAyjb6C3mgUlxnK7MzRq+xA/AqPV+IAJMgXJ0uP6q69aCtz2c6NvAyIzUpMq0eHXKrSihQzi/JTS0VCw=="

function TestSignature.testVerifies()
    local work = scratch()
    fake.exec["openssl version"] = "OpenSSL 3.6.5 29 Sep 2026\n"
    fake.exec["openssl pkeyutl"] = "Signature Verified Successfully\n"
    sparkle.verify_signature("/tmp/Town.dmg", KEY, SIG, work)
    local handle = assert(io.open(work .. "/ed25519.der", "rb"), "no key file written")
    local der = handle:read("*a")
    handle:close()
    -- 12-byte SubjectPublicKeyInfo prefix + 32-byte key
    lu.assertEquals(#der, 44)
    os.execute('rm -rf "' .. work .. '"')
end

function TestSignature.testRejectsMismatch()
    local work = scratch()
    fake.exec["openssl version"] = "OpenSSL 3.6.5 29 Sep 2026\n"
    fake.exec["openssl pkeyutl"] = "Signature Verification Failure\n"
    lu.assertErrorMsgContains("does not match", sparkle.verify_signature, "/tmp/Town.dmg", KEY, SIG, work)
    os.execute('rm -rf "' .. work .. '"')
end

function TestSignature.testNeedsOpenSsl3()
    fake.exec["openssl version"] = "LibreSSL 3.3.6\n"
    lu.assertErrorMsgContains("needs OpenSSL 3", sparkle.verify_signature, "/tmp/Town.dmg", KEY, SIG, "/tmp")
end

function TestSignature.testRejectsMalformedKeyAndSignature()
    lu.assertErrorMsgContains("not a base64 Ed25519 key", sparkle.verify_signature, "/tmp/a", "a2V5", SIG, "/tmp")
    lu.assertErrorMsgContains("not a base64 Ed25519 signature", sparkle.verify_signature, "/tmp/a", KEY, "!!", "/tmp")
end

local TestArchive = {}
TestArchive.setUp = reset

function TestArchive.testName()
    lu.assertEquals(sparkle.archive_name("https://example.com/r/Town-1.62-144.dmg"), "Town-1.62-144.dmg")
    lu.assertEquals(sparkle.archive_name("https://example.com/App.zip?sig=abc#x"), "App.zip")
end

function TestArchive.testRejectsInstallerPackages()
    lu.assertErrorMsgContains("not App.pkg", sparkle.archive_name, "https://example.com/App.pkg")
end

function TestArchive.testRejectsTraversalAndUnsupportedArchives()
    lu.assertErrorMsgContains("not ..", sparkle.archive_name, "https://example.com/..")
    lu.assertErrorMsgContains("not .", sparkle.archive_name, "https://example.com/.")
    lu.assertErrorMsgContains("not App.7z", sparkle.archive_name, "https://example.com/App.7z")
end

function TestArchive.testUnpacksByType()
    fake.exec["mkdir -p"] = ""
    fake.exec["diskutil image attach"] = "/dev/disk6 GUID_partition_scheme\n/dev/disk6s1 Apple_HFS /tmp/mnt\n"
    lu.assertEquals(sparkle.unpack("/tmp/Town.dmg", "/tmp/mnt"), "/dev/disk6")
    fake.exec["diskutil image attach"] = "unexpected output without device\n"
    lu.assertErrorMsgContains("did not report a device", sparkle.unpack, "/tmp/Town.dmg", "/tmp/mnt")
    fake.exec["ditto -x -k"] = ""
    lu.assertEquals(sparkle.unpack("/tmp/App.zip", "/tmp/x"), nil)
    fake.exec["tar -xf"] = ""
    lu.assertEquals(sparkle.unpack("/tmp/App.tar.xz", "/tmp/x"), nil)
    lu.assertErrorMsgContains("unsupported archive", sparkle.unpack, "/tmp/App.7z", "/tmp/x")
end

function TestArchive.testFindsTheOnlyApp()
    fake.listing = { "/tmp/mnt/.background", "/tmp/mnt/Applications", "/tmp/mnt/Town.app" }
    lu.assertEquals(sparkle.find_app("/tmp/mnt", nil), "/tmp/mnt/Town.app")
    fake.listing = { "/tmp/mnt/A.app", "/tmp/mnt/B.app" }
    lu.assertErrorMsgContains("found 2", sparkle.find_app, "/tmp/mnt", nil)
    fake.files["/tmp/mnt/B.app"] = true
    lu.assertEquals(sparkle.find_app("/tmp/mnt", "B.app"), "/tmp/mnt/B.app")
    lu.assertErrorMsgContains("has no C.app", sparkle.find_app, "/tmp/mnt", "C.app")
end

local TestTrust = {}
TestTrust.setUp = reset

local NEW_APP = {
    path = "/tmp/mnt/Town.app",
    bundle_id = "com.town.TownAssistantMac",
    build = "145",
    team_id = "2RCWSL8M2A",
    ed_key = "bmV3",
}

---@param key string
local function installed_town(key)
    fake.files[TOWN_APP] = true
    fake.exec["codesign --verify"] = ""
    fake.exec["codesign --display"] = "TeamIdentifier=2RCWSL8M2A\n"
    fake.exec["plutil -extract"] = plist({ CFBundleIdentifier = "com.town.TownAssistantMac", SUPublicEDKey = key })
end

function TestTrust.testFirstInstallUsesTheAppsKey()
    lu.assertEquals(sparkle.trusted_key(NEW_APP, TOWN_OPTS), "bmV3")
end

function TestTrust.testUpdateUsesTheInstalledKey()
    installed_town("bmV3")
    lu.assertEquals(sparkle.trusted_key(NEW_APP, TOWN_OPTS), "bmV3")
end

function TestTrust.testRefusesAChangedKey()
    installed_town("b2xk")
    lu.assertErrorMsgContains("different Sparkle public key", sparkle.trusted_key, NEW_APP, TOWN_OPTS)
end

function TestTrust.testRefusesAStrippedKey()
    installed_town("b2xk")
    local stripped = {
        path = NEW_APP.path,
        bundle_id = NEW_APP.bundle_id,
        build = NEW_APP.build,
        team_id = NEW_APP.team_id,
        ed_key = nil,
    }
    lu.assertErrorMsgContains("different Sparkle public key", sparkle.trusted_key, stripped, TOWN_OPTS)
end

function TestTrust.testOptionOverrides()
    local opts = {
        appcast = TOWN_OPTS.appcast,
        team_id = "2RCWSL8M2A",
        ed_key = "b3B0",
        self_update = false,
        allow_downgrade = false,
    }
    lu.assertErrorMsgContains("different Sparkle public key", sparkle.trusted_key, NEW_APP, opts)
end

function TestTrust.testPinnedCertificateMatchesTheInstalledApp()
    local pinned = {
        path = NEW_APP.path,
        bundle_id = NEW_APP.bundle_id,
        build = NEW_APP.build,
        certificate = CERT,
        ed_key = "a2V5",
    }
    installed_town("a2V5")
    fake.exec["codesign --display"] = SELF_SIGNED
    lu.assertEquals(sparkle.same_signer(TOWN_APP, pinned), true)
    lu.assertEquals(sparkle.trusted_key(pinned, CERT_OPTS), "a2V5")
    -- A Developer ID app at the same path is another signer.
    fake.exec["codesign --display"] = "TeamIdentifier=2RCWSL8M2A\n"
    lu.assertEquals(sparkle.same_signer(TOWN_APP, pinned), false)
end

function TestTrust.testPreUnpackKeyUsesOptionOrVerifiedInstall()
    local pinned_opts = {
        appcast = TOWN_OPTS.appcast,
        team_id = "2RCWSL8M2A",
        ed_key = "b3B0",
        self_update = false,
        allow_downgrade = false,
    }
    lu.assertEquals(sparkle.pre_unpack_key(pinned_opts), "b3B0")

    local app_opts = {
        appcast = TOWN_OPTS.appcast,
        team_id = "2RCWSL8M2A",
        bundle_id = "com.town.TownAssistantMac",
        app = "Town.app",
        self_update = false,
        allow_downgrade = false,
    }
    lu.assertEquals(sparkle.pre_unpack_key(app_opts), nil)
    installed_town("bmV3")
    lu.assertEquals(sparkle.pre_unpack_key(app_opts), "bmV3")
end

function TestTrust.testIgnoresTamperedInstalledKey()
    local app_opts = {
        appcast = TOWN_OPTS.appcast,
        team_id = "2RCWSL8M2A",
        bundle_id = "com.town.TownAssistantMac",
        app = "Town.app",
        self_update = false,
        allow_downgrade = false,
    }
    installed_town("ZXZpbA==")
    fake.exec["codesign --verify"] = function()
        error("a sealed resource is missing or invalid")
    end
    lu.assertEquals(sparkle.pre_unpack_key(app_opts), nil)
    -- Falls back to the freshly verified new app's own key instead of the
    -- tampered installed app's Info.plist.
    lu.assertEquals(sparkle.trusted_key(NEW_APP, TOWN_OPTS), "bmV3")
end

---@param path string
local function record(path)
    lu.assertEquals(path, TOWN_APP)
end

local TestPlace = {}
TestPlace.setUp = reset

local LOCK = 'mkdir -p "$DIR" && mkdir -m 700 "$WORK"'
local STAGING = 'ditto "$APP" "$STAGING"'
local VERIFY = 'codesign --verify --deep --strict "$STAGING"'
local WORK = sparkle.app_dir() .. "/.Town.app.install"
local INCOMING = WORK .. "/incoming.app"
local PREVIOUS = WORK .. "/previous.app"
local SET_ASIDE = TOWN_APP .. " -> " .. PREVIOUS
local SWAP = INCOMING .. " -> " .. TOWN_APP
local RESTORE = PREVIOUS .. " -> " .. TOWN_APP
local CLEAN_UP = 'rm -rf "$WORK/incoming.app" && rmdir "$WORK"'
local DROP_PREVIOUS = 'rm -rf "$PREVIOUS"'

---@param source string
---@param destination string
sparkle.move = function(source, destination)
    require("cmd").exec(source .. " -> " .. destination, {})
    fake.files[source] = nil
    fake.files[destination] = true
end

--- Fakes for placing NEW_APP (build 145); installed is the build of a Town
--- already in the app directory, or nil for none.
---@param installed string|nil
local function placing(installed)
    fake.exec["defaults write"] = ""
    fake.exec[LOCK] = ""
    fake.exec[CLEAN_UP] = ""
    fake.exec[STAGING] = ""
    fake.exec[VERIFY] = ""
    fake.exec[SWAP] = ""
    if installed ~= nil then
        fake.files[TOWN_APP] = true
        fake.exec["codesign --display"] = "TeamIdentifier=2RCWSL8M2A\n"
        fake.exec["plutil -extract"] =
            plist({ CFBundleIdentifier = "com.town.TownAssistantMac", CFBundleVersion = installed })
        fake.exec["ps -axo args="] = ""
        fake.exec[SET_ASIDE] = ""
        fake.exec[DROP_PREVIOUS] = ""
    end
end

--- Where a command ran in fake.commands, or nil.
---@param command string
---@return integer|nil
local function position(command)
    for i, run in ipairs(fake.commands) do
        if run == command then
            return i
        end
    end
    return nil
end

function TestPlace.testBusyInstallDoesNotTouchAnotherWritersFiles()
    placing("144")
    fake.exec[LOCK] = function()
        error("busy")
    end
    lu.assertErrorMsgContains("busy", sparkle.place, NEW_APP, TOWN_OPTS, record)
    lu.assertEquals(fake.commands, { LOCK })
end

function TestPlace.testFreshInstall()
    placing(nil)
    lu.assertEquals({ sparkle.place(NEW_APP, TOWN_OPTS, record) }, { TOWN_APP, false })
    lu.assertEquals(position(SET_ASIDE), nil)
    lu.assertEquals(position(SWAP) ~= nil, true)
end

function TestPlace.testReplacesTheSameApp()
    placing("144")
    lu.assertEquals({ sparkle.place(NEW_APP, TOWN_OPTS, record) }, { TOWN_APP, false })
    local set_aside, swap, drop = position(SET_ASIDE), position(SWAP), position(DROP_PREVIOUS)
    lu.assertEquals(set_aside ~= nil and swap ~= nil and set_aside < swap, true)
    lu.assertEquals(drop ~= nil and swap < drop, true)
end

-- Suspend the real placement code at each publication boundary. Abandoning
-- the coroutine leaves no opportunity for error handlers to roll back.
function TestPlace.testInterruptedPublication()
    for _, cut in ipairs({ SET_ASIDE, SWAP, "receipt", DROP_PREVIOUS }) do
        reset()
        placing("144")
        local committed = false
        if cut ~= "receipt" then
            ---@async
            ---@return string
            local function interrupt()
                coroutine.yield()
                return ""
            end
            fake.exec[cut] = interrupt
        end
        ---@async
        ---@param path string
        local function receipt(path)
            record(path)
            if cut == "receipt" then
                coroutine.yield()
            end
            committed = true
        end
        local installer = coroutine.create(function()
            sparkle.place(NEW_APP, TOWN_OPTS, receipt)
        end)
        local ok, reason = coroutine.resume(installer)
        lu.assertEquals(ok, true, tostring(reason))
        lu.assertEquals(coroutine.status(installer), "suspended")
        lu.assertEquals(committed, cut == DROP_PREVIOUS)
        lu.assertEquals(fake.files[TOWN_APP] == true, cut ~= SWAP)
        lu.assertEquals(fake.files[PREVIOUS] == true, cut ~= SET_ASIDE)
        lu.assertEquals(position(CLEAN_UP), nil)
        fake.exec[LOCK] = function()
            error("transaction pending")
        end
        local count = #fake.commands
        lu.assertErrorMsgContains("transaction pending", sparkle.place, NEW_APP, TOWN_OPTS, record)
        lu.assertEquals(#fake.commands, count + 1)
    end
end

function TestPlace.testReportsARunningApp()
    placing("144")
    fake.exec["ps -axo args="] = TOWN_APP .. "/Contents/MacOS/Town\n"
    lu.assertEquals({ sparkle.place(NEW_APP, TOWN_OPTS, record) }, { TOWN_APP, true })
end

function TestPlace.testRunningMatchesParenthesesLiterally()
    local app = "/Users/example/Applications/OpenCode (Rune).app"
    fake.exec["ps -axo args="] = "/usr/bin/sleep 1\n" .. app .. "/Contents/MacOS/OpenCode --flag\n"
    lu.assertEquals(sparkle.running(app), true)
    lu.assertEquals(sparkle.running("/Users/example/Applications/T3 Code (Nightly).app"), false)
end

function TestPlace.testRejectsTamperedNewerApp()
    placing("150")
    fake.exec["codesign --verify"] = function()
        error("bad signature")
    end
    lu.assertErrorMsgContains("bad signature", sparkle.place, NEW_APP, TOWN_OPTS, record)
    lu.assertEquals(position(STAGING), nil)
end

function TestPlace.testAllowsADowngradeWhenAsked()
    placing("150")
    local opts = setmetatable({ allow_downgrade = true }, { __index = TOWN_OPTS })
    lu.assertEquals({ sparkle.place(NEW_APP, opts, record) }, { TOWN_APP, false })
end

function TestPlace.testRefusesAnotherApp()
    placing("144")
    fake.exec["plutil -extract"] = plist({ CFBundleIdentifier = "com.other.App", CFBundleVersion = "1" })
    lu.assertErrorMsgContains("is another app (com.other.App", sparkle.place, NEW_APP, TOWN_OPTS, record)
end

function TestPlace.testCleansUpStagingWhenCodesignFails()
    placing(nil)
    fake.exec[VERIFY] = function(_env)
        error("codesign failed")
    end
    fake.exec[CLEAN_UP] = ""
    lu.assertErrorMsgContains("codesign failed", sparkle.place, NEW_APP, TOWN_OPTS, record)
    lu.assertEquals(position(CLEAN_UP) ~= nil, true)
    lu.assertEquals(position(SWAP), nil)
end

function TestPlace.testRestoresThePreviousAppWhenTheSwapFails()
    placing("144")
    fake.exec[SWAP] = function(_env)
        error("mv: rename failed")
    end
    fake.exec[RESTORE] = ""
    fake.exec[CLEAN_UP] = ""
    lu.assertErrorMsgContains("rename failed", sparkle.place, NEW_APP, TOWN_OPTS, record)
    local swap, restore = position(SWAP), position(RESTORE)
    lu.assertEquals(swap ~= nil and restore ~= nil and swap < restore, true)
    lu.assertEquals(position(CLEAN_UP) ~= nil, true)
    lu.assertEquals(position(DROP_PREVIOUS), nil)
end

function TestPlace.testElevatesRollbackFailureAndKeepsPreviousApp()
    placing("144")
    fake.exec[SWAP] = function(_env)
        error("mv: swap failed")
    end
    fake.exec[RESTORE] = function(_env)
        error("mv: restore failed")
    end
    fake.exec[CLEAN_UP] = ""
    lu.assertErrorMsgContains("previous app kept at", sparkle.place, NEW_APP, TOWN_OPTS, record)
    lu.assertEquals(position(DROP_PREVIOUS), nil)
end

function TestPlace.testFreshInstallCleansUpWhenTheSwapFails()
    placing(nil)
    fake.exec[SWAP] = function(_env)
        error("mv: rename failed")
    end
    fake.exec[CLEAN_UP] = ""
    lu.assertErrorMsgContains("rename failed", sparkle.place, NEW_APP, TOWN_OPTS, record)
    lu.assertEquals(position(RESTORE), nil)
end

---@param message string
---@return fun(): string
local function fail(message)
    return function()
        error(message)
    end
end

local CODE_ID = string.rep("a", 40)
local DISPLAY_HASH = 'codesign --display --verbose=4 "$APP" 2>&1'

local TestUninstall = {}
TestUninstall.setUp = reset

--- An install directory holding a receipt for build 144, with the app now at
--- the given build.
---@param build string
---@param short string|nil
---@return string install_path
local function receipt_for(build, short)
    local install_path = scratch()
    local handle = assert(io.open(install_path .. "/sparkle.json", "wb"), "cannot write the receipt")
    handle:write("receipt\n")
    handle:close()
    fake.exec[LOCK] = ""
    fake.exec[CLEAN_UP] = ""
    local app = sparkle.app_dir() .. "/Fixture.app"
    fake.decoded.receipt = {
        app = app,
        bundle_id = "com.town.TownAssistantMac",
        build = "144",
        version = "1.62-144",
        self_update_disabled = true,
    }
    fake.files[app] = true
    fake.exec["plutil -extract"] = plist({
        CFBundleIdentifier = "com.town.TownAssistantMac",
        CFBundleVersion = build,
        CFBundleShortVersionString = short,
    })
    fake.exec["rm -rf"] = ""
    fake.exec["defaults delete"] = ""
    return install_path
end

function TestUninstall.testRemovesItsOwnBuild()
    sparkle.uninstall(receipt_for("144", "1.62"))
    lu.assertStrContains(table.concat(fake.commands, "\n"), 'rm -rf "$APP"')
    lu.assertStrContains(table.concat(fake.commands, "\n"), "defaults delete")
end

---@param install_path string
local function assert_preserved(install_path)
    sparkle.uninstall(install_path)
    local commands = table.concat(fake.commands, "\n")
    lu.assertNotStrContains(commands, 'rm -rf "$APP"')
    lu.assertNotStrContains(commands, "defaults delete")
end

function TestUninstall.testLeavesANewerBuild()
    assert_preserved(receipt_for("145", "1.62"))
end

function TestUninstall.testLeavesAReusedBuild()
    assert_preserved(receipt_for("144", "1.63"))
end

function TestUninstall.testLeavesAMismatchedReceiptVersion()
    local path = receipt_for("144", "1.62")
    fake.decoded.receipt.version = "1.62-145"
    assert_preserved(path)
end

function TestUninstall.testLeavesAppWithoutShortVersion()
    assert_preserved(receipt_for("144"))
end

function TestUninstall.testLeavesBuildOnlyIdentity()
    local path = receipt_for("144", "144")
    fake.decoded.receipt.version = "144"
    assert_preserved(path)
end

function TestUninstall.testRejectsInvalidReceiptBeforeInspectingApp()
    local install_path = receipt_for("144", "1.62")
    for field, invalid in pairs({
        app = "/Applications",
        bundle_id = "",
        build = 144,
        version = false,
        self_update_disabled = "false",
        cdhash = "bad",
    }) do
        local receipt = fake.decoded.receipt
        local original = receipt[field]
        receipt[field] = invalid
        lu.assertErrorMsgContains("invalid Sparkle receipt", sparkle.uninstall, install_path)
        receipt[field] = original
    end
    fake.decoded.receipt = nil
    lu.assertErrorMsgContains("invalid Sparkle receipt", sparkle.uninstall, install_path)
    lu.assertEquals(fake.commands, {})
end

function TestUninstall.testRejectsPathsOutsideDestination()
    local path = receipt_for("144", "1.62")
    for _, name in ipairs({
        "/tmp/Other.app",
        sparkle.app_dir() .. "/../Other.app",
        sparkle.app_dir() .. "/dir/Other.app",
    }) do
        fake.decoded.receipt.app = name
        lu.assertErrorMsgContains("invalid Sparkle receipt", sparkle.uninstall, path)
    end
    lu.assertEquals(fake.commands, {})
end

function TestUninstall.testPreservesReplacedOrDamagedBuildOnlyBundle()
    local path = receipt_for("144", "144")
    fake.decoded.receipt.version = "144"
    fake.decoded.receipt.cdhash = CODE_ID
    fake.exec["codesign --verify"] = ""
    fake.exec[DISPLAY_HASH] = "CDHash=" .. string.rep("b", 40)
    assert_preserved(path)
    fake.exec["codesign --verify"] = fail("signature invalid")
    fake.exec[DISPLAY_HASH] = "CDHash=" .. CODE_ID
    assert_preserved(path)
end

function TestUninstall.testRechecksReceiptAfterLocking()
    local path = receipt_for("144", "1.62")
    fake.exec[LOCK] = function()
        fake.decoded.receipt.skipped_version = "1.62-144"
        fake.decoded.receipt.installed_build = "150"
        return ""
    end
    assert_preserved(path)
end

function TestUninstall.testUnreadableReceiptFailsBeforeLocking()
    local original = getfenv(sparkle.read_receipt)
    local function denied()
        return nil, "Permission denied", 13
    end
    setfenv(sparkle.read_receipt, setmetatable({ io = { open = denied } }, { __index = original }))
    local ok, err = pcall(sparkle.uninstall, "/fixture")
    setfenv(sparkle.read_receipt, original)
    lu.assertEquals(ok, false)
    lu.assertStrContains(tostring(err), "Permission denied")
    lu.assertEquals(fake.commands, {})
end

function TestUninstall.testWithoutReceipt()
    sparkle.uninstall(scratch())
    lu.assertEquals(fake.commands, {})
end

local TestInstall = {}
TestInstall.setUp = reset

---@param ed_signature string|nil
---@return string
local function install_feed(ed_signature)
    local sig_attr = ed_signature and (' sparkle:edSignature="' .. ed_signature .. '"') or ""
    return [[<?xml version="1.0" standalone="yes"?>
<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0">
    <channel>
        <title>Town</title>
        <item>
            <sparkle:version>144</sparkle:version>
            <sparkle:shortVersionString>1.62</sparkle:shortVersionString>
            <enclosure url="https://example.com/Town-1.62-144.dmg" length="16850097"
                type="application/x-apple-diskimage"]] .. sig_attr .. [[/>
        </item>
    </channel>
</rss>]]
end

--- Finds the first command containing `needle`, or nil.
---@param needle string
---@return integer|nil
local function first_matching(needle)
    for i, run in ipairs(fake.commands) do
        if run:find(needle, 1, true) then
            return i
        end
    end
    return nil
end

--- Counts commands containing `needle`.
---@param needle string
---@return integer
local function count_matching(needle)
    local n = 0
    for _, run in ipairs(fake.commands) do
        if run:find(needle, 1, true) then
            n = n + 1
        end
    end
    return n
end

--- Sets up a full `M.install` run in scratch directories and returns them plus
--- a cleanup function.
---@param ed_signature string|nil
---@param size integer|nil
---@return string install_path
---@return string download_path
---@return fun() cleanup
local function install_fixture(ed_signature, size)
    local install_path = scratch()
    local download_path = scratch()
    local work = download_path .. "/work"
    assert(os.execute('mkdir -p "' .. work .. '"') == 0, "cannot create " .. work)
    local archive = download_path .. "/Town-1.62-144.dmg"

    fake.response = { status_code = 200, body = install_feed(ed_signature) }
    if size ~= nil then
        fake.stats[archive] = { size = size }
    end
    fake.listing = { work .. "/unpacked/Town.app" }

    fake.exec[DISPLAY_HASH] = "CDHash=" .. CODE_ID .. "\n"
    fake.exec["sw_vers"] = "15.4\n"
    fake.exec['rm -rf "$WORK" && mkdir -p "$WORK"'] = ""
    fake.exec['mkdir -p "$DIR"'] = ""
    fake.exec["diskutil image attach"] = "/dev/disk6 GUID_partition_scheme\n/dev/disk6s1 Apple_HFS /tmp/mnt\n"
    fake.exec['diskutil eject "$DEV"'] = ""
    fake.exec['rm -rf "$WORK" "$ARCHIVE"'] = ""
    fake.exec["openssl version"] = "OpenSSL 3.6.5 29 Sep 2026\n"
    fake.exec["openssl pkeyutl"] = "Signature Verified Successfully\n"
    fake.exec["codesign --verify"] = ""
    fake.exec["codesign --display"] =
        "Authority=Developer ID Application: Town.com, Inc. (2RCWSL8M2A)\nTeamIdentifier=2RCWSL8M2A\n"
    fake.exec["spctl --assess"] = "/tmp/Town.app: accepted\nsource=Notarized Developer ID\n"
    fake.exec["plutil -extract"] = plist({
        CFBundleIdentifier = "com.town.TownAssistantMac",
        CFBundleVersion = "144",
        CFBundleShortVersionString = "1.62",
        SUPublicEDKey = KEY,
    })
    fake.exec[LOCK] = ""
    fake.exec[CLEAN_UP] = ""
    fake.exec[STAGING] = ""
    fake.exec[VERIFY] = ""
    fake.exec[SWAP] = ""
    fake.exec["defaults write"] = ""

    return install_path,
        download_path,
        function()
            os.execute('rm -rf "' .. install_path .. '" "' .. download_path .. '"')
        end
end

function TestInstall.testBuildOnlyReceiptBindsRemovalToSignedCode()
    for _, short in ipairs({ "", "144" }) do
        local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
        fake.response = {
            status_code = 200,
            body = install_feed(SIG):gsub("<sparkle:shortVersionString>.-</sparkle:shortVersionString>", ""),
        }
        fake.exec["plutil -extract"] = plist({
            CFBundleIdentifier = "com.town.TownAssistantMac",
            CFBundleVersion = "144",
            CFBundleShortVersionString = short,
            SUPublicEDKey = KEY,
        })
        fake.exec['rm -rf "$APP"'] = ""
        fake.exec["defaults delete"] = ""
        sparkle.install("144", install_path, download_path, TOWN_OPTS)
        local receipt = sparkle.read_receipt(install_path)
        lu.assertEquals(receipt and receipt.cdhash, CODE_ID)
        sparkle.uninstall(install_path)
        cleanup()
        lu.assertEquals(count_matching('rm -rf "$APP"'), 1)
        lu.assertEquals(count_matching("defaults delete"), 2)
        reset()
    end
end

function TestInstall.testRejectsInstalledKeyChangedAtLockAcquisition()
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    fake.exec[LOCK] = function()
        fake.files[TOWN_APP] = true
        fake.exec["plutil -extract"] = plist({
            CFBundleIdentifier = "com.town.TownAssistantMac",
            CFBundleVersion = "143",
            SUPublicEDKey = "b2xk",
        })
        return ""
    end
    local ok, err = pcall(sparkle.install, "1.62-144", install_path, download_path, TOWN_OPTS)
    cleanup()
    lu.assertEquals(ok, false)
    lu.assertStrContains(tostring(err), "different Sparkle public key")
    lu.assertEquals(position(STAGING), nil)
    lu.assertEquals(position(CLEAN_UP) ~= nil, true)
    lu.assertEquals(first_matching("defaults"), nil)
end

function TestInstall.testRejectsDifferentOrMissingBundleShortVersionBeforePublication()
    for _, short in ipairs({ "1.63", "" }) do
        local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
        fake.exec["plutil -extract"] = plist({
            CFBundleIdentifier = "com.town.TownAssistantMac",
            CFBundleVersion = "144",
            CFBundleShortVersionString = short,
            SUPublicEDKey = KEY,
        })
        local ok, err = pcall(sparkle.install, "1.62-144", install_path, download_path, TOWN_OPTS)
        local receipt = sparkle.read_receipt(install_path)
        cleanup()
        lu.assertEquals(ok, false)
        lu.assertStrContains(tostring(err), "but the appcast lists 1.62-144")
        lu.assertEquals(position(LOCK), nil)
        lu.assertEquals(receipt, nil)
        lu.assertEquals(first_matching("defaults"), nil)
    end
end

function TestInstall.testUninstallCannotInterleaveWithPreferenceWrites()
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    local locked = false
    fake.exec[LOCK] = function()
        if locked then
            error("busy")
        end
        locked = true
        return ""
    end
    fake.exec[CLEAN_UP] = function()
        locked = false
        return ""
    end
    fake.exec["defaults write"] = function()
        lu.assertErrorMsgContains("busy", sparkle.uninstall, install_path)
        return ""
    end
    sparkle.install("1.62-144", install_path, download_path, TOWN_OPTS)
    lu.assertEquals(count_matching(LOCK), 3)
    lu.assertEquals(locked, false)
    lu.assertEquals(fake.files[TOWN_APP], true)
    fake.exec['rm -rf "$APP"'] = ""
    fake.exec["defaults delete"] = ""
    sparkle.uninstall(install_path)
    cleanup()
    lu.assertEquals(count_matching('rm -rf "$APP"'), 1)
    lu.assertEquals(count_matching("defaults delete"), 2)
end

--- Simulate mise removing its installation directory after a failed hook.
---@param failure string
local function assert_committed(failure)
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    fake.files[TOWN_APP] = true
    fake.exec["ps -axo args="] = ""
    fake.exec[SET_ASIDE] = ""
    fake.exec[DROP_PREVIOUS] = ""
    fake.exec[failure] = fail("post-commit failure")
    if failure == DROP_PREVIOUS then
        fake.exec[CLEAN_UP] = fail("directory not empty")
    end
    local ok, target = pcall(sparkle.install, "1.62-144", install_path, download_path, TOWN_OPTS)
    if not ok then
        cleanup()
    end
    local receipt = sparkle.read_receipt(install_path)
    if ok then
        cleanup()
    end
    lu.assertEquals(receipt and receipt.version, "1.62-144")
    lu.assertEquals(target, TOWN_APP)
    lu.assertEquals(fake.files[TOWN_APP], true)
    lu.assertEquals(count_matching(CLEAN_UP), 1)
    lu.assertEquals(position(RESTORE), nil)
    lu.assertEquals(first_matching("defaults write") ~= nil, true)
end

function TestInstall.testPreferenceFailureKeepsCommittedReceipt()
    assert_committed('defaults write "$ID" SUAutomaticallyUpdate -bool false')
end

function TestInstall.testBackupCleanupFailureKeepsCommittedReceiptAndConfiguresUpdater()
    assert_committed(DROP_PREVIOUS)
    lu.assertEquals(count_matching("defaults write"), 2)
end

function TestInstall.testLockCleanupFailureKeepsCommittedReceipt()
    assert_committed(CLEAN_UP)
end

function TestInstall.testReusedBuildSkipsOlderShortVersionUnlessExplicitlyAllowed()
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    fake.files[TOWN_APP] = true
    fake.exec["plutil -extract"] = function(env)
        return plist({
            CFBundleIdentifier = "com.town.TownAssistantMac",
            CFBundleShortVersionString = env.APP == TOWN_APP and "1.63" or "1.62",
            CFBundleVersion = "144",
            SUPublicEDKey = KEY,
        })(env)
    end
    lu.assertEquals(sparkle.install("1.62-144", install_path, download_path, TOWN_OPTS), nil)
    lu.assertEquals(fake.decoded["{}"].skipped_version, "1.62-144")
    lu.assertEquals(position(STAGING), nil)
    lu.assertEquals(first_matching("defaults"), nil)
    lu.assertEquals(count_matching("spctl --assess"), 2)
    fake.exec["ps -axo args="] = ""
    fake.exec[SET_ASIDE] = ""
    fake.exec[DROP_PREVIOUS] = ""
    local opts = setmetatable({ allow_downgrade = true }, { __index = TOWN_OPTS })
    lu.assertEquals(sparkle.install("1.62-144", install_path, download_path, opts), TOWN_APP)
    lu.assertEquals(fake.decoded["{}"].version, "1.62-144")
    cleanup()
end

function TestInstall.testKeepsVerifiedNewerAppWithoutTakingOwnership()
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    fake.files[TOWN_APP] = true
    fake.exec["plutil -extract"] = function(env)
        return plist({
            CFBundleIdentifier = "com.town.TownAssistantMac",
            CFBundleShortVersionString = "1.62",
            CFBundleVersion = env.APP == TOWN_APP and "150" or "144",
            SUPublicEDKey = KEY,
        })(env)
    end
    local target = sparkle.install("1.62-144", install_path, download_path, TOWN_OPTS)
    lu.assertEquals(target, nil)
    lu.assertEquals(fake.decoded["{}"], {
        app = TOWN_APP,
        bundle_id = "com.town.TownAssistantMac",
        installed_build = "150",
        skipped_version = "1.62-144",
    })
    lu.assertEquals(count_matching("spctl --assess"), 2)
    lu.assertEquals(position(STAGING), nil)
    lu.assertEquals(first_matching("defaults"), nil)
    lu.assertEquals(position('diskutil eject "$DEV"') ~= nil, true)
    fake.commands = {}
    sparkle.uninstall(install_path)
    lu.assertEquals(fake.commands, {})
    cleanup()
end

function TestInstall.testRejectsArchiveByteLengthMismatch()
    local install_path, download_path, cleanup = install_fixture(SIG, 123)
    local ok, err = pcall(sparkle.install, "1.62-144", install_path, download_path, TOWN_OPTS)
    cleanup()
    lu.assertEquals(ok, false)
    lu.assertStrContains(tostring(err), "123 bytes; the appcast says 16850097")
    lu.assertEquals(first_matching("diskutil image attach"), nil)
    lu.assertEquals(position('rm -rf "$WORK" "$ARCHIVE"') ~= nil, true)
end

function TestInstall.testPreUnpackSignatureRunsBeforeUnpack()
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    local opts = {
        appcast = TOWN_OPTS.appcast,
        team_id = "2RCWSL8M2A",
        ed_key = KEY,
        self_update = false,
        allow_downgrade = false,
    }
    local target = sparkle.install("1.62-144", install_path, download_path, opts)
    cleanup()
    lu.assertEquals(target, TOWN_APP)
    local verify_pos = first_matching("openssl pkeyutl")
    local attach_pos = first_matching("diskutil image attach")
    lu.assertEquals(verify_pos ~= nil and attach_pos ~= nil and verify_pos < attach_pos, true)
    lu.assertEquals(count_matching("openssl pkeyutl"), 1)
end

function TestInstall.testPreUnpackRejectsMissingSignature()
    local install_path, download_path, cleanup = install_fixture(nil, 16850097)
    local opts = {
        appcast = TOWN_OPTS.appcast,
        team_id = "2RCWSL8M2A",
        ed_key = KEY,
        self_update = false,
        allow_downgrade = false,
    }
    local ok, err = pcall(sparkle.install, "1.62-144", install_path, download_path, opts)
    cleanup()
    lu.assertEquals(ok, false)
    lu.assertStrContains(tostring(err), "has no sparkle:edSignature, but a trusted Sparkle public key is pinned")
    lu.assertEquals(first_matching("diskutil image attach"), nil)
end

function TestInstall.testRejectsKeylessFirstInstall()
    local install_path, download_path, cleanup = install_fixture(nil, 16850097)
    fake.exec["plutil -extract"] = plist({
        CFBundleIdentifier = "com.town.TownAssistantMac",
        CFBundleVersion = "144",
        CFBundleShortVersionString = "1.62",
    })
    local ok, err = pcall(sparkle.install, "1.62-144", install_path, download_path, TOWN_OPTS)
    cleanup()
    lu.assertEquals(ok, false)
    lu.assertStrContains(tostring(err), "no SUPublicEDKey")
    lu.assertEquals(position(STAGING), nil)
end

local WITHDRAW = TOWN_APP .. " -> " .. INCOMING

--- Fail only the receipt rename, after the new bundle is visible.
---@param failure string|nil
---@return string
local function failed_receipt_rename(failure)
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    local path = install_path .. "/sparkle.json"
    local previous = assert(io.open(path, "wb"))
    assert(previous:write("prior receipt"))
    assert(previous:close())
    fake.files[TOWN_APP] = true
    fake.exec["ps -axo args="] = ""
    fake.exec[SET_ASIDE] = ""
    fake.exec[WITHDRAW] = ""
    fake.exec[RESTORE] = ""
    if failure then
        fake.exec[failure] = fail("move failed")
    end
    local writer = require("atomic_file")
    local original = getfenv(writer)
    ---@param source string
    ---@param dest string
    ---@return boolean|nil
    ---@return string|nil
    local function rename(source, dest)
        if dest == path then
            return nil, "receipt rename failed"
        end
        return os.rename(source, dest)
    end
    local proxy = setmetatable({ rename = rename }, { __index = os })
    setfenv(writer, setmetatable({ os = proxy }, { __index = original }))
    local ok, err = pcall(sparkle.install, "1.62-144", install_path, download_path, TOWN_OPTS)
    setfenv(writer, original)
    local handle = assert(io.open(path, "rb"))
    local body = handle:read("*a")
    handle:close()
    local tmp = io.open(path .. ".tmp", "rb")
    if tmp then
        tmp:close()
    end
    cleanup()
    lu.assertEquals(ok, false)
    lu.assertStrContains(tostring(err), "receipt rename failed")
    lu.assertEquals(body, "prior receipt")
    lu.assertEquals(tmp, nil)
    lu.assertEquals(position(DROP_PREVIOUS), nil)
    lu.assertEquals(first_matching("defaults"), nil)
    return tostring(err)
end

function TestInstall.testReceiptRenameFailureRestoresAppAndPreservesReceipt()
    failed_receipt_rename(nil)
    lu.assertEquals(fake.files[TOWN_APP], true)
    lu.assertEquals(fake.files[PREVIOUS], nil)
    lu.assertEquals(position(RESTORE) ~= nil, true)
end

--- Model rmdir refusing a nonempty transaction directory on retry.
local function assert_recovery_blocked()
    fake.exec[LOCK] = function()
        if fake.files[PREVIOUS] then
            error("transaction directory exists")
        end
        return ""
    end
    fake.commands = {}
    lu.assertErrorMsgContains("transaction directory exists", sparkle.place, NEW_APP, TOWN_OPTS, record)
    lu.assertEquals(fake.commands, { LOCK })
    lu.assertEquals(fake.files[PREVIOUS], true)
end

function TestInstall.testFailedWithdrawalRetainsBackup()
    lu.assertStrContains(failed_receipt_rename(WITHDRAW), "cannot withdraw")
    lu.assertEquals(fake.files[TOWN_APP], true)
    lu.assertEquals(fake.files[PREVIOUS], true)
    lu.assertEquals(position(RESTORE), nil)
    assert_recovery_blocked()
end

function TestInstall.testFailedRestorationRetainsBackup()
    lu.assertStrContains(failed_receipt_rename(RESTORE), "previous app kept at")
    lu.assertEquals(fake.files[TOWN_APP], nil)
    lu.assertEquals(fake.files[PREVIOUS], true)
    assert_recovery_blocked()
end

function TestInstall.testReceiptCloseFailureRestoresPreviousBundle()
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    fake.files[TOWN_APP] = true
    fake.exec["ps -axo args="] = ""
    fake.exec[SET_ASIDE] = ""
    fake.exec[TOWN_APP .. " -> " .. INCOMING] = ""
    fake.exec[RESTORE] = ""
    fake.exec[CLEAN_UP] = ""
    local writer = require("atomic_file")
    local original = getfenv(writer)
    ---@param path string
    ---@param mode "wb"
    ---@return table|nil
    ---@return string|nil
    local function open(path, mode)
        if path == install_path .. "/sparkle.json.tmp" then
            return {
                ---@return boolean
                write = function()
                    return true
                end,
                ---@return nil, string
                close = function()
                    return nil, "disk full"
                end,
            },
                nil
        end
        local handle, reason = io.open(path, mode)
        return handle, reason
    end
    setfenv(writer, setmetatable({ io = { open = open } }, { __index = original }))
    local ok, err = pcall(sparkle.install, "1.62-144", install_path, download_path, TOWN_OPTS)
    setfenv(writer, original)
    local receipt = sparkle.read_receipt(install_path)
    cleanup()
    lu.assertEquals(ok, false)
    lu.assertStrContains(tostring(err), "disk full")
    lu.assertEquals(receipt, nil)
    lu.assertEquals(position(RESTORE) ~= nil, true)
    lu.assertEquals(position(DROP_PREVIOUS), nil)
    lu.assertEquals(first_matching("defaults write"), nil)
end

function TestInstall.testFirstInstallVerifiesSignaturePostUnpack()
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    local target = sparkle.install("1.62-144", install_path, download_path, TOWN_OPTS)
    cleanup()
    lu.assertEquals(target, TOWN_APP)
    local attach_pos = first_matching("diskutil image attach")
    local verify_pos = first_matching("openssl pkeyutl")
    local stage_pos = position(STAGING)
    lu.assertEquals(attach_pos ~= nil and verify_pos ~= nil and attach_pos < verify_pos, true)
    lu.assertEquals(stage_pos ~= nil and verify_pos < stage_pos, true)
    lu.assertEquals(position('diskutil eject "$DEV"') ~= nil, true)
    lu.assertEquals(position('rm -rf "$WORK" "$ARCHIVE"') ~= nil, true)
end

function TestInstall.testEjectsAndCleansUpPreservingPrimaryError()
    local install_path, download_path, cleanup = install_fixture(SIG, 16850097)
    fake.exec["codesign --verify"] = fail("primary verification failure")
    fake.exec['diskutil eject "$DEV"'] = fail("eject failed")
    fake.exec['rm -rf "$WORK" "$ARCHIVE"'] = fail("rm failed")
    local ok, err = pcall(sparkle.install, "1.62-144", install_path, download_path, TOWN_OPTS)
    cleanup()
    lu.assertEquals(ok, false)
    lu.assertStrContains(tostring(err), "primary verification failure")
    lu.assertEquals(position('diskutil eject "$DEV"') ~= nil, true)
    lu.assertEquals(position('rm -rf "$WORK" "$ARCHIVE"') ~= nil, true)
end

local runner = lu.LuaUnit.new()
runner:runSuiteByInstances({
    { "TestParse", TestParse },
    { "TestDates", TestDates },
    { "TestVersions", TestVersions },
    { "TestSelect", TestSelect },
    { "TestOptions", TestOptions },
    { "TestReleases", TestReleases },
    { "TestVerifyApp", TestVerifyApp },
    { "TestSignature", TestSignature },
    { "TestArchive", TestArchive },
    { "TestTrust", TestTrust },
    { "TestPlace", TestPlace },
    { "TestInstall", TestInstall },
    { "TestUninstall", TestUninstall },
})
os.exit(runner.result.notSuccessCount == 0 and 0 or 1)
