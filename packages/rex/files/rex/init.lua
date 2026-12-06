-- Rex configuration (Lua 5.1). Reference: https://www.superlogical.com/rex/docs/reference/lua
-- Validate with `rex config check`; apply with `rex config reload`.

-- Change the client-wide default font size, which resizes the text in every pane.
-- Cmd+= / Cmd+- keep the built-in per-pane font zoom.
rex.bind("shift+cmd+=", "client.setting.terminal.typography.size", { increase = 2 })
rex.bind("shift+cmd+-", "client.setting.terminal.typography.size", { decrease = 2 })
rex.bind("shift+cmd+0", "client.setting.terminal.typography.size", { reset = true })
