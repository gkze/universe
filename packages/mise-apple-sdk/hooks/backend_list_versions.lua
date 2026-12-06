local apple_sdk = require("apple_sdk")

--- Lists the Command Line Tools macOS SDK releases from Apple's public Software
--- Update catalog, oldest first, dated by PostDate so mise's
--- minimum_release_age applies.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx BackendListVersionsCtx
---@return AppleSdkVersionList
---@diagnostic disable-next-line: unused
function PLUGIN:BackendListVersions(ctx)
    local versions = {}
    for _, release in ipairs(apple_sdk.releases(ctx.tool, apple_sdk.options(ctx.options))) do
        table.insert(versions, { version = release.version, created_at = release.created_at })
    end
    if #versions == 0 then
        error("apple-sdk:" .. ctx.tool .. ": Apple's Software Update catalog lists no installable macOS SDK releases")
    end
    return { versions = versions }
end
