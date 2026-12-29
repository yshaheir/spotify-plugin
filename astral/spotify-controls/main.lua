local API = "https://api.spotify.com/v1/me/player"
local POLL_MS = 4000
local HOLD_MS = 1800

astral.settings.choice("style", "شكل المشغل", {
	astral.settings.option("discord", "ديسكورد"),
	astral.settings.option("apple", "Apple Music"),
}, "discord")
astral.settings.choice("surface", "الخلفية", {
	astral.settings.option("solid", "عادية مع الثيم"),
	astral.settings.option("glass", "شفافة زجاجية"),
}, "solid")
astral.settings.switch("progress", "شريط التقدم", true)
astral.settings.switch("hidePaused", "إخفاء المشغل وقت الإيقاف", false)
local settings = astral.settings.values

local function setting(key, default)
	local value = settings[key]
	if value == nil then
		return default
	end
	return value
end

local player = nil -- current track, or nil
local connection, token, problem = nil, nil, nil
local expanded = astral.storage.get("expanded") == true
local region = nil
local active = true
local fetching = false
local lastFetch, holdUntil, scrubUntil = 0, 0, 0
local seekTimer = nil
local drawn = ""
local appear, warned = false, false
local draw, poll

local function now()
	return astral.time.now_ms()
end

local function fail(message)
	problem = message
	return message
end

-- Spotify token of the account already linked to Discord
local function fetchToken(done)
	local function ask()
		astral.discord.request({ path = "/users/@me/connections/spotify/" .. connection .. "/access-token" }, function(response)
			local body = response.ok and astral.json.decode(response.body) or nil
			token = body and body.access_token or nil
			done(token, token == nil and fail("تعذر الحصول على صلاحية سبوتيفاي، أعد ربط الحساب") or nil)
		end)
	end
	if connection then
		return ask()
	end
	astral.discord.request({ path = "/users/@me/connections" }, function(response)
		local list = response.ok and astral.json.decode(response.body) or {}
		for _, item in ipairs(list) do
			if item.type == "spotify" then
				connection = item.id
			end
		end
		if not connection then
			return done(nil, fail("اربط سبوتيفاي من: الإعدادات ثم الاتصالات"))
		end
		ask()
	end)
end

local function call(method, path, done, retried)
	local function send()
		astral.net.request({
			url = API .. path,
			method = method,
			headers = { authorization = "Bearer " .. token },
			body = method ~= "GET" and "" or nil,
		}, function(response)
			if response.status == 401 and not retried then
				token = nil
				return call(method, path, done, true)
			end
			done(response)
		end)
	end
	if token then
		return send()
	end
	fetchToken(function(value, message)
		if value then
			return send()
		end
		done({ ok = false, status = 0, message = message })
	end)
end

local function position()
	if not player then
		return 0
	end
	local value = player.progress
	if player.playing then
		value = value + (now() - player.at)
	end
	return math.max(0, math.min(value, player.duration))
end

local function read(body)
	local item = body and body.item
	if type(item) ~= "table" or not item.name then
		return nil
	end
	local names = {}
	for _, artist in ipairs(item.artists or {}) do
		names[#names + 1] = artist.name
	end
	local images = item.album and item.album.images or {}
	local image = images[2] or images[1]
	return {
		title = item.name,
		artist = table.concat(names, "، "),
		art = image and image.url or nil,
		duration = math.max(1, item.duration_ms or 1),
		progress = body.progress_ms or 0,
		at = now(),
		playing = body.is_playing == true,
		shuffle = body.shuffle_state == true,
		repeating = body.repeat_state or "off",
		device = body.device and body.device.id or nil,
	}
end

poll = function()
	if fetching then
		return
	end
	fetching = true
	lastFetch = now()
	call("GET", "", function(response)
		fetching = false
		if now() < holdUntil then
			return
		end
		if response.status == 200 then
			problem = nil
			local body = response.body and astral.json.decode(response.body)
			player = read(body)
		elseif response.status == 204 then
			problem = nil
			player = nil
		elseif problem and not warned then
			warned = true
			astral.ui.toast("Spotify", problem)
		end
		draw()
	end)
end

local function failureText(status)
	if status == 403 then
		return "التحكم محتاج Spotify Premium"
	elseif status == 404 then
		return "افتح سبوتيفاي وشغل أغنية الأول"
	elseif status == 429 then
		return "طلبات كتير، استنى ثواني"
	end
	return problem or "سبوتيفاي مش بيرد، جرب تاني"
end

local function control(method, path, apply)
	if apply and player then
		player.progress = position()
		player.at = now()
		apply(player)
		holdUntil = now() + HOLD_MS
		draw()
	end
	if player and player.device then
		path = path .. (path:find("?", 1, true) and "&" or "?") .. "device_id=" .. player.device
	end
	call(method, path, function(response)
		if not response.ok then
			holdUntil = 0
			astral.ui.toast("Spotify", response.message or failureText(response.status))
		end
		astral.time.after(apply and HOLD_MS or 500, poll)
	end)
end

local function toggle()
	if player and player.playing then
		control("PUT", "/pause", function(p)
			p.playing = false
		end)
	else
		control("PUT", "/play", function(p)
			p.playing = true
		end)
	end
end

local function seek(fraction)
	if not player then
		return
	end
	local target = math.floor(player.duration * fraction)
	player.progress = target
	player.at = now()
	scrubUntil = now() + 900
	holdUntil = now() + HOLD_MS
	if seekTimer then
		astral.time.cancel(seekTimer)
	end
	-- the slider reports while the finger moves: send only where it stops
	seekTimer = astral.time.after(150, function()
		seekTimer = nil
		scrubUntil = 0
		control("PUT", "/seek?position_ms=" .. target)
		draw()
	end)
end

local REPEAT_NEXT = { off = "context", context = "track", track = "off" }

local function press(action, value)
	if action == "seek" then
		return seek(value or 0)
	elseif action == "toggle" then
		return toggle()
	elseif action == "next" then
		return control("POST", "/next")
	elseif action == "prev" then
		return control("POST", "/previous")
	elseif action == "shuffle" and player then
		return control("PUT", "/shuffle?state=" .. tostring(not player.shuffle), function(p)
			p.shuffle = not p.shuffle
		end)
	elseif action == "repeat" and player then
		local state = REPEAT_NEXT[player.repeating] or "off"
		return control("PUT", "/repeat?state=" .. state, function(p)
			p.repeating = state
		end)
	elseif action == "expand" then
		expanded = not expanded
		appear = true
		astral.storage.set("expanded", expanded)
		draw()
	end
end

-- design tokens: 8pt grid, one accent, Discord's own text colour and surfaces
local function palette()
	local apple = setting("style", "discord") == "apple"
	local glass = setting("surface", "solid") == "glass"
	local theme = astral.ui.theme and astral.ui.theme() or nil
	local light = theme and theme.scheme == "light"
	local ink = light and 0x000000 or 0xFFFFFF
	local alpha = glass and 0x0D or (light and 0x0F or 0x14)
	return {
		apple = apple,
		card = (alpha << 24) | ink,
		soft = 0x1F000000 | ink,
		muted = 0x99000000 | ink,
		accent = apple and 0xFFFA2D48 or 0xFF5865F2,
		radius = (apple or glass) and 20 or 12,
	}
end

local function label(text, size, color, bold)
	return {
		type = astral.InsertNodeType.Text,
		text = text,
		size = size,
		color = color,
		bold = bold,
		max_lines = 1,
	}
end

local function button(action, icon, side, tint, background, name)
	return {
		type = astral.InsertNodeType.View,
		action = action,
		label = name,
		width = math.max(side, 40),
		height = math.max(side, 40),
		fixed = true,
		radius = math.max(side, 40) / 2,
		background = background,
		justify = astral.Justify.Center,
		align = astral.Align.Center,
		children = {
			{
				type = astral.InsertNodeType.Image,
				icon = "icons/" .. icon .. ".png",
				width = math.floor(side / 2),
				height = math.floor(side / 2),
				color = tint,
			},
		},
	}
end

local function clock(ms)
	local seconds = math.floor(ms / 1000)
	return string.format("%d:%02d", seconds // 60, seconds % 60)
end

local function cover(side, radius, colors)
	return {
		type = astral.InsertNodeType.Image,
		icon = player.art,
		width = side,
		height = side,
		radius = radius,
		background = colors.soft,
		cover = true,
		fixed = true,
		action = "expand",
		label = expanded and "تصغير المشغل" or "تكبير المشغل",
	}
end

local function names(colors, size, center)
	return {
		type = astral.InsertNodeType.View,
		action = "expand",
		padding = 4,
		align = center and astral.Align.Center or astral.Align.Start,
		children = {
			label(player.title, size, "text", true),
			label(player.artist, size - 2, colors.muted),
		},
	}
end

local function progressBar(colors)
	return {
		type = astral.InsertNodeType.View,
		fill = true,
		align = astral.Align.Center,
		children = {
			{
				type = astral.InsertNodeType.Slider,
				action = "seek",
				label = "موضع الأغنية",
				value = position() / player.duration,
				steps = 1000,
				color = colors.apple and "text" or colors.accent,
				background = colors.soft,
				fill = true,
				height = 32,
			},
			label(clock(position()) .. "  /  " .. clock(player.duration), 11, colors.muted),
		},
	}
end

local function transport(colors)
	local main = colors.apple and button("toggle", player.playing and "pause" or "play", 56, "text", nil, "تشغيل وإيقاف")
		or button("toggle", player.playing and "pause" or "play", 48, 0xFFFFFFFF, colors.accent, "تشغيل وإيقاف")
	local row = {
		button("prev", "prev", 40, "text", nil, "السابق"),
		main,
		button("next", "next", 40, "text", nil, "التالي"),
	}
	if expanded then
		table.insert(row, 1, button("shuffle", "shuffle", 36, player.shuffle and colors.accent or colors.muted, nil, "خلط"))
		row[#row + 1] = button("repeat", player.repeating == "track" and "repeat_one" or "repeat", 36, player.repeating ~= "off" and colors.accent or colors.muted, nil, "تكرار")
	end
	return {
		type = astral.InsertNodeType.View,
		row = true,
		fill = true,
		justify = astral.Justify.Center,
		align = astral.Align.Center,
		children = row,
	}
end

local function card()
	local colors = palette()
	local children = {
		{ type = astral.InsertNodeType.View, width = 32, height = 4, radius = 2, background = colors.soft },
	}
	if expanded then
		children[#children + 1] = cover(200, colors.radius, colors)
		children[#children + 1] = names(colors, 18, true)
	else
		children[#children + 1] = {
			type = astral.InsertNodeType.View,
			row = true,
			fill = true,
			align = astral.Align.Center,
			padding = 4,
			children = { cover(56, colors.apple and 12 or 8, colors), names(colors, 15) },
		}
	end
	if setting("progress", true) then
		children[#children + 1] = progressBar(colors)
	end
	children[#children + 1] = transport(colors)
	return {
		type = astral.InsertNodeType.View,
		margin = 8,
		padding = 12,
		radius = colors.radius,
		background = colors.card,
		align = astral.Align.Center,
		animate = appear and { y = 24, opacity = 0, duration = 320 } or nil,
		children = children,
	}
end

draw = function()
	if now() < scrubUntil then
		return
	end
	local visible = player ~= nil and (player.playing or not setting("hidePaused", false))
	if not visible then
		if region then
			region:remove()
			region, drawn = nil, ""
		end
		return
	end
	local signature = table.concat({
		player.title, player.artist, tostring(player.art), tostring(player.playing), tostring(player.shuffle),
		player.repeating, tostring(expanded), math.floor(position() / 1000),
		setting("style", "discord"), setting("surface", "solid"), tostring(setting("progress", true)),
	}, "\1")
	if region and signature == drawn then
		return
	end
	appear = appear or not region
	local tree = card()
	if region then
		region:update(tree)
	else
		region = astral.ui.region(astral.Seam.UserPanel, tree, {
			position = astral.InsertPosition.Start,
			on_press = press,
		})
	end
	drawn, appear = signature, false
end

for _, key in ipairs({ "style", "surface", "progress", "hidePaused" }) do
	astral.settings.on_change(key, function()
		draw()
	end)
end

local function command(name, description, run)
	astral.commands.register({
		name = name,
		description = description,
		execute = function()
			return run()
		end,
	})
end

command("spplay", "تشغيل سبوتيفاي", function()
	control("PUT", "/play", function(p)
		p.playing = true
	end)
	return "▶️"
end)
command("sppause", "إيقاف سبوتيفاي", function()
	control("PUT", "/pause", function(p)
		p.playing = false
	end)
	return "⏸️"
end)
command("spnext", "الأغنية التالية", function()
	control("POST", "/next")
	return "⏭️"
end)
command("spprev", "الأغنية السابقة", function()
	control("POST", "/previous")
	return "⏮️"
end)

astral.events.on(astral.Event.AppForeground, function()
	active = true
	poll()
end)
astral.events.on(astral.Event.AppBackground, function()
	active = false
end)

astral.time.every(1000, function()
	if not active then
		return
	end
	if now() - lastFetch >= POLL_MS then
		fetching = false
		poll()
	end
	draw()
end)
poll()
