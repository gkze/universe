--- Pure logic for Apple's public Software Update catalog (swscan.apple.com) and
--- Command Line Tools for Xcode distribution files (.English.dist).
---
--- No I/O, no network, no subprocesses: everything here takes strings and
--- tables and returns structured data so LuaUnit tests can exercise every
--- branch with fixture data.

local M = {}

--- Apple's public merged Software Update catalog covering macOS 27 down through
--- legacy releases (holds Command Line Tools for Xcode 12.x through 27.x).
M.DEFAULT_CATALOG_URL = "https://swscan.apple.com/content/catalogs/others/"
    .. "index-27-26-15-14-13-12-10.16-10.15-10.14-10.13-10.12-10.11-10.10-10.9"
    .. "-mountainlion-lion-snowleopard-leopard.merged-1.sucatalog"

---@class AppleCatalogPackage
---@field url string HTTPS URL of the .pkg on swcdn.apple.com
---@field size number|nil Positive byte size advertised by the catalog

---@class AppleCatalogProduct
---@field id string Software Update product ID (e.g. "142-50405")
---@field post_date string|nil RFC 3339 PostDate from the catalog
---@field dist_url string English distribution (.dist) HTTPS URL
---@field sdk_pkg AppleCatalogPackage Primary macOS SDK package (CLTools_macOSNMOS_SDK.pkg)

---@class AppleDistMetadata
---@field title string|nil SU_TITLE (e.g. "Command Line Tools for Xcode 27.2")
---@field version string|nil SU_VERS (e.g. "27.2")
---@field pkg_version string|nil Component pkg-ref version (e.g. "27.2.0.0.1792721147")
---@field is_beta boolean True when SU_TITLE indicates a beta release

---@class AppleSdkRelease
---@field version string Release version exposed to mise (e.g. "27.2")
---@field created_at string|nil RFC 3339 PostDate for mise minimum_release_age
---@field product_id string Software Update product ID (e.g. "142-50405")
---@field title string Human-readable title from SU_TITLE
---@field pkg_version string|nil Component pkg-ref version from .dist
---@field pkg_url string HTTPS URL of the SDK .pkg
---@field pkg_size number|nil Expected byte size of the .pkg
---@field dist_url string|nil English .dist URL
---@field is_beta boolean Whether the release is a beta

---@class AppleSdkSelectOpts
---@field include_beta boolean

local XML_ENTITIES = {
    amp = "&",
    lt = "<",
    gt = ">",
    quot = '"',
    apos = "'",
}

--- Unescapes standard XML entities in plist text content.
---@param s string
---@return string
function M.unescape_xml(s)
    return (s:gsub("&(%a+);", XML_ENTITIES))
end

--- Skips ASCII whitespace starting at pos and returns the next index.
---@param xml string
---@param pos integer
---@return integer
local function skip_ws(xml, pos)
    local _, stop = xml:find("^[ \t\r\n]*", pos)
    if stop == nil then
        return pos
    end
    return stop + 1
end

--- Reads the body of a simple <tag>...</tag> element starting after <tag>.
---@param xml string
---@param pos integer
---@param tag string
---@return string
---@return integer
local function read_simple_tag(xml, pos, tag)
    local close_tag = "</" .. tag .. ">"
    local close_start, close_end = xml:find(close_tag, pos, true)
    if close_start == nil or close_end == nil then
        error("malformed plist: missing " .. close_tag)
    end
    return xml:sub(pos, close_start - 1), close_end + 1
end

---@type fun(xml: string, pos: integer): any, integer
local parse_value

--- Parses the contents of a <dict>...</dict> starting after <dict>.
---@param xml string
---@param pos integer
---@return table<string, any>
---@return integer
local function parse_dict(xml, pos)
    local result = {}
    local cur = skip_ws(xml, pos)
    while true do
        if xml:sub(cur, cur + 6) == "</dict>" then
            return result, cur + 7
        end
        if xml:sub(cur, cur + 4) ~= "<key>" then
            error("malformed plist dict: expected <key> or </dict> at byte " .. tostring(cur))
        end
        local key, after_key = read_simple_tag(xml, cur + 5, "key")
        local val, after_val = parse_value(xml, after_key)
        result[M.unescape_xml(key)] = val
        cur = skip_ws(xml, after_val)
    end
end

--- Parses the contents of an <array>...</array> starting after <array>.
---@param xml string
---@param pos integer
---@return any[]
---@return integer
local function parse_array(xml, pos)
    local result = {}
    local cur = skip_ws(xml, pos)
    while true do
        if xml:sub(cur, cur + 7) == "</array>" then
            return result, cur + 8
        end
        local val, after_val = parse_value(xml, cur)
        table.insert(result, val)
        cur = skip_ws(xml, after_val)
    end
end

--- Parses one XML plist value starting at pos (after skipping whitespace).
---@param xml string
---@param pos integer
---@return any
---@return integer
parse_value = function(xml, pos)
    local cur = skip_ws(xml, pos)
    local tag_start, tag_end, tag, self_close = xml:find("^<([%a]+)%s*(/?)>", cur)
    if tag_start == nil or tag_end == nil or tag == nil then
        error("malformed plist: expected tag at byte " .. tostring(cur))
    end
    local next_pos = tag_end + 1
    if self_close == "/" then
        if tag == "true" then
            return true, next_pos
        end
        if tag == "false" then
            return false, next_pos
        end
        if tag == "dict" or tag == "array" then
            return {}, next_pos
        end
        return "", next_pos
    end
    if tag == "dict" then
        return parse_dict(xml, next_pos)
    end
    if tag == "array" then
        return parse_array(xml, next_pos)
    end
    local raw, after_tag = read_simple_tag(xml, next_pos, tag)
    if tag == "integer" or tag == "real" then
        local num = tonumber(raw)
        if num == nil then
            error("malformed plist: invalid <" .. tag .. "> value " .. raw)
        end
        return num, after_tag
    end
    if tag == "string" or tag == "date" or tag == "data" then
        return M.unescape_xml(raw), after_tag
    end
    error("malformed plist: unsupported tag <" .. tag .. ">")
end

--- Parses an XML plist value fragment starting at pos (exposed for unit tests).
---@param xml string
---@param pos integer|nil
---@return any
---@return integer
function M.parse_plist_value(xml, pos)
    return parse_value(xml, pos or 1)
end

--- Finds the end index (inclusive) of the <dict>...</dict> starting at open_pos
--- by tracking nested <dict> and </dict> tags. Fast on multi-megabyte catalogs.
---@param xml string
---@param open_pos integer Index of '<' in "<dict>"
---@return integer
local function find_dict_end(xml, open_pos)
    local depth = 0
    local cur = open_pos
    while true do
        local tag_start, tag_end, slash, self_close = xml:find("<(/?)dict%s*(/?)>", cur)
        if tag_start == nil or tag_end == nil then
            error("malformed plist: unterminated <dict> starting at byte " .. tostring(open_pos))
        end
        if self_close == "/" then
            if depth == 0 then
                return tag_end
            end
        elseif slash == "/" then
            depth = depth - 1
            if depth == 0 then
                return tag_end
            end
        else
            depth = depth + 1
        end
        cur = tag_end + 1
    end
end

--- Threshold distinguishing full legacy CLTools_macOS_SDK.pkg packages (~50+
--- MB) from modern ~40 KB compatibility stubs shipped alongside
--- CLTools_macOSNMOS_SDK.pkg.
local MIN_FULL_SDK_PKG_BYTES = 1000000

--- Builds an AppleCatalogPackage from a parsed plist package entry, rejecting
--- non-HTTPS URLs and non-positive advertised sizes.
---@param entry table
---@return AppleCatalogPackage|nil
local function to_catalog_package(entry)
    if type(entry) ~= "table" or type(entry.URL) ~= "string" or not entry.URL:match("^https://") then
        return nil
    end
    local size = nil
    if entry.Size ~= nil then
        if type(entry.Size) ~= "number" or entry.Size <= 0 then
            return nil
        end
        size = entry.Size
    end
    return { url = entry.URL, size = size }
end

--- Extracts the primary macOS SDK package (CLTools_macOSNMOS_SDK.pkg, or a
--- non-stub CLTools_macOS_SDK.pkg) and HTTPS English .dist URL from a parsed
--- product dict.
---@param product_id string
---@param prod table
---@return AppleCatalogProduct|nil
local function extract_clt_product(product_id, prod)
    local packages = prod.Packages
    if type(packages) ~= "table" then
        return nil
    end
    ---@type AppleCatalogPackage|nil
    local nmos = nil
    ---@type AppleCatalogPackage|nil
    local generic_sdk = nil
    for _, raw_pkg in ipairs(packages) do
        local pkg = to_catalog_package(raw_pkg)
        if pkg ~= nil then
            if pkg.url:find("/CLTools_macOSNMOS_SDK%.pkg$") then
                nmos = pkg
            elseif pkg.url:find("/CLTools_macOS_SDK%.pkg$") then
                generic_sdk = pkg
            end
        end
    end
    local sdk_pkg = nmos
    if
        sdk_pkg == nil
        and generic_sdk ~= nil
        and (generic_sdk.size == nil or generic_sdk.size > MIN_FULL_SDK_PKG_BYTES)
    then
        sdk_pkg = generic_sdk
    end
    if sdk_pkg == nil then
        return nil
    end
    local dist_url = nil
    if type(prod.Distributions) == "table" and type(prod.Distributions.English) == "string" then
        if prod.Distributions.English:match("^https://") then
            dist_url = prod.Distributions.English
        end
    end
    if dist_url == nil then
        return nil
    end
    local post_date = type(prod.PostDate) == "string" and prod.PostDate or nil
    return {
        id = product_id,
        post_date = post_date,
        dist_url = dist_url,
        sdk_pkg = sdk_pkg,
    }
end

--- Scans an Apple Software Update XML plist catalog (.sucatalog) for Command
--- Line Tools for Xcode products containing macOS SDK packages. Skips
--- non-CLTools products without full plist parsing so a 7+ MB catalog scans in
--- milliseconds.
---@param xml string
---@return AppleCatalogProduct[]
function M.scan_clt_products(xml)
    local _, products_key_end = xml:find("<key>Products</key>", 1, true)
    if products_key_end == nil then
        error("invalid Software Update catalog: missing <key>Products</key>")
    end
    local dict_pos = skip_ws(xml, products_key_end + 1)
    if xml:find("^<dict%s*/>", dict_pos) ~= nil then
        return {}
    end
    local dict_start, dict_tag_end = xml:find("^<dict>", dict_pos)
    if dict_start == nil or dict_tag_end == nil then
        error("invalid Software Update catalog: missing Products <dict>")
    end
    local products_end = find_dict_end(xml, dict_start)
    local products = {}
    local cur = skip_ws(xml, dict_tag_end + 1)

    while cur < products_end do
        if xml:sub(cur, cur + 6) == "</dict>" then
            break
        end
        if xml:sub(cur, cur + 4) ~= "<key>" then
            error("invalid Software Update catalog: expected product <key> at byte " .. tostring(cur))
        end
        local product_id, after_key = read_simple_tag(xml, cur + 5, "key")
        local val_start = skip_ws(xml, after_key)
        if xml:sub(val_start, val_start + 5) ~= "<dict>" then
            error("invalid Software Update catalog: expected product <dict> for " .. product_id)
        end
        local val_end = find_dict_end(xml, val_start)
        local block = xml:sub(val_start, val_end)
        if block:find("CLTools_", 1, true) ~= nil then
            local parsed = M.parse_plist_value(block, 1)
            if type(parsed) == "table" then
                local clt = extract_clt_product(M.unescape_xml(product_id), parsed)
                if clt ~= nil then
                    table.insert(products, clt)
                end
            end
        end
        cur = skip_ws(xml, val_end + 1)
    end

    return products
end

--- Extracts a pkg-ref version attribute for a given package identifier from a
--- .dist XML string.
---@param dist_xml string
---@param pkg_id string
---@return string|nil
local function match_pkg_ref_version(dist_xml, pkg_id)
    local escaped = pkg_id:gsub("%.", "%%.")
    local version = dist_xml:match('<pkg%-ref[^>]+id="' .. escaped .. '"[^>]+version="([^"]+)"')
    if version ~= nil then
        return version
    end
    return dist_xml:match('<pkg%-ref[^>]+version="([^"]+)"[^>]+id="' .. escaped .. '"')
end

--- Parses SU_TITLE, SU_VERS, and component pkg-ref version from an Apple
--- Software Update .English.dist file.
---@param dist_xml string
---@return AppleDistMetadata
function M.parse_distribution(dist_xml)
    local title = dist_xml:match('"SU_TITLE"%s*=%s*"([^"]+)"')
    local version = dist_xml:match('"SU_VERS"%s*=%s*"([^"]+)"')
    local pkg_version = match_pkg_ref_version(dist_xml, "com.apple.pkg.CLTools_SDK_macOS_NMOS")
        or match_pkg_ref_version(dist_xml, "com.apple.pkg.CLTools_macOS_SDK")
        or match_pkg_ref_version(dist_xml, "com.apple.pkg.CLTools_Executables")
    if version == nil and title ~= nil then
        version = title:match("Xcode%s+(%d+%.%d+[%d%.]*)")
    end
    if version ~= nil and not version:match("^%d+[%d%.]*$") then
        version = nil
    end
    local is_beta = title ~= nil and title:lower():find("beta", 1, true) ~= nil
    return {
        title = title,
        version = version,
        pkg_version = pkg_version,
        is_beta = is_beta,
    }
end

--- Splits a dot-separated version string into numeric segments (falling back to
--- 0 for non-numeric tokens).
---@param v string
---@return integer[]
local function version_parts(v)
    local parts = {}
    for segment in v:gmatch("[^%.]+") do
        table.insert(parts, tonumber(segment) or 0)
    end
    return parts
end

--- Compares two version strings numerically by dot-separated component.
--- Returns true when a < b.
---@param a string
---@param b string
---@return boolean
function M.compare_versions(a, b)
    local pa = version_parts(a)
    local pb = version_parts(b)
    local len = math.max(#pa, #pb)
    for i = 1, len do
        local va = pa[i] or 0
        local vb = pb[i] or 0
        if va ~= vb then
            return va < vb
        end
    end
    return a < b
end

--- Returns true when candidate `a` should supersede existing release `b` for
--- the same version number (newer PostDate wins, then higher pkg_version, then
--- product_id).
---@param a AppleSdkRelease
---@param b AppleSdkRelease
---@return boolean
local function is_newer_duplicate(a, b)
    local da = a.created_at or ""
    local db = b.created_at or ""
    if da ~= db then
        return da > db
    end
    local pva = a.pkg_version or ""
    local pvb = b.pkg_version or ""
    if pva ~= pvb then
        return M.compare_versions(pvb, pva)
    end
    return a.product_id > b.product_id
end

--- Filters beta releases (unless opts.include_beta), deduplicates by version
--- keeping the newest catalog product, and sorts oldest-first for mise.
---@param candidates AppleSdkRelease[]
---@param opts AppleSdkSelectOpts
---@return AppleSdkRelease[]
function M.select_releases(candidates, opts)
    ---@type table<string, AppleSdkRelease>
    local by_version = {}
    for _, rel in ipairs(candidates) do
        if opts.include_beta or not rel.is_beta then
            local existing = by_version[rel.version]
            if existing == nil or is_newer_duplicate(rel, existing) then
                by_version[rel.version] = rel
            end
        end
    end
    local releases = {}
    for _, rel in pairs(by_version) do
        table.insert(releases, rel)
    end
    table.sort(releases, function(a, b)
        return M.compare_versions(a.version, b.version)
    end)
    return releases
end

return M
