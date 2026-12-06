local file = require("file")
local zoom = require("zoom")

--- Reports each requested package as installed (with the bundle's build) when
--- its app exists and Zoom's updater is registered; an app without its updater
--- is missing, so that the install hook completes it. Requests are "latest",
--- so mise accepts whatever build Zoom's own updater has installed and never
--- reports drift.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx MisePackageContext
---@return { packages: table[] }
---@diagnostic disable-next-line: unused
function PLUGIN:PackageInstalled(ctx)
    local results = {}
    for _, request in ipairs(ctx.packages) do
        local pkg = zoom.package(request.name)
        local app = zoom.app_path(pkg)
        if file.exists(app) and zoom.updater_registered(pkg) then
            table.insert(results, {
                name = request.name,
                state = "installed",
                version = zoom.bundle_value(app, "CFBundleVersion"),
            })
        else
            table.insert(results, { name = request.name, state = "missing" })
        end
    end
    return { packages = results }
end
