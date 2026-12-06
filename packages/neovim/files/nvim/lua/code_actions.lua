-- Code actions applied when a buffer is formatted, as Zed's
-- { "code_action": "<kind>" } formatters apply them: a project lists the
-- kinds per file type in vim.g.code_actions_on_format (its .nvim.lua), such
-- as source.fixAll.oxc for Oxlint's safe fixes. lua/plugins/conform.lua calls
-- this before formatting on save.

local M = {}

--- Request the code actions of the given kinds for the whole buffer from
--- every attached server that offers code actions, and apply their edits.
--- Synchronous, so the edits land before the formatter and the write.
---@param bufnr integer
---@param kinds string[]?
function M.apply(bufnr, kinds)
    if not kinds or #kinds == 0 then
        return
    end
    local params = {
        textDocument = vim.lsp.util.make_text_document_params(bufnr),
        range = {
            start = { line = 0, character = 0 },
            ["end"] = { line = vim.api.nvim_buf_line_count(bufnr), character = 0 },
        },
        context = {
            only = kinds,
            diagnostics = {},
            triggerKind = vim.lsp.protocol.CodeActionTriggerKind.Automatic,
        },
    }
    for _, client in ipairs(vim.lsp.get_clients({ bufnr = bufnr, method = "textDocument/codeAction" })) do
        local response = client:request_sync("textDocument/codeAction", params, 3000, bufnr)
        for _, action in ipairs(response and response.result or {}) do
            -- A fix-all action carries its edit; one that is only a command
            -- would need a round trip after the write, so it is left alone.
            if action.edit then
                vim.lsp.util.apply_workspace_edit(action.edit, client.offset_encoding)
            end
        end
    end
end

return M
