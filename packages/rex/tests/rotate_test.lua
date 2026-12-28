local lu = require("luaunit")

-- Load the real configuration into an isolated Lua 5.1 environment.
---@param session table
---@return fun(ctx: RexActionContext): table|nil
local function rotation(session)
    local actions = {}
    local bindings = {}
    local config, err = loadfile("packages/rex/files/rex/init.lua")
    if config == nil then
        error(err)
    end
    setfenv(config, {
        error = error,
        ipairs = ipairs,
        rex = {
            session = session,
            action = function(action)
                actions[action.name] = action.run
            end,
            bind = function(key, name)
                bindings[key] = name
            end,
        },
    })
    config()
    return actions[bindings["shift+cmd+r"]]
end

---@param split? table
---@param focused? string
---@return table
local function snapshot(split, focused)
    return {
        active_window_id = "active",
        windows = {
            { window_id = "other", layers = {} },
            {
                window_id = "active",
                focused_block_id = focused,
                layers = { { kind = "tiled", layout = { split = split } } },
            },
        },
    }
end

---@param direction "horizontal"|"vertical"
---@return table
local function pair(direction)
    return {
        direction = direction,
        ratio = 0.35,
        before = { block_id = "first" },
        after = { block_id = "second" },
    }
end

local TestRotate = {}

function TestRotate.testPreservesOrderRatioAndFocus()
    for from, to in pairs({ horizontal = "vertical", vertical = "horizontal" }) do
        local calls = {}
        local rotate = rotation({
            view = function()
                local view = snapshot(pair(from), "first")
                if from == "vertical" then
                    table.insert(view.windows[2].layers, 1, { kind = "floating" })
                end
                return view
            end,
            move_block = function(args)
                table.insert(calls, args)
                return { revision = 2 }
            end,
            focus_block = function(args)
                table.insert(calls, args)
                return { revision = 3 }
            end,
        })
        rotate({ session_id = "session" })
        lu.assertEquals(calls, {
            {
                session_id = "session",
                block_id = "second",
                anchor_block_id = "first",
                side = "after",
                direction = to,
                ratio = 0.35,
            },
            { block_id = "first" },
        })
    end
end

function TestRotate.testSkipsUnsupportedLayouts()
    local nested = pair("horizontal")
    nested.after = { split = pair("vertical") }
    for _, view in ipairs({ {}, snapshot(nil), snapshot(nested) }) do
        local rotate = rotation({
            view = function()
                return view
            end,
        })
        lu.assertEquals(rotate({}), nil)
    end
end

function TestRotate.testReportsFailuresAndStopsAtFailedStep()
    local session = {}
    local rotate = rotation(session)
    for _, method in ipairs({ "view", "move_block", "focus_block" }) do
        session[method] = function()
            return nil, method
        end
        lu.assertErrorMsgEquals(method, rotate, {})
        session[method] = function()
            return snapshot(pair("horizontal"), "first")
        end
    end
end

local runner = lu.LuaUnit.new()
runner:runSuiteByInstances({ { "TestRotate", TestRotate } })
os.exit(runner.result.notSuccessCount == 0 and 0 or 1)
