local file = require("file")
local zed = require("zed")

--- Reports each requested channel as installed (with the bundle's version) when
--- its app exists. Requests are "latest", so mise accepts whatever version Zed's
--- own updater has installed and never reports drift.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx MisePackageContext
---@return { packages: table[] }
---@diagnostic disable-next-line: unused
function PLUGIN:PackageInstalled(ctx)
    local results = {}
    for _, pkg in ipairs(ctx.packages) do
        local app = zed.app_path(zed.channel(pkg.name))
        if file.exists(app) then
            table.insert(results, {
                name = pkg.name,
                state = "installed",
                version = zed.bundle_value(app, "CFBundleShortVersionString"),
            })
        else
            table.insert(results, { name = pkg.name, state = "missing" })
        end
    end
    return { packages = results }
end
