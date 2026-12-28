-- Rex configuration (Lua 5.1). Reference:
-- https://www.superlogical.com/rex/docs/reference/lua Validate with `rex config
-- check`; apply with `rex config reload`.

-- Change the client-wide default font size, which resizes the text in every
-- pane. Cmd+= / Cmd+- keep the built-in per-pane font zoom.
rex.bind("shift+cmd+=", "client.setting.terminal.typography.size", { increase = 2 })
rex.bind("shift+cmd+-", "client.setting.terminal.typography.size", { decrease = 2 })
rex.bind("shift+cmd+0", "client.setting.terminal.typography.size", { reset = true })

-- Rotate the focused tab's two-pane split between side-by-side (horizontal)
-- and stacked (vertical), preserving pane order, focus, and split ratio.
rex.action({
    name = "rotate_panes",
    title = "Rotate Pane Split",
    description = "Switch the focused tab between a side-by-side and a stacked two-pane split.",
    keywords = "rotate split layout horizontal vertical swap",
    run = function(ctx)
        local view, err = rex.session.view({})
        if view == nil then
            error(err, 0)
        end
        ---@type RexWindow|nil
        local window
        for _, w in ipairs(view.windows or {}) do
            if w.window_id == view.active_window_id then
                window = w
                break
            end
        end
        if window == nil then
            return nil
        end
        ---@type RexLayoutNode|nil
        local layout
        for _, layer in ipairs(window.layers or {}) do
            if layer.kind == "tiled" then
                layout = layer.layout
                break
            end
        end
        local split = layout and layout.split
        if split == nil then
            return nil
        end
        local before = split.before
        local after = split.after
        if before == nil or after == nil then
            return nil
        end
        local before_block = before.block_id
        local after_block = after.block_id
        if before_block == nil or after_block == nil then
            return nil
        end
        local direction = split.direction == "horizontal" and "vertical" or "horizontal"
        local result, merr = rex.session.move_block({
            session_id = ctx.session_id,
            block_id = after_block,
            anchor_block_id = before_block,
            direction = direction,
            side = "after",
            ratio = split.ratio,
        })
        if result == nil then
            error(merr, 0)
        end
        local focused = window.focused_block_id
        if focused ~= nil then
            local _, ferr = rex.session.focus_block({ block_id = focused })
            if ferr ~= nil then
                error(ferr, 0)
            end
        end
        return result
    end,
})

rex.bind("shift+cmd+r", "rotate_panes")
