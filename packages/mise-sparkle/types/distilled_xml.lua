---@meta distilled.xml
-- The part of the vendored distilled.xml (lib/distilled, which EmmyLua skips:
-- see .emmyrc.json) that lib/appcast.lua calls.

---@class DistilledError
---@field tag string Such as "ParseError"
---@field message string

--- decode parses DTD-free XML 1.0 into plain tables: text-only elements are
--- strings, others tables with children by name and attributes as "@_<name>".
---@class distilled.xml
---@field decode fun(text: string, options?: { max_depth?: integer, max_length?: integer }): table|nil, DistilledError|nil
local xml

return xml
