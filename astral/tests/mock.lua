local T, timers, ids = 1000, {}, 0
local log, regions, toasts, commands = {}, {}, {}, {}
local state = { status = 200, playing = true }
local function enum() return setmetatable({}, { __index = function(_, k) return (k:gsub("^%u", string.lower)) end }) end
local values, listeners = {}, {}
astral = {
  settings = { values = values, choice = function() end, switch = function() end,
    option = function(v, l) return { v, l } end, on_change = function(k, f) listeners[k] = f end },
  storage = { get = function() return nil end, set = function() end },
  json = { decode = function(s) return load("return " .. s)() end },
  discord = { request = function(o, cb)
    log[#log + 1] = "discord " .. o.path
    if o.path == "/users/@me/connections" then cb({ ok = true, body = "{ {type='spotify', id='abc'} }" })
    else cb({ ok = true, body = "{ access_token = 'TK' }" }) end
  end },
  net = { request = function(o, cb)
    log[#log + 1] = o.method .. " " .. o.url:gsub("https://api.spotify.com/v1/me/player", "")
    if o.method == "GET" then
      cb({ ok = true, status = state.status, body = "{ is_playing=" .. tostring(state.playing) .. ", progress_ms=30000, repeat_state='off', shuffle_state=false, device={id='d1'}, item={name='Song', duration_ms=100000, artists={{name='A'}}, album={images={{url='https://i.scdn.co/a'},{url='https://i.scdn.co/b'}}}} }" })
    else cb({ ok = true, status = 204 }) end
  end },
  time = { now_ms = function() return T end,
    after = function(ms, f) ids = ids + 1; timers[ids] = { at = T + ms, f = f }; return ids end,
    every = function(ms, f) ids = ids + 1; timers[ids] = { at = T + ms, f = f, every = ms }; return ids end,
    cancel = function(id) timers[id] = nil end },
  ui = { theme = function() return { scheme = "dark" } end, toast = function(a, b) toasts[#toasts + 1] = b end,
    region = function(anchor, tree, o)
      local r = { anchor = anchor, tree = tree, press = o.on_press, updates = 0, alive = true }
      function r:update(t) self.tree = t; self.updates = self.updates + 1 end
      function r:remove() self.alive = false end
      regions[#regions + 1] = r; return r
    end },
  commands = { register = function(c) commands[c.name] = c end },
  events = { on = function() end },
  Seam = { UserPanel = "you-bar-card" },
  InsertNodeType = enum(), InsertPosition = enum(), Justify = enum(), Align = enum(), Event = enum(),
}
local function run(ms)
  local stop = T + ms
  while true do
    local best
    for id, t in pairs(timers) do if t.at <= stop and (not best or t.at < timers[best].at) then best = id end end
    if not best then break end
    local t = timers[best]; T = t.at
    if t.every then t.at = T + t.every else timers[best] = nil end
    t.f()
  end
  T = stop
end
local function find(node, pred)
  if pred(node) then return node end
  for _, c in ipairs(node.children or {}) do local r = find(c, pred); if r then return r end end
end
local function slider() return find(regions[#regions].tree, function(n) return n.type == "slider" end) end
local function count(prefix) local n = 0; for _, l in ipairs(log) do if l:sub(1, #prefix) == prefix then n = n + 1 end end; return n end

assert(loadfile(arg[1]))()
local r = regions[1]
assert(r and r.anchor == "you-bar-card" and r.tree.animate, "region drawn with entrance")
assert(math.abs(slider().value - 0.3) < 0.01)
run(1000); assert(r.tree.animate == nil and slider().value > 0.3, "bar advances without re-animating")
r.press("seek", 0.5); r.press("seek", 0.6); r.press("seek", 0.7)
assert(count("PUT /seek") == 0); run(200)
assert(count("PUT /seek?position_ms=70000&device_id=d1") == 1 and count("PUT /seek") == 1, "one seek, where the finger stopped")
assert(math.abs(slider().value - 0.7) < 0.01, "no jump back")
r.press("toggle"); assert(count("PUT /pause") == 1)
assert(find(r.tree, function(n) return n.icon == "icons/play.png" end), "icon flips at once")
state.playing = false
r.press("expand"); assert(r.tree.animate and find(r.tree, function(n) return n.action == "shuffle" end))
r.press("next"); r.press("prev"); r.press("shuffle"); r.press("repeat"); run(3000)
assert(count("POST /next") == 1 and count("POST /previous") == 1 and count("PUT /shuffle?state=true") == 1 and count("PUT /repeat?state=context") == 1)
assert(count("discord ") == 2, "token cached")
values.style, values.surface = "apple", "glass"; listeners.style(); assert(r.tree.radius == 20)
values.hidePaused = true; listeners.hidePaused(); assert(not r.alive)
state.playing = true; run(5000); assert(#regions == 2 and regions[2].alive)
state.status = 204; run(5000); assert(not regions[2].alive)
assert(commands.spplay.execute() and commands.sppause and commands.spnext and commands.spprev)
assert(#toasts == 0, toasts[1])
print("ALL OK")
