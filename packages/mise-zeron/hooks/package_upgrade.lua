--- Deliberately does nothing: Zeron updates itself in place. Without this
--- hook, `mise bootstrap --upgrade` would fall back to PackageInstall.
--- mise calls hooks as methods (PLUGIN:Hook(ctx)), so self goes unused.
---@param ctx MisePackageContext
---@diagnostic disable-next-line: unused
function PLUGIN:PackageUpgrade(ctx)
    for _, pkg in ipairs(ctx.packages) do
        print(string.format("zeron %s updates itself; skipping", pkg.name))
    end
end
