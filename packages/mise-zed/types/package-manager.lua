---@meta
-- Additions to mise's upstream plugin types (the "http:mise-plugin-types" tool
-- in the repo's mise.toml, loaded by .emmyrc.json) for what they don't cover
-- yet: package-manager hooks
-- (https://mise.jdx.dev/package-plugin-development.html) and
-- RUNTIME.cacheDirPath. Never loaded by mise: its `require` searches only the
-- plugin root, hooks/ and lib/.

---@class MisePackageRequest
---@field name string
---@field version string|nil The requested pin, or nil for "latest"

---@class MisePackageContext
---@field packages MisePackageRequest[]
---@field dry_run boolean|nil
---@field update boolean|nil

---@class Plugin
---@field PackageInstalled? fun(self: Plugin, ctx: MisePackageContext): { packages: table[] }
---@field PackageInstall? fun(self: Plugin, ctx: MisePackageContext)
---@field PackageUpgrade? fun(self: Plugin, ctx: MisePackageContext)
---@field PackageUninstall? fun(self: Plugin, ctx: MisePackageContext)

---@class Runtime
---@field cacheDirPath string|nil Persistent per-plugin cache directory
