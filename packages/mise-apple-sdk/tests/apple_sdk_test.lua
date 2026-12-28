--- Unit tests for lib/catalog.lua and lib/apple_sdk.lua. mise's `cmd`, `file`,
--- `http`, and `json` modules and the RUNTIME global are replaced with fakes,
--- so nothing touches the network or the host system. Run by hk's lua-test step
--- under LuaJIT (Lua 5.1, like mise).

local lu = require("luaunit")

---@class AppleSdkTestFake
---@field exec table<string, string|fun(command: string, env: table<string, string>): string>
---@field commands string[]
---@field envs table<string, string>[]
---@field http_get table<string, { status_code: integer, body: string }>
---@field downloads { url: string, path: string }[]
---@field listings table<string, string[]>
---@field entries table<string, { kind: string, size?: integer, symlink?: boolean }>
---@field files table<string, string>

---@type AppleSdkTestFake
local fake = {
    exec = {},
    commands = {},
    envs = {},
    http_get = {},
    downloads = {},
    listings = {},
    entries = {},
    files = {},
}

package.preload["cmd"] = function()
    return {
        exec = function(command, opts)
            local env = opts ~= nil and opts.env or {}
            table.insert(fake.commands, command)
            table.insert(fake.envs, env)
            for pattern, output in pairs(fake.exec) do
                if command:find(pattern, 1, true) then
                    if type(output) == "function" then
                        return output(command, env)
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
        list = function(dir)
            local listing = fake.listings[dir]
            if listing == nil then
                error("No such file or directory (os error 2): " .. dir)
            end
            return listing
        end,
        stat = function(path)
            local entry = fake.entries[path]
            if entry == nil then
                return nil
            end
            return {
                size = entry.size or 0,
                is_file = entry.kind == "file",
                is_dir = entry.kind == "dir",
                is_symlink = entry.symlink == true,
            }
        end,
        read = function(path)
            local content = fake.files[path]
            if content == nil then
                error("No such file or directory: " .. path)
            end
            return content
        end,
    }
end

package.preload["http"] = function()
    return {
        get = function(opts)
            local resp = fake.http_get[opts.url]
            if resp == nil then
                error("unexpected http.get: " .. tostring(opts.url))
            end
            return resp
        end,
        download_file = function(opts, dest_path)
            table.insert(fake.downloads, { url = opts.url, path = dest_path })
            if fake.entries[dest_path] == nil then
                fake.entries[dest_path] = { kind = "file", size = 71479724 }
            end
        end,
    }
end

package.preload["json"] = function()
    return {
        encode = function(tbl)
            local parts = {}
            local keys = {}
            for k in pairs(tbl) do
                table.insert(keys, k)
            end
            table.sort(keys)
            for _, k in ipairs(keys) do
                local v = tbl[k]
                if type(v) == "string" then
                    table.insert(parts, string.format("%q:%q", k, v))
                elseif type(v) == "number" or type(v) == "boolean" then
                    table.insert(parts, string.format("%q:%s", k, tostring(v)))
                end
            end
            return "{" .. table.concat(parts, ",") .. "}"
        end,
        decode = function(raw)
            local trimmed = raw:gsub("^%s+", ""):gsub("%s+$", "")
            if not trimmed:match("^%{.*%}$") then
                error("invalid JSON: " .. trimmed)
            end
            local result = {}
            for k, v in trimmed:gmatch('"([^"]+)":"([^"]*)"') do
                result[k] = v
            end
            return result
        end,
    }
end

RUNTIME = { osType = "darwin", archType = "arm64" }

local catalog = require("catalog")
local apple_sdk = require("apple_sdk")

---@param path string
---@param content string
apple_sdk.write_file = function(path, content)
    fake.files[path] = content
    fake.entries[path] = { kind = "file", size = #content }
end

local function reset()
    fake.exec = {}
    fake.commands = {}
    fake.envs = {}
    fake.http_get = {}
    fake.downloads = {}
    fake.listings = {}
    fake.entries = {}
    fake.files = {}
    RUNTIME.osType = "darwin"
    RUNTIME.archType = "arm64"
end

local FIXTURE_SUCATALOG = [[<?xml version="1.0"?>
<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CatalogVersion</key>
    <integer>2</integer>
    <key>Products</key>
    <dict>
        <key>001-00001</key>
        <dict>
            <key>PostDate</key>
            <date>2026-01-01T00:00:00Z</date>
            <key>Packages</key>
            <array>
                <dict>
                    <key>Size</key>
                    <integer>1234</integer>
                    <key>URL</key>
                    <string>https://swcdn.apple.com/content/downloads/Safari.pkg</string>
                </dict>
            </array>
        </dict>
        <key>071-29699</key>
        <dict>
            <key>PostDate</key>
            <date>2021-04-26T17:58:37Z</date>
            <key>Distributions</key>
            <dict>
                <key>English</key>
                <string>https://swdist.apple.com/content/downloads/071-29699.English.dist</string>
            </dict>
            <key>Packages</key>
            <array>
                <dict>
                    <key>Digest</key>
                    <string>a7aeeaab1f257c6b488d30e62386733939aab4ba</string>
                    <key>Size</key>
                    <integer>54901737</integer>
                    <key>URL</key>
                    <string>https://swcdn.apple.com/content/downloads/071-29699/CLTools_macOSNMOS_SDK.pkg</string>
                </dict>
            </array>
        </dict>
        <key>071-54303</key>
        <dict>
            <key>PostDate</key>
            <date>2021-06-21T17:36:40Z</date>
            <key>Distributions</key>
            <dict>
                <key>English</key>
                <string>https://swdist.apple.com/content/downloads/071-54303.English.dist</string>
            </dict>
            <key>Packages</key>
            <array>
                <dict>
                    <key>Size</key>
                    <integer>54904673</integer>
                    <key>URL</key>
                    <string>https://swcdn.apple.com/content/downloads/071-54303/CLTools_macOSNMOS_SDK.pkg</string>
                </dict>
            </array>
        </dict>
        <key>042-32697</key>
        <dict>
            <key>PostDate</key>
            <date>2023-08-22T22:29:14Z</date>
            <key>Distributions</key>
            <dict>
                <key>English</key>
                <string>https://swdist.apple.com/content/downloads/042-32697.English.dist</string>
            </dict>
            <key>Packages</key>
            <array>
                <dict>
                    <key>Size</key>
                    <integer>57585554</integer>
                    <key>URL</key>
                    <string>https://swcdn.apple.com/content/downloads/042-32697/CLTools_macOSNMOS_SDK.pkg</string>
                </dict>
            </array>
        </dict>
        <key>142-50405</key>
        <dict>
            <key>PostDate</key>
            <date>2026-10-29T23:47:17Z</date>
            <key>Distributions</key>
            <dict>
                <key>English</key>
                <string>https://swdist.apple.com/content/downloads/142-50405.English.dist</string>
            </dict>
            <key>Packages</key>
            <array>
                <dict>
                    <key>Size</key>
                    <integer>39969</integer>
                    <key>URL</key>
                    <string>https://swcdn.apple.com/content/downloads/142-50405/CLTools_macOS_SDK.pkg</string>
                </dict>
                <dict>
                    <key>Size</key>
                    <integer>61624678</integer>
                    <key>URL</key>
                    <string>https://swcdn.apple.com/content/downloads/142-50405/CLTools_macOSLMOS_SDK.pkg</string>
                </dict>
                <dict>
                    <key>Size</key>
                    <integer>71479724</integer>
                    <key>URL</key>
                    <string>https://swcdn.apple.com/content/downloads/142-50405/CLTools_macOSNMOS_SDK.pkg</string>
                </dict>
            </array>
        </dict>
    </dict>
</dict>
</plist>]]

local FIXTURE_DIST_27_2 = [[<?xml version="1.0" encoding="UTF-8"?>
<installer-gui-script minSpecVersion="1">
    <localization>
        <strings language="English">"SU_TITLE" = "Command Line Tools for Xcode 27.2";
"SU_VERS" = "27.2";
</strings>
    </localization>
    <pkg-ref id="com.apple.pkg.CLTools_SDK_macOS_NMOS" installKBytes="927703" version="27.2.0.0.1792721147"/>
</installer-gui-script>]]

local FIXTURE_DIST_12_5 = [[<?xml version="1.0" encoding="UTF-8"?>
<installer-gui-script minSpecVersion="1">
    <localization>
        <strings language="English">"SU_TITLE" = "Command Line Tools for Xcode";
"SU_VERS" = "12.5";
</strings>
    </localization>
</installer-gui-script>]]

local FIXTURE_DIST_BETA = [[<?xml version="1.0" encoding="UTF-8"?>
<installer-gui-script minSpecVersion="1">
    <localization>
        <strings language="English">"SU_TITLE" = "Command Line Tools beta 7 for Xcode";
"SU_VERS" = "15.0";
</strings>
    </localization>
</installer-gui-script>]]

local VALID_PKGUTIL_SIG = table.concat({
    'Package "CLTools_macOS_SDK-27.2.pkg":',
    "   Status: signed Apple Software",
    "   Certificate Chain:",
    "    1. Software Update",
    "       Expires: 2029-04-14 21:28:23 +0000",
    "       SHA256 Fingerprint:",
    "           E0 74 D2 04 AC 24 98 E9 DC 90 4A 7B C7 CE D8 46 41 19 B7 9D 05 66",
    "           80 28 92 05 83 B1 E8 96 EB B4",
    "       ------------------------------------------------------------------------",
    "    2. Apple Software Update Certification Authority",
    "       Expires: 2031-10-15 00:00:00 +0000",
    "       SHA256 Fingerprint:",
    "           12 99 E9 BF E7 76 A2 9F F4 52 F8 C4 F5 E5 5F 3B 4D FD 29 34 34 9D",
    "           D1 85 0B 82 74 F3 5C 71 74 5C",
    "       ------------------------------------------------------------------------",
    "    3. Apple Root CA",
    "       Expires: 2035-02-09 21:40:36 +0000",
    "       SHA256 Fingerprint:",
    "           B0 B1 73 0E CB C7 FF 45 05 14 2C 49 F1 29 5E 6E DA 6B CA ED 7E 2C",
    "           68 C5 BE 91 B5 A1 10 01 F0 24",
    "",
}, "\n")

local TestCatalogParsing = {}

function TestCatalogParsing.testScansOnlyCltProductsFromSucatalog()
    local products = catalog.scan_clt_products(FIXTURE_SUCATALOG)
    lu.assertEquals(#products, 4)
    local first = assert(products[1], "expected first product")
    local fourth = assert(products[4], "expected fourth product")
    lu.assertEquals(first.id, "071-29699")
    lu.assertEquals(fourth.id, "142-50405")
    lu.assertEquals(fourth.sdk_pkg.url, "https://swcdn.apple.com/content/downloads/142-50405/CLTools_macOSNMOS_SDK.pkg")
    lu.assertEquals(fourth.sdk_pkg.size, 71479724)
    lu.assertEquals(fourth.post_date, "2026-10-29T23:47:17Z")
end

function TestCatalogParsing.testRejectsCatalogWithoutProductsKey()
    lu.assertErrorMsgContains("missing <key>Products</key>", catalog.scan_clt_products, "<plist><dict/></plist>")
end

function TestCatalogParsing.testHandlesEmptyProductsDictWithoutSkippingToNextDict()
    local xml = [[<plist version="1.0"><dict>
        <key>Products</key><dict/>
        <key>Other</key><dict>
            <key>142-50405</key>
            <dict>
                <key>Distributions</key><dict><key>English</key><string>https://swdist.apple.com/a.dist</string></dict>
                <key>Packages</key><array><dict>
                    <key>Size</key><integer>71479724</integer>
                    <key>URL</key><string>https://swcdn.apple.com/CLTools_macOSNMOS_SDK.pkg</string>
                </dict></array>
            </dict>
        </dict>
    </dict></plist>]]
    lu.assertEquals(#catalog.scan_clt_products(xml), 0)
end

function TestCatalogParsing.testRejectsNonHttpsUrlsAndInvalidIntegers()
    local http_catalog = [[<plist version="1.0"><dict>
        <key>Products</key><dict>
            <key>001-http-pkg</key><dict>
                <key>Distributions</key><dict><key>English</key><string>https://swdist.apple.com/a.dist</string></dict>
                <key>Packages</key><array><dict>
                    <key>Size</key><integer>71479724</integer>
                    <key>URL</key><string>http://swcdn.apple.com/CLTools_macOSNMOS_SDK.pkg</string>
                </dict></array>
            </dict>
            <key>002-http-dist</key><dict>
                <key>Distributions</key><dict><key>English</key><string>http://swdist.apple.com/b.dist</string></dict>
                <key>Packages</key><array><dict>
                    <key>Size</key><integer>71479724</integer>
                    <key>URL</key><string>https://swcdn.apple.com/CLTools_macOSNMOS_SDK.pkg</string>
                </dict></array>
            </dict>
        </dict>
    </dict></plist>]]
    lu.assertEquals(#catalog.scan_clt_products(http_catalog), 0)
    lu.assertErrorMsgContains("invalid <integer>", catalog.parse_plist_value, "<integer>not-a-num</integer>")
end

function TestCatalogParsing.testParsesDistributionMetadata()
    local dist = catalog.parse_distribution(FIXTURE_DIST_27_2)
    lu.assertEquals(dist.title, "Command Line Tools for Xcode 27.2")
    lu.assertEquals(dist.version, "27.2")
    lu.assertEquals(dist.pkg_version, "27.2.0.0.1792721147")
    lu.assertEquals(dist.is_beta, false)

    local beta = catalog.parse_distribution(FIXTURE_DIST_BETA)
    lu.assertEquals(beta.version, "15.0")
    lu.assertEquals(beta.is_beta, true)

    local malformed = catalog.parse_distribution('"SU_VERS" = "../evil";')
    lu.assertEquals(malformed.version, nil)
end

function TestCatalogParsing.testVersionComparisonAndSelection()
    lu.assertEquals(catalog.compare_versions("12.5", "27.2"), true)
    lu.assertEquals(catalog.compare_versions("26.5", "26.6"), true)
    lu.assertEquals(catalog.compare_versions("27.2", "16.4"), false)
    lu.assertEquals(catalog.compare_versions("9.9", "10.0"), true)

    local selected = catalog.select_releases({
        {
            version = "27.2",
            created_at = "2026-10-29T23:47:17Z",
            product_id = "142-50405",
            title = "Command Line Tools for Xcode 27.2",
            pkg_version = "27.2.0.0.1792721147",
            pkg_url = "https://example.invalid/27.2.pkg",
            pkg_size = 71479724,
            dist_url = nil,
            is_beta = false,
        },
        {
            version = "12.5",
            created_at = "2021-04-26T17:58:37Z",
            product_id = "071-29699",
            title = "Command Line Tools for Xcode",
            pkg_version = nil,
            pkg_url = "https://example.invalid/12.5-old.pkg",
            pkg_size = 54901737,
            dist_url = nil,
            is_beta = false,
        },
        {
            version = "12.5",
            created_at = "2021-06-21T17:36:40Z",
            product_id = "071-54303",
            title = "Command Line Tools for Xcode",
            pkg_version = nil,
            pkg_url = "https://example.invalid/12.5-new.pkg",
            pkg_size = 54904673,
            dist_url = nil,
            is_beta = false,
        },
        {
            version = "15.0",
            created_at = "2023-08-22T22:29:14Z",
            product_id = "042-32697",
            title = "Command Line Tools beta 7 for Xcode",
            pkg_version = nil,
            pkg_url = "https://example.invalid/15.0-beta.pkg",
            pkg_size = 57585554,
            dist_url = nil,
            is_beta = true,
        },
    }, { include_beta = false })

    lu.assertEquals(#selected, 2)
    local first = assert(selected[1], "expected first selected release")
    local second = assert(selected[2], "expected second selected release")
    lu.assertEquals(first.version, "12.5")
    lu.assertEquals(first.product_id, "071-54303")
    lu.assertEquals(second.version, "27.2")
end

local TestOptionsAndTool = {}
TestOptionsAndTool.setUp = reset

function TestOptionsAndTool.testValidatesToolName()
    lu.assertEquals(apple_sdk.tool_name("macos"), "macos")
    lu.assertErrorMsgContains('unknown apple-sdk tool "ios" (expected macos)', apple_sdk.tool_name, "ios")
end

function TestOptionsAndTool.testDecodesAndValidatesOptions()
    local defaults = apple_sdk.options(nil)
    lu.assertEquals(defaults.catalog, catalog.DEFAULT_CATALOG_URL)
    lu.assertEquals(defaults.include_beta, false)
    lu.assertEquals(defaults.sha256, nil)

    lu.assertErrorMsgContains("must be an HTTPS URL", apple_sdk.options, { catalog = "http://insecure.invalid/cat" })
    lu.assertErrorMsgContains("64-character lowercase hex", apple_sdk.options, { sha256 = "not-a-digest" })
    lu.assertErrorMsgContains('include_beta must be "true" or "false"', apple_sdk.options, { include_beta = "yes" })
end

local TestSignatureVerification = {}
TestSignatureVerification.setUp = reset

function TestSignatureVerification.testAcceptsValidAppleSoftwareUpdateChain()
    fake.exec["pkgutil --check-signature"] = VALID_PKGUTIL_SIG
    apple_sdk.verify_pkg_signature("/tmp/CLTools_macOS_SDK-27.2.pkg")
    lu.assertEquals(#fake.commands, 1)
end

function TestSignatureVerification.testRejectsUnsignedOrNonApplePackage()
    fake.exec["pkgutil --check-signature"] = 'Package "fake.pkg":\n   Status: unsigned\n'
    lu.assertErrorMsgContains("not signed Apple Software", apple_sdk.verify_pkg_signature, "/tmp/fake.pkg")
end

function TestSignatureVerification.testRejectsWrongCertificateAuthority()
    fake.exec["pkgutil --check-signature"] = table.concat({
        'Package "fake.pkg":',
        "   Status: signed Apple Software",
        "   Certificate Chain:",
        "    1. Software Update",
        "    2. Developer ID Certification Authority",
        "    3. Apple Root CA",
        "",
    }, "\n")
    lu.assertErrorMsgContains(
        'certificate chain mismatch at position 2: expected "2. Apple Software Update Certification Authority"',
        apple_sdk.verify_pkg_signature,
        "/tmp/fake.pkg"
    )
end

function TestSignatureVerification.testRejectsPrefixSpoofedOrExtraCertificates()
    fake.exec["pkgutil --check-signature"] = VALID_PKGUTIL_SIG:gsub("1. Software Update", "1. Software Update Evil", 1)
    lu.assertErrorMsgContains(
        'certificate chain mismatch at position 1: expected "1. Software Update"',
        apple_sdk.verify_pkg_signature,
        "/tmp/spoofed.pkg"
    )

    fake.exec["pkgutil --check-signature"] = VALID_PKGUTIL_SIG .. "    4. Rogue Root CA\n"
    lu.assertErrorMsgContains(
        "certificate chain length mismatch: got 4, expected 3",
        apple_sdk.verify_pkg_signature,
        "/tmp/extra.pkg"
    )

    fake.exec["pkgutil --check-signature"] = 'Package "Status: signed Apple Software.pkg":\n   Status: unsigned\n'
    lu.assertErrorMsgContains("not signed Apple Software", apple_sdk.verify_pkg_signature, "/tmp/filename-spoof.pkg")
end

function TestSignatureVerification.testRejectsMismatchedRootFingerprint()
    fake.exec["pkgutil --check-signature"] = VALID_PKGUTIL_SIG:gsub("B0 B1", "DE AD")
    lu.assertErrorMsgContains("Apple Root CA fingerprint mismatch", apple_sdk.verify_pkg_signature, "/tmp/tampered.pkg")
end

function TestSignatureVerification.testVerifiesSizeAndRejectsNonPositiveExpectedSize()
    fake.entries["/tmp/sdk.pkg"] = { kind = "file", size = 1024 }
    apple_sdk.verify_size("/tmp/sdk.pkg", 1024)
    lu.assertErrorMsgContains("invalid advertised catalog size", apple_sdk.verify_size, "/tmp/sdk.pkg", 0)
    lu.assertErrorMsgContains("catalog advertises 2048 bytes", apple_sdk.verify_size, "/tmp/sdk.pkg", 2048)
end

function TestSignatureVerification.testVerifiesSha256WhenPinned()
    local digest = string.rep("a", 64)
    fake.exec["shasum -a 256"] = digest .. "  /tmp/sdk.pkg\n"
    lu.assertEquals(apple_sdk.verify_sha256("/tmp/sdk.pkg", digest), digest)
    lu.assertErrorMsgContains("SHA-256 mismatch", apple_sdk.verify_sha256, "/tmp/sdk.pkg", string.rep("b", 64))
end

local TestReleasesAndInstall = {}
TestReleasesAndInstall.setUp = reset

local function load_catalog_fixtures()
    fake.http_get[catalog.DEFAULT_CATALOG_URL] = { status_code = 200, body = FIXTURE_SUCATALOG }
    fake.http_get["https://swdist.apple.com/content/downloads/071-29699.English.dist"] = {
        status_code = 200,
        body = FIXTURE_DIST_12_5,
    }
    fake.http_get["https://swdist.apple.com/content/downloads/071-54303.English.dist"] = {
        status_code = 200,
        body = FIXTURE_DIST_12_5,
    }
    fake.http_get["https://swdist.apple.com/content/downloads/042-32697.English.dist"] = {
        status_code = 200,
        body = FIXTURE_DIST_BETA,
    }
    fake.http_get["https://swdist.apple.com/content/downloads/142-50405.English.dist"] = {
        status_code = 200,
        body = FIXTURE_DIST_27_2,
    }
end

function TestReleasesAndInstall.testListsReleasesOldestFirstExcludingBetas()
    load_catalog_fixtures()
    local rels = apple_sdk.releases("macos", apple_sdk.options(nil))
    lu.assertEquals(#rels, 2)
    local first = assert(rels[1], "expected first release")
    local second = assert(rels[2], "expected second release")
    lu.assertEquals(first.version, "12.5")
    lu.assertEquals(first.product_id, "071-54303")
    lu.assertEquals(second.version, "27.2")
    lu.assertEquals(second.created_at, "2026-10-29T23:47:17Z")
end

function TestReleasesAndInstall.testIncludesBetaWhenOptedIn()
    load_catalog_fixtures()
    local rels = apple_sdk.releases("macos", apple_sdk.options({ include_beta = "true" }))
    lu.assertEquals(#rels, 3)
    local beta = assert(rels[2], "expected beta release")
    lu.assertEquals(beta.version, "15.0")
end

function TestReleasesAndInstall.testRejectsNonMacos()
    RUNTIME.osType = "linux"
    lu.assertErrorMsgContains("macOS only", apple_sdk.releases, "macos", apple_sdk.options(nil))
end

function TestReleasesAndInstall.testFailsClosedOnDistFetchError()
    load_catalog_fixtures()
    fake.http_get["https://swdist.apple.com/content/downloads/142-50405.English.dist"] = {
        status_code = 503,
        body = "unavailable",
    }
    lu.assertErrorMsgContains("returned HTTP 503", apple_sdk.releases, "macos", apple_sdk.options(nil))
end

local function cleaned_targets()
    local cleaned = {}
    for i, command in ipairs(fake.commands) do
        local env = fake.envs[i]
        if command == 'rm -rf "$TARGET"' and env ~= nil and env.TARGET ~= nil then
            cleaned[env.TARGET] = true
        end
    end
    return cleaned
end

function TestReleasesAndInstall.testInstallsVerifiedSdkAndWritesReceipt()
    load_catalog_fixtures()
    local digest = string.rep("c", 64)
    local sdks_dir = "/tmp/work/expanded/Payload/Library/Developer/CommandLineTools/SDKs"
    local sdk_dir = sdks_dir .. "/MacOSX27.2.sdk"
    local install_path = "/opt/mise/installs/apple-sdk-macos/27.2"
    local stage_dir = install_path .. "/.staging.abc123"

    fake.exec["mktemp -d"] = function(command)
        if command:find(".staging.", 1, true) then
            return stage_dir .. "\n"
        end
        return "/tmp/work\n"
    end
    fake.exec["mkdir -p"] = ""
    fake.exec["shasum -a 256"] = digest .. "  /tmp/dl/CLTools_macOS_SDK-27.2.pkg\n"
    fake.exec["pkgutil --check-signature"] = VALID_PKGUTIL_SIG
    fake.exec["pkgutil --expand-full"] = function()
        fake.entries[sdks_dir] = { kind = "dir" }
        fake.entries[sdk_dir] = { kind = "dir" }
        fake.entries[sdks_dir .. "/MacOSX27.sdk"] = { kind = "dir", symlink = true }
        fake.entries[sdk_dir .. "/SDKSettings.plist"] = { kind = "file" }
        fake.listings[sdks_dir] = { sdks_dir .. "/MacOSX27.sdk", sdk_dir }
        return ""
    end
    fake.exec["plutil -extract"] = function(_, env)
        if env.KEY == "Version" then
            return "27.2\n"
        end
        error("unexpected plutil key: " .. tostring(env.KEY))
    end
    fake.exec["ditto "] = ""
    fake.exec['rm -rf "$SDK" && mv'] = ""
    fake.exec["ln -sfn"] = ""
    fake.exec['rm -rf "$TARGET"'] = ""

    local installed =
        apple_sdk.install("macos", "27.2", install_path, "/tmp/dl", apple_sdk.options({ sha256 = digest }))
    lu.assertEquals(installed.sdk_name, "MacOSX27.2.sdk")
    lu.assertEquals(installed.sdk_path, install_path .. "/MacOSX27.2.sdk")
    lu.assertEquals(installed.sdk_version, "27.2")
    lu.assertEquals(installed.pkg_sha256, digest)
    lu.assertEquals(fake.files[install_path .. "/apple-sdk.json"] ~= nil, true)

    -- Verify staging dir, work dir, and downloaded .pkg were all cleaned up.
    local cleaned = cleaned_targets()
    lu.assertEquals(cleaned["/tmp/work"], true)
    lu.assertEquals(cleaned[stage_dir], true)
    lu.assertEquals(cleaned["/tmp/dl/CLTools_macOS_SDK-27.2.pkg"], true)
end

function TestReleasesAndInstall.testCleansUpStagingAndPreservesPrimaryErrorOnFailure()
    load_catalog_fixtures()
    local digest = string.rep("c", 64)
    local sdks_dir = "/tmp/work/expanded/Payload/Library/Developer/CommandLineTools/SDKs"
    local sdk_dir = sdks_dir .. "/MacOSX27.2.sdk"
    local install_path = "/opt/mise/installs/apple-sdk-macos/27.2"
    local stage_dir = install_path .. "/.staging.fail99"

    fake.exec["mktemp -d"] = function(command)
        if command:find(".staging.", 1, true) then
            return stage_dir .. "\n"
        end
        return "/tmp/work\n"
    end
    fake.exec["mkdir -p"] = ""
    fake.exec["shasum -a 256"] = digest .. "  /tmp/dl/CLTools_macOS_SDK-27.2.pkg\n"
    fake.exec["pkgutil --check-signature"] = VALID_PKGUTIL_SIG
    fake.exec["pkgutil --expand-full"] = function()
        fake.entries[sdks_dir] = { kind = "dir" }
        fake.entries[sdk_dir] = { kind = "dir" }
        fake.listings[sdks_dir] = { sdk_dir }
        return ""
    end
    fake.exec["ditto "] = function()
        error("ditto: No space left on device")
    end
    fake.exec['rm -rf "$TARGET"'] = ""

    lu.assertErrorMsgContains(
        "ditto: No space left on device",
        apple_sdk.install,
        "macos",
        "27.2",
        install_path,
        "/tmp/dl",
        apple_sdk.options({ sha256 = digest })
    )
    local cleaned = cleaned_targets()
    lu.assertEquals(cleaned["/tmp/work"], true)
    lu.assertEquals(cleaned[stage_dir], true)
    lu.assertEquals(cleaned["/tmp/dl/CLTools_macOS_SDK-27.2.pkg"], true)
end

local TestExecEnv = {}
TestExecEnv.setUp = reset

function TestExecEnv.testExportsSdkrootFromReceipt()
    local base = "/opt/mise/installs/apple-sdk-macos/27.2"
    fake.entries[base .. "/apple-sdk.json"] = { kind = "file" }
    fake.files[base .. "/apple-sdk.json"] = '{"sdk_name":"MacOSX27.2.sdk","version":"27.2"}\n'
    fake.entries[base .. "/MacOSX27.2.sdk"] = { kind = "dir" }

    local env_vars = apple_sdk.exec_env(base)
    lu.assertEquals(env_vars, {
        { key = "SDKROOT", value = base .. "/MacOSX27.2.sdk" },
    })
end

function TestExecEnv.testErrorsWhenReceiptIsMissing()
    local base = "/opt/mise/installs/apple-sdk-macos/27.2"
    fake.entries[base] = { kind = "dir" }
    fake.entries[base .. "/MacOSX27.2.sdk"] = { kind = "dir" }
    lu.assertErrorMsgContains("missing install receipt", apple_sdk.exec_env, base)
end

function TestExecEnv.testErrorsWhenReceiptIsCorruptOrInvalid()
    local base = "/opt/mise/installs/apple-sdk-macos/27.2"
    fake.entries[base .. "/apple-sdk.json"] = { kind = "file" }
    fake.files[base .. "/apple-sdk.json"] = "not-json"
    lu.assertErrorMsgContains("corrupt install receipt", apple_sdk.exec_env, base)

    fake.files[base .. "/apple-sdk.json"] = '{"sdk_name":"../MacOSX27.2.sdk"}\n'
    lu.assertErrorMsgContains("invalid sdk_name", apple_sdk.exec_env, base)

    fake.files[base .. "/apple-sdk.json"] = '{"sdk_name":"MacOSX27.2.sdk"}\n'
    lu.assertErrorMsgContains("does not exist", apple_sdk.exec_env, base)
end

local runner = lu.LuaUnit.new()
runner:runSuiteByInstances({
    { "TestCatalogParsing", TestCatalogParsing },
    { "TestOptionsAndTool", TestOptionsAndTool },
    { "TestSignatureVerification", TestSignatureVerification },
    { "TestReleasesAndInstall", TestReleasesAndInstall },
    { "TestExecEnv", TestExecEnv },
})
os.exit(runner.result.notSuccessCount == 0 and 0 or 1)
