local sparkle = require("sparkle")

--- Lists the feed's releases this Mac can install, oldest first, dated by their
--- pubDate so mise's minimum_release_age applies.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx BackendListVersionsCtx
---@return SparkleVersionList
---@diagnostic disable-next-line: unused
function PLUGIN:BackendListVersions(ctx)
    local versions = {}
    for _, release in ipairs(sparkle.releases(sparkle.options(ctx.options))) do
        table.insert(versions, { version = release.version, created_at = release.created_at })
    end
    if #versions == 0 then
        error("sparkle:" .. ctx.tool .. ": the appcast lists no release this Mac can install")
    end
    return { versions = versions }
end
