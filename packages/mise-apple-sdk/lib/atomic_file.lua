-- Canonical source in mise-apple-sdk. hk projects this into mise-sparkle.
--- Atomically writes bytes to path via a sibling temp file and rename
--- (mise's `file` module has no `file.write`).
---@param path string
---@param bytes string
local function write_file(path, bytes)
    local tmp = path .. ".tmp"
    local handle, open_err = io.open(tmp, "wb")
    if handle == nil then
        error(string.format("cannot write %s: %s", tmp, tostring(open_err)))
    end
    local write_ok, write_err = handle:write(bytes)
    local close_ok, close_err = handle:close()
    if not write_ok or not close_ok then
        os.remove(tmp)
        error(string.format("failed writing %s: %s", tmp, tostring(write_err or close_err)))
    end
    local rename_ok, rename_err = os.rename(tmp, path)
    if not rename_ok then
        os.remove(tmp)
        error(string.format("failed renaming %s to %s: %s", tmp, path, tostring(rename_err)))
    end
end

return write_file
