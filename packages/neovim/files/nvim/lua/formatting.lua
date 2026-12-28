-- Formatting through conform.nvim with what the project declares in its
-- .nvim.lua (see lua/plugins/conform.lua): shared by format on save,
-- :Format, <leader>f and the gq operator ('formatexpr').

local M = {}

--- conform.format options for a buffer: the one language server the project
--- names for its filetype formats it (vim.g.lsp_formatters), otherwise
--- only command-line formatters run.
---@param bufnr integer
---@return conform.FormatOpts
function M.options(bufnr)
    local server = (vim.g.lsp_formatters or {})[vim.bo[bufnr].filetype]
    return {
        bufnr = bufnr,
        timeout_ms = 5000,
        -- Conform quotes the literals twice in its alias. EmmyLua treats the
        -- inner quotes as part of the value, unlike the runtime.
        lsp_format = (server and "fallback" or "never") --[[@as conform.LspFormatOpts]],
        name = server,
    }
end

--- Code actions the project applies before formatting a whole buffer
--- (vim.g.code_actions_on_format, such as Oxlint's safe fixes).
---@param bufnr integer
function M.apply_code_actions(bufnr)
    require("code_actions").apply(bufnr, (vim.g.code_actions_on_format or {})[vim.bo[bufnr].filetype])
end

--- Whether a range of the buffer can be formatted. Command-line formatters
--- always can (conform keeps only the changes inside the range); a language
--- server only if it implements range formatting. Says why when it can't.
---@param bufnr integer
---@param options conform.FormatOpts
---@return boolean
local function can_format_range(bufnr, options)
    local server = options.name
    if not server or (vim.g.formatters_by_ft or {})[vim.bo[bufnr].filetype] then
        return true
    end
    if #vim.lsp.get_clients({ bufnr = bufnr, name = server, method = "textDocument/rangeFormatting" }) > 0 then
        return true
    end
    vim.notify(server .. " can't format part of a file; <leader>f formats all of it", vim.log.levels.WARN)
    return false
end

--- Format the current buffer, or lines first..last of it. A whole buffer
--- gets the code actions first, as on save; a range only the formatter.
---@param first? integer
---@param last? integer
function M.format(first, last)
    local bufnr = vim.api.nvim_get_current_buf()
    local options = M.options(bufnr)
    if first and last then
        if not can_format_range(bufnr, options) then
            return
        end
        options.range = { start = { first, 0 }, ["end"] = { last, #vim.fn.getline(last) } }
    else
        M.apply_code_actions(bufnr)
    end
    require("conform").format(options)
end

--- 'formatexpr' for gq: conform's, with the project's options. A range a
--- language server can't format is left as it is (0: not Vim's own line
--- wrapping, which would mangle code). gq over the whole buffer, such as
--- gggqG, always formats.
---@return integer
function M.formatexpr()
    local bufnr = vim.api.nvim_get_current_buf()
    local options = M.options(bufnr)
    local whole = vim.v.count == vim.api.nvim_buf_line_count(bufnr)
    if not whole and not vim.fn.mode():match("^[iR]") and not can_format_range(bufnr, options) then
        return 0
    end
    return require("conform").formatexpr(options)
end

return M
