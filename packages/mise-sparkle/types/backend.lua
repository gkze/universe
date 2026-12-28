---@meta
-- Additions to mise's upstream plugin types (the "http:mise-plugin-types" tool
-- in the repo's mise.toml, loaded by .emmyrc.json) for the backend plugin API
-- they don't cover yet (https://mise.jdx.dev/backend-plugin-development.html).
-- Never loaded by mise: its `require` searches only the plugin root, hooks/ and
-- lib/.

---@class SparkleVersion
---@field version string
---@field created_at string|nil RFC 3339 release date, for minimum_release_age

--- BackendListVersions may return dated entries, not just strings.
---@class SparkleVersionList
---@field versions SparkleVersion[]

---@class BackendUninstallCtx
---@field tool string Tool name
---@field version string The version being removed
---@field install_path string Its install directory, which still exists
---@field options table The tool's options from the current config

---@class Plugin
---@field BackendUninstall? fun(self: Plugin, ctx: BackendUninstallCtx)

---@class FileStat
---@field size integer
---@field is_file boolean
---@field is_dir boolean
---@field is_symlink boolean

---@class file
---@field stat fun(path: string): FileStat|nil
---@field list fun(dir: string): string[]
