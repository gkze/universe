--- I/O, verification, unprivileged extraction, and environment wiring for the
--- apple-sdk mise backend plugin.
---
--- Trust model:
---   1. Catalog metadata comes from Apple's public Software Update catalog
---      (swscan.apple.com) over HTTPS.
---   2. Every downloaded .pkg is verified before extraction:
---      - Byte size matches the catalog's Size field (when advertised).
---      - Optional sha256 tool option matches shasum -a 256 (when pinned).
---      - `pkgutil --check-signature` confirms `Status: signed Apple Software`
---        and a certificate chain rooted at `Apple Root CA` through
---        `Apple Software Update Certification Authority` -> `Software Update`,
---        with the pinned Apple Root CA SHA-256 fingerprint.
---   3. `pkgutil --expand-full` unpacks the flat package without sudo and
---      without running any installer scripts; only MacOSX*.sdk is copied into
---      $MISE_TOOL_INSTALL_PATH.

local catalog = require("catalog")
local cmd = require("cmd")
local file = require("file")
local http = require("http")
local json = require("json")

local M = {}

--- Supported tool names for the apple-sdk backend.
---@type table<string, boolean>
M.TOOLS = {
    macos = true,
}

--- Apple Root CA SHA-256 fingerprint (normalized uppercase hex, no spaces).
M.APPLE_ROOT_CA_SHA256 = "B0B1730ECBC7FF4505142C49F1295E6EDA6BCAED7E2C68C5BE91B5A11001F024"

---@class AppleSdkVersion
---@field version string
---@field created_at string|nil RFC 3339 release date, for minimum_release_age

---@class AppleSdkVersionList
---@field versions AppleSdkVersion[]

---@class AppleSdkOptions
---@field catalog string HTTPS URL of the Apple Software Update catalog
---@field include_beta boolean Include beta Command Line Tools releases
---@field sha256 string|nil Optional pinned lowercase SHA-256 of the .pkg

---@class AppleSdkInstalled
---@field sdk_path string Full path to the installed MacOSX*.sdk directory
---@field sdk_name string Directory name (e.g. "MacOSX27.2.sdk")
---@field sdk_version string|nil SDK Version from SDKSettings.plist
---@field sdk_build string|nil ProductBuildVersion from SystemVersion.plist
---@field pkg_sha256 string SHA-256 of the verified .pkg

---@class AppleSdkEnvVar
---@field key string
---@field value string

--- Strips trailing whitespace (command output ends with a newline).
---@param s string
---@return string
function M.trim(s)
    return (s:gsub("%s+$", ""))
end

--- Validates a tool name and fails loudly with the known tool names.
---@param name string
---@return string
function M.tool_name(name)
    if M.TOOLS[name] then
        return name
    end
    local known = {}
    for k in pairs(M.TOOLS) do
        table.insert(known, k)
    end
    table.sort(known)
    error(string.format("unknown apple-sdk tool %q (expected %s)", tostring(name), table.concat(known, ", ")))
end

--- Reads a boolean option, which mise passes as "true" or "false".
---@param raw table
---@param name string
---@return boolean
local function flag(raw, name)
    local value = raw[name]
    if value ~= nil and value ~= "true" and value ~= "false" then
        error(string.format('%s must be "true" or "false", got %s', name, tostring(value)))
    end
    return value == "true"
end

--- Decodes tool options passed by mise and fails on malformed values.
---@param raw table|nil
---@return AppleSdkOptions
function M.options(raw)
    raw = raw or {}
    local catalog_url = raw.catalog or catalog.DEFAULT_CATALOG_URL
    if type(catalog_url) ~= "string" or not catalog_url:match("^https://") then
        error("catalog must be an HTTPS URL, got " .. tostring(raw.catalog))
    end
    local sha256 = raw.sha256
    if sha256 ~= nil then
        sha256 = tostring(sha256):lower()
        if not sha256:match("^" .. string.rep("%x", 64) .. "$") then
            error("sha256 must be a 64-character lowercase hex digest, got " .. tostring(raw.sha256))
        end
    end
    return {
        catalog = catalog_url,
        include_beta = flag(raw, "include_beta"),
        sha256 = sha256,
    }
end

--- Ensures we are running on macOS.
local function assert_macos()
    if RUNTIME.osType ~= "darwin" then
        error("the apple-sdk backend supports macOS only; this is " .. tostring(RUNTIME.osType))
    end
end

--- Queries Apple's Software Update catalog and each CLT product's .English.dist
--- to build the sorted list of installable macOS SDK releases (oldest first).
---@param tool string
---@param opts AppleSdkOptions
---@return AppleSdkRelease[]
function M.releases(tool, opts)
    M.tool_name(tool)
    assert_macos()

    local resp = http.get({ url = opts.catalog })
    if resp.status_code ~= 200 then
        error(string.format("Apple Software Update catalog %s returned HTTP %d", opts.catalog, resp.status_code))
    end

    local products = catalog.scan_clt_products(resp.body)
    ---@type AppleSdkRelease[]
    local candidates = {}
    for _, prod in ipairs(products) do
        local dist_resp = http.get({ url = prod.dist_url })
        if dist_resp.status_code ~= 200 then
            error(
                string.format(
                    "Apple Software Update distribution %s for product %s returned HTTP %d",
                    prod.dist_url,
                    prod.id,
                    dist_resp.status_code
                )
            )
        end
        local dist = catalog.parse_distribution(dist_resp.body)
        if dist.version ~= nil then
            table.insert(candidates, {
                version = dist.version,
                created_at = prod.post_date,
                product_id = prod.id,
                title = dist.title or ("Command Line Tools for Xcode " .. dist.version),
                pkg_version = dist.pkg_version,
                pkg_url = prod.sdk_pkg.url,
                pkg_size = prod.sdk_pkg.size,
                dist_url = prod.dist_url,
                is_beta = dist.is_beta,
            })
        end
    end
    return catalog.select_releases(candidates, { include_beta = opts.include_beta })
end

--- Checks whether path is an existing directory (safe when a parent is a file).
---@param path string
---@return boolean
local function is_dir(path)
    local ok, entry = pcall(file.stat, path)
    return ok and entry ~= nil and entry.is_dir
end

--- Checks whether path is an existing regular file.
---@param path string
---@return boolean
local function is_file(path)
    local ok, entry = pcall(file.stat, path)
    return ok and entry ~= nil and entry.is_file
end

local REQUIRED_CERT_CHAIN = {
    "Software Update",
    "Apple Software Update Certification Authority",
    "Apple Root CA",
}

---@class ParsedPkgutilCert
---@field index integer
---@field name string
---@field sha256 string|nil

--- Parses `pkgutil --check-signature` output structurally into its Status line
--- and ordered certificate chain with normalized SHA-256 fingerprints.
---@param output string
---@return { status: string|nil, chain: ParsedPkgutilCert[] }
local function parse_pkgutil_signature(output)
    ---@type string|nil
    local status = nil
    ---@type ParsedPkgutilCert[]
    local chain = {}
    local in_chain = false
    ---@type ParsedPkgutilCert|nil
    local current_cert = nil
    local reading_fp = false
    ---@type string[]
    local fp_chunks = {}

    local function flush_fp()
        if reading_fp and current_cert ~= nil then
            local hex = table.concat(fp_chunks):upper()
            if #hex == 64 then
                current_cert.sha256 = hex
            end
        end
        reading_fp = false
        fp_chunks = {}
    end

    for raw_line in (output .. "\n"):gmatch("([^\r\n]*)\r?\n") do
        local line_status = raw_line:match("^%s+Status:%s+(.-)%s*$")
        if line_status ~= nil and status == nil and not in_chain then
            status = line_status
        elseif raw_line:match("^%s+Certificate Chain:%s*$") ~= nil then
            in_chain = true
        elseif in_chain then
            local idx_str, cert_name = raw_line:match("^%s+(%d+)%.%s+(.-)%s*$")
            if idx_str ~= nil and cert_name ~= nil then
                flush_fp()
                local idx = tonumber(idx_str)
                if idx ~= nil then
                    current_cert = { index = idx, name = cert_name, sha256 = nil }
                    table.insert(chain, current_cert)
                end
            elseif raw_line:match("^%s+%-+%s*$") ~= nil then
                flush_fp()
            elseif raw_line:match("^%s+SHA256 Fingerprint:%s*$") ~= nil then
                flush_fp()
                if current_cert ~= nil then
                    reading_fp = true
                end
            elseif reading_fp then
                local stripped = raw_line:gsub("%s+", "")
                if stripped ~= "" and stripped:match("^%x+$") ~= nil then
                    table.insert(fp_chunks, stripped)
                else
                    flush_fp()
                end
            end
        end
    end
    flush_fp()
    return { status = status, chain = chain }
end

--- Verifies Apple's cryptographic signature on a downloaded .pkg via
--- `pkgutil --check-signature`, failing loudly on any status, chain, or root
--- fingerprint mismatch.
---@param pkg_path string
function M.verify_pkg_signature(pkg_path)
    local output = cmd.exec('pkgutil --check-signature "$PKG" 2>&1', { env = { PKG = pkg_path } })
    local parsed = parse_pkgutil_signature(output)
    if parsed.status ~= "signed Apple Software" then
        error(pkg_path .. " is not signed Apple Software: " .. M.trim(output))
    end
    if #parsed.chain ~= #REQUIRED_CERT_CHAIN then
        error(
            string.format(
                "%s certificate chain length mismatch: got %d, expected %d:\n%s",
                pkg_path,
                #parsed.chain,
                #REQUIRED_CERT_CHAIN,
                M.trim(output)
            )
        )
    end
    for i, expected_name in ipairs(REQUIRED_CERT_CHAIN) do
        local cert = parsed.chain[i]
        if cert == nil or cert.index ~= i or cert.name ~= expected_name then
            error(
                string.format(
                    '%s certificate chain mismatch at position %d: expected "%d. %s":\n%s',
                    pkg_path,
                    i,
                    i,
                    expected_name,
                    M.trim(output)
                )
            )
        end
    end
    local root_cert = parsed.chain[#REQUIRED_CERT_CHAIN]
    local root_fp = root_cert ~= nil and root_cert.sha256 or nil
    if root_fp ~= M.APPLE_ROOT_CA_SHA256 then
        error(
            string.format(
                "%s Apple Root CA fingerprint mismatch: got %s, expected %s",
                pkg_path,
                tostring(root_fp),
                M.APPLE_ROOT_CA_SHA256
            )
        )
    end
end

--- Verifies the downloaded .pkg byte size against the catalog's advertised Size.
---@param pkg_path string
---@param expected_size number|nil
function M.verify_size(pkg_path, expected_size)
    if expected_size == nil then
        return
    end
    if expected_size <= 0 then
        error(string.format("%s has invalid advertised catalog size %s", pkg_path, tostring(expected_size)))
    end
    local stat = file.stat(pkg_path)
    if stat == nil or stat.size ~= expected_size then
        error(
            string.format(
                "%s is %s bytes; Apple's catalog advertises %d bytes",
                pkg_path,
                tostring(stat and stat.size),
                expected_size
            )
        )
    end
end

--- Computes the SHA-256 of pkg_path via `shasum -a 256` and, when expected is
--- provided, verifies it matches (failing loudly on mismatch).
---@param pkg_path string
---@param expected string|nil
---@return string
function M.verify_sha256(pkg_path, expected)
    local output = cmd.exec('shasum -a 256 "$PKG"', { env = { PKG = pkg_path } })
    local actual = output:match("^(%x+)")
    if actual == nil or #actual ~= 64 then
        error("could not compute SHA-256 for " .. pkg_path .. ": " .. M.trim(output))
    end
    actual = actual:lower()
    if expected ~= nil and actual ~= expected:lower() then
        error(string.format("%s SHA-256 mismatch: got %s, expected %s", pkg_path, actual, expected:lower()))
    end
    return actual
end

--- Finds the concrete (non-symlink) MacOSX*.sdk directory inside an SDKs dir.
---@param sdks_dir string
---@return string|nil path
---@return string|nil name
local function find_sdk_in_dir(sdks_dir)
    if not is_dir(sdks_dir) then
        return nil, nil
    end
    local entries = file.list(sdks_dir)
    table.sort(entries)
    ---@type string|nil
    local fallback_path = nil
    ---@type string|nil
    local fallback_name = nil
    for _, entry in ipairs(entries) do
        local name = entry:match("([^/]+)$")
        if name ~= nil and name:match("^MacOSX.*%.sdk$") then
            local st = file.stat(entry)
            if st ~= nil and st.is_dir and not st.is_symlink then
                return entry, name
            end
            if st ~= nil and st.is_dir and fallback_path == nil then
                fallback_path = entry
                fallback_name = name
            end
        end
    end
    return fallback_path, fallback_name
end

--- Unpacks a signed Apple SDK .pkg into expand_dir (without sudo and without
--- running installer scripts) and locates the extracted MacOSX*.sdk directory.
---@param pkg_path string
---@param expand_dir string
---@return { path: string, name: string }
function M.unpack_sdk(pkg_path, expand_dir)
    cmd.exec('pkgutil --expand-full "$PKG" "$DIR"', { env = { PKG = pkg_path, DIR = expand_dir } })
    local rel_sdks = "Payload/Library/Developer/CommandLineTools/SDKs"
    local direct_path, direct_name = find_sdk_in_dir(expand_dir .. "/" .. rel_sdks)
    if direct_path ~= nil and direct_name ~= nil then
        return { path = direct_path, name = direct_name }
    end
    -- Product archives unpack into one subdirectory per component .pkg.
    local components = file.list(expand_dir)
    table.sort(components)
    for _, component in ipairs(components) do
        if is_dir(component) then
            local comp_path, comp_name = find_sdk_in_dir(component .. "/" .. rel_sdks)
            if comp_path ~= nil and comp_name ~= nil then
                return { path = comp_path, name = comp_name }
            end
        end
    end
    error(pkg_path .. " contains no MacOSX*.sdk under Library/Developer/CommandLineTools/SDKs")
end

--- Reads one string key from a plist file via plutil, returning nil when absent.
---@param plist_path string
---@param key string
---@return string|nil
local function read_plist_string(plist_path, key)
    if not is_file(plist_path) then
        return nil
    end
    local ok, out = pcall(cmd.exec, 'plutil -extract "$KEY" raw -o - "$PLIST"', {
        env = { KEY = key, PLIST = plist_path },
    })
    if not ok then
        return nil
    end
    return M.trim(out)
end

--- Reads SDK Version and optional ProductBuildVersion from an unpacked SDK.
---@param sdk_path string
---@return { version: string|nil, build: string|nil }
function M.read_sdk_metadata(sdk_path)
    return {
        version = read_plist_string(sdk_path .. "/SDKSettings.plist", "Version"),
        build = read_plist_string(
            sdk_path .. "/System/Library/CoreServices/SystemVersion.plist",
            "ProductBuildVersion"
        ),
    }
end

--- Atomically writes bytes to path via a sibling temp file and rename
--- (mise's `file` module has no `file.write`).
---@param path string
---@param bytes string
function M.write_file(path, bytes)
    local tmp = path .. ".tmp"
    local handle, open_err = io.open(tmp, "wb")
    if handle == nil then
        error(string.format("cannot write %s: %s", tmp, tostring(open_err)))
    end
    local write_ok, write_err = handle:write(bytes)
    local close_ok, close_err = handle:close()
    if not write_ok or not close_ok then
        os.remove(tmp)
        error(string.format("failed writing %s: %s", tmp, tostring(write_err or close_err)))
    end
    local rename_ok, rename_err = os.rename(tmp, path)
    if not rename_ok then
        os.remove(tmp)
        error(string.format("failed renaming %s to %s: %s", tmp, path, tostring(rename_err)))
    end
end

--- Path of the install receipt written inside install_path.
---@param install_path string
---@return string
function M.receipt_path(install_path)
    return install_path .. "/apple-sdk.json"
end

--- Downloads, verifies, and installs the requested macOS SDK version into
--- install_path without sudo.
---@param tool string
---@param version string
---@param install_path string
---@param download_path string
---@param opts AppleSdkOptions
---@return AppleSdkInstalled
function M.install(tool, version, install_path, download_path, opts)
    local releases = M.releases(tool, opts)
    ---@type AppleSdkRelease|nil
    local target_release = nil
    for _, rel in ipairs(releases) do
        if rel.version == version then
            target_release = rel
            break
        end
    end
    if target_release == nil then
        error(string.format("apple-sdk:%s version %s was not found in Apple's Software Update catalog", tool, version))
    end

    local work = M.trim(cmd.exec("mktemp -d"))
    ---@type string|nil
    local pkg_path = nil
    ---@type string|nil
    local stage_dir = nil
    ---@type AppleSdkInstalled
    local installed
    local ok, err = pcall(function()
        cmd.exec('mkdir -p "$DIR"', { env = { DIR = download_path } })
        pkg_path = download_path .. "/CLTools_macOS_SDK-" .. version .. ".pkg"
        print("downloading " .. target_release.pkg_url)
        http.download_file({ url = target_release.pkg_url }, pkg_path)

        M.verify_size(pkg_path, target_release.pkg_size)
        local pkg_sha256 = M.verify_sha256(pkg_path, opts.sha256)
        M.verify_pkg_signature(pkg_path)

        local unpacked = M.unpack_sdk(pkg_path, work .. "/expanded")
        local meta = M.read_sdk_metadata(unpacked.path)
        local dest_sdk = install_path .. "/" .. unpacked.name

        -- Stage on the same filesystem as install_path before moving into place
        -- so an interrupted copy never leaves a half-populated MacOSX*.sdk dir.
        cmd.exec('mkdir -p "$DEST"', { env = { DEST = install_path } })
        stage_dir = M.trim(cmd.exec('mktemp -d "$DEST/.staging.XXXXXX"', { env = { DEST = install_path } }))
        local staged_sdk = stage_dir .. "/" .. unpacked.name
        cmd.exec('ditto "$SRC" "$STAGED"', {
            env = { SRC = unpacked.path, STAGED = staged_sdk },
        })
        cmd.exec('rm -rf "$SDK" && mv "$STAGED" "$SDK"', {
            env = { STAGED = staged_sdk, SDK = dest_sdk },
        })
        if unpacked.name ~= "MacOSX.sdk" then
            cmd.exec('ln -sfn "$NAME" "$LINK"', {
                env = { NAME = unpacked.name, LINK = install_path .. "/MacOSX.sdk" },
            })
        end

        local receipt = json.encode({
            tool = tool,
            version = version,
            product_id = target_release.product_id,
            pkg_version = target_release.pkg_version,
            pkg_url = target_release.pkg_url,
            pkg_sha256 = pkg_sha256,
            sdk_name = unpacked.name,
            sdk_version = meta.version,
            sdk_build = meta.build,
        })
        M.write_file(M.receipt_path(install_path), receipt .. "\n")

        installed = {
            sdk_path = dest_sdk,
            sdk_name = unpacked.name,
            sdk_version = meta.version,
            sdk_build = meta.build,
            pkg_sha256 = pkg_sha256,
        }
    end)

    local stderr = io.stderr
    local cleanup_targets = { work }
    if stage_dir ~= nil then
        table.insert(cleanup_targets, stage_dir)
    end
    if pkg_path ~= nil then
        table.insert(cleanup_targets, pkg_path)
    end
    for _, target in ipairs(cleanup_targets) do
        local rm_ok, rm_err = pcall(cmd.exec, 'rm -rf "$TARGET"', { env = { TARGET = target } })
        if not rm_ok then
            stderr:write(string.format("warning: failed to remove scratch path %s: %s\n", target, tostring(rm_err)))
        end
    end
    if not ok then
        error(err)
    end
    return installed
end

--- Resolves the installed MacOSX*.sdk directory from the install receipt,
--- failing closed when the receipt is missing, malformed, or points outside
--- install_path.
---@param install_path string
---@return string
function M.sdk_root(install_path)
    local receipt_file = M.receipt_path(install_path)
    if not is_file(receipt_file) then
        error("missing install receipt " .. receipt_file .. " (reinstall the apple-sdk tool)")
    end
    local read_ok, raw = pcall(file.read, receipt_file)
    if not read_ok or type(raw) ~= "string" then
        error(string.format("cannot read install receipt %s: %s", receipt_file, tostring(raw)))
    end
    local decoded_ok, data = pcall(json.decode, raw)
    if not decoded_ok or type(data) ~= "table" then
        error(string.format("corrupt install receipt %s: %s", receipt_file, tostring(data)))
    end
    local sdk_name = data.sdk_name
    if
        type(sdk_name) ~= "string"
        or not sdk_name:match("^MacOSX[^/]*%.sdk$")
        or sdk_name:find("..", 1, true) ~= nil
    then
        error(string.format("invalid sdk_name %q in install receipt %s", tostring(sdk_name), receipt_file))
    end
    local candidate = install_path .. "/" .. sdk_name
    if not is_dir(candidate) then
        error(string.format("installed SDK directory %s referenced by %s does not exist", candidate, receipt_file))
    end
    return candidate
end

--- Returns the environment variables exported by BackendExecEnv.
---@param install_path string
---@return EnvKey[]
function M.exec_env(install_path)
    return {
        { key = "SDKROOT", value = M.sdk_root(install_path) },
    }
end

return M
