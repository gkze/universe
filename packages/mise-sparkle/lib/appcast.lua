--- Sparkle appcasts as data: parsing a feed into releases, naming them as mise
--- versions, dating them for mise's minimum release age, and choosing the ones
--- a Mac can install. Pure: no I/O, so tests feed it strings.
---
--- An appcast is RSS 2.0 with Sparkle's namespace
--- (https://sparkle-project.org/documentation/publishing/). Each <item> is a
--- release; its <enclosure> is the archive. Sparkle 1 put the version on the
--- enclosure's attributes, Sparkle 2 in child elements, so both are read.
--- distilled.xml (vendored, see lib/distilled) parses it; names stay verbatim,
--- so "sparkle:version" is a plain key and attributes are "@_<name>".

local xml = require("distilled.xml")

local M = {}

---@class SparkleRelease
---@field version string The mise version: "<short>-<build>", or the build alone
---@field build string sparkle:version, the bundle's CFBundleVersion
---@field short string|nil sparkle:shortVersionString, CFBundleShortVersionString
---@field url string The archive's download URL
---@field length integer|nil The archive's size in bytes, when the feed gives it
---@field ed_signature string|nil Base64 Ed25519 signature of the archive
---@field created_at string|nil pubDate as RFC 3339, when it parses
---@field minimum_system string|nil sparkle:minimumSystemVersion
---@field maximum_system string|nil sparkle:maximumSystemVersion
---@field hardware string[] sparkle:hardwareRequirements (such as "arm64")
---@field channel string|nil sparkle:channel; nil is the default channel

---@class SparklePlatform
---@field arch string RUNTIME.archType ("arm64" or "amd64")
---@field macos string The running macOS version, such as "15.4"
---@field channel string|nil The extra channel to include, or nil for default only

local MONTHS = {
    Jan = 1,
    Feb = 2,
    Mar = 3,
    Apr = 4,
    May = 5,
    Jun = 6,
    Jul = 7,
    Aug = 8,
    Sep = 9,
    Oct = 10,
    Nov = 11,
    Dec = 12,
}

--- RFC 822 zone names that are UTC; other named zones are ambiguous and leave
--- the release undated.
---@type table<string, boolean|nil>
local UTC_ZONES = { GMT = true, UTC = true, UT = true, Z = true }

--- Sparkle's hardware requirement names for mise's RUNTIME.archType values.
local HARDWARE = { arm64 = "arm64", amd64 = "x86_64" }

---@param value any
---@return any[]
local function list(value)
    if value == nil then
        return {}
    end
    if type(value) == "table" and value[1] ~= nil then
        return value
    end
    return { value }
end

--- The text of an element that may carry attributes (then it is a table).
---@param value any
---@return string|nil
local function text(value)
    if type(value) == "table" then
        value = value["#text"]
    end
    if type(value) ~= "string" then
        return nil
    end
    local trimmed = value:match("^%s*(.-)%s*$")
    if trimmed == "" then
        return nil
    end
    return trimmed
end

--- Converts an RFC 822 date (RSS pubDate), such as
--- "Tue, 10 Nov 2026 22:36:36 +0000", to RFC 3339. Returns nil for anything
--- else, which mise treats as undated.
---@param value string|nil
---@return string|nil
function M.rfc3339(value)
    if value == nil then
        return nil
    end
    local day, month, year, clock, zone = value:match("^%a*,?%s*(%d%d?)%s+(%a%a%a)%s+(%d%d%d%d)%s+([%d:]+)%s*(%S*)$")
    local month_number = MONTHS[month or ""]
    if day == nil or month_number == nil or clock == nil or zone == nil then
        return nil
    end
    local hour, minute, second = clock:match("^(%d%d?):(%d%d):(%d%d)$")
    if hour == nil then
        hour, minute = clock:match("^(%d%d?):(%d%d)$")
        second = "00"
    end
    if hour == nil or minute == nil or second == nil then
        return nil
    end
    local offset
    if zone == "" or UTC_ZONES[zone] ~= nil then
        offset = "Z"
    else
        local sign, hh, mm = zone:match("^([+-])(%d%d)(%d%d)$")
        if sign == nil then
            return nil
        end
        offset = sign .. hh .. ":" .. mm
    end
    return string.format(
        "%s-%02d-%02dT%02d:%s:%s%s",
        year,
        month_number,
        tonumber(day),
        tonumber(hour),
        minute,
        second,
        offset
    )
end

--- Compares dotted versions ("1.62", "2124", "15.0.1") segment by segment,
--- numerically where both segments are numbers, else as text. A missing
--- segment counts as 0, so "15" equals "15.0".
---@param a string
---@param b string
---@return integer order -1, 0 or 1
function M.compare(a, b)
    ---@type string[], string[]
    local left, right = {}, {}
    for segment in a:gmatch("[^.]+") do
        table.insert(left, segment)
    end
    for segment in b:gmatch("[^.]+") do
        table.insert(right, segment)
    end
    for i = 1, math.max(#left, #right) do
        local x, y = left[i] or "0", right[i] or "0"
        ---@type number|nil, number|nil
        local nx, ny = tonumber(x), tonumber(y)
        if nx ~= nil and ny ~= nil then
            if nx ~= ny then
                return nx < ny and -1 or 1
            end
        elseif x ~= y then
            return x < y and -1 or 1
        end
    end
    return 0
end

--- The mise version for a release: "<short>-<build>" (Sparkle feeds often
--- reuse one short version across builds), or the build when there is no
--- distinct short version.
---@param short string|nil
---@param build string
---@return string
function M.version(short, build)
    if short == nil or short == build then
        return build
    end
    return short .. "-" .. build
end

--- Break build ties by distinct short version, with build-only releases first.
---@param build_a string
---@param short_a string|nil
---@param build_b string
---@param short_b string|nil
---@return integer
function M.compare_release(build_a, short_a, build_b, short_b)
    local order = M.compare(build_a, build_b)
    if order ~= 0 then
        return order
    end
    if short_a == nil or short_a == build_a then
        return (short_b == nil or short_b == build_b) and 0 or -1
    end
    if short_b == nil or short_b == build_b then
        return 1
    end
    return M.compare(short_a, short_b)
end

--- The macOS enclosure of an item: Sparkle feeds that serve several platforms
--- mark the others with sparkle:os.
---@param item table
---@return table|nil
local function mac_enclosure(item)
    for _, enclosure in ipairs(list(item.enclosure)) do
        if type(enclosure) == "table" then
            local os_name = enclosure["@_sparkle:os"]
            if os_name == nil or os_name == "macos" then
                return enclosure
            end
        end
    end
    return nil
end

---@param item table
---@return SparkleRelease|nil
local function release(item)
    local enclosure = mac_enclosure(item)
    if enclosure == nil then
        return nil -- informational items and other platforms' builds have none
    end
    local url = text(enclosure["@_url"])
    local build = text(item["sparkle:version"]) or text(enclosure["@_sparkle:version"])
    if url == nil or build == nil then
        error("appcast item has an enclosure without a URL or sparkle:version")
    end
    if not url:match("^https://") then
        error("appcast enclosure URL must use HTTPS: " .. url)
    end
    local short = text(item["sparkle:shortVersionString"]) or text(enclosure["@_sparkle:shortVersionString"])
    local hardware = {}
    for requirement in (text(item["sparkle:hardwareRequirements"]) or ""):gmatch("[^,%s]+") do
        table.insert(hardware, requirement)
    end
    return {
        version = M.version(short, build),
        build = build,
        short = short,
        url = url,
        length = tonumber(text(enclosure["@_length"]) or ""),
        ed_signature = text(enclosure["@_sparkle:edSignature"]),
        created_at = M.rfc3339(text(item.pubDate)),
        minimum_system = text(item["sparkle:minimumSystemVersion"]),
        maximum_system = text(item["sparkle:maximumSystemVersion"]),
        hardware = hardware,
        channel = text(item["sparkle:channel"]),
    }
end

--- Parses an appcast into its releases, in feed order. Raises on a body that is
--- not an RSS feed, so a changed URL or an error page fails loudly.
---@param body string
---@return SparkleRelease[]
function M.parse(body)
    local doc, err = xml.decode(body)
    if doc == nil then
        error("appcast is not valid XML: " .. tostring(err))
    end
    local channel = type(doc.rss) == "table" and doc.rss.channel or nil
    if type(channel) ~= "table" then
        error("appcast has no <rss><channel>")
    end
    local releases = {}
    for _, item in ipairs(list(channel.item)) do
        if type(item) == "table" then
            local parsed = release(item)
            if parsed ~= nil then
                table.insert(releases, parsed)
            end
        end
    end
    return releases
end

--- Whether this Mac can install a release: its channel, macOS version range and
--- hardware requirements.
---@param r SparkleRelease
---@param platform SparklePlatform
---@return boolean
function M.installable(r, platform)
    if r.channel ~= nil and r.channel ~= platform.channel then
        return false
    end
    if r.minimum_system ~= nil and M.compare(platform.macos, r.minimum_system) < 0 then
        return false
    end
    if r.maximum_system ~= nil and M.compare(platform.macos, r.maximum_system) > 0 then
        return false
    end
    for _, requirement in ipairs(r.hardware) do
        if requirement == "arm64" or requirement == "x86_64" then
            if HARDWARE[platform.arch] ~= requirement then
                return false
            end
        end
    end
    return true
end

--- The releases this Mac can install, oldest first (by build), one for each
--- version.
---@param releases SparkleRelease[]
---@param platform SparklePlatform
---@return SparkleRelease[]
function M.select(releases, platform)
    local chosen, seen = {}, {}
    for _, r in ipairs(releases) do
        if not seen[r.version] and M.installable(r, platform) then
            seen[r.version] = true
            table.insert(chosen, r)
        end
    end
    table.sort(chosen, function(a, b)
        local order = M.compare_release(a.build, a.short, b.build, b.short)
        if order == 0 then
            return a.version < b.version
        end
        return order < 0
    end)
    return chosen
end

return M
