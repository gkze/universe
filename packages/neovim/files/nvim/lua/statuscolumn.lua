-- Status column: signs, then each line's absolute and relative number side by
-- side ('statuscolumn' in init.lua). 'number' with 'relativenumber' shows only
-- one of them per line.
local M = {}

--- The number part of one screen line, both numbers right-aligned to the
--- window's widest: absolute to the buffer's last line, relative to the
--- window's height (no visible line is farther from the cursor). Wrapped
--- continuations and virtual lines (virtnum ~= 0) get blank padding.
---@param lnum integer
---@param relnum integer
---@param virtnum integer
---@param line_count integer
---@param height integer
---@return string
function M.numbers(lnum, relnum, virtnum, line_count, height)
    local absolute_width = #tostring(line_count)
    local relative_width = #tostring(height)
    if virtnum ~= 0 then
        return (" "):rep(absolute_width + 1 + relative_width)
    end
    return ("%" .. absolute_width .. "d %" .. relative_width .. "d"):format(lnum, relnum)
end

--- 'statuscolumn' expression: evaluated per screen line, for the window in
--- g:statusline_winid. The cursor line uses CursorLineNr, the rest LineNr. A
--- window with 'number' and 'relativenumber' off (a sidebar such as neo-tree
--- or Aerial) gets only its signs: the option is global, so it applies there
--- too.
---@return string
function M.render()
    local win = vim.g.statusline_winid --[[@as integer]]
    if not vim.wo[win].number and not vim.wo[win].relativenumber then
        return "%s"
    end
    local numbers = M.numbers(
        vim.v.lnum,
        vim.v.relnum,
        vim.v.virtnum,
        vim.api.nvim_buf_line_count(vim.api.nvim_win_get_buf(win)),
        vim.api.nvim_win_get_height(win)
    )
    local highlight = vim.v.relnum == 0 and "CursorLineNr" or "LineNr"
    -- %s: signs; the trailing space separates the numbers from the text
    return "%s%#" .. highlight .. "#" .. numbers .. " "
end

return M
