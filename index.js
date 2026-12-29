(() => {
  const { metro, commands, logger } = vendetta;
  const SpotifyStore = metro.findByStoreName("SpotifyStore");
  const messages = metro.findByProps("sendBotMessage");
  const unregister = [];

  const active = () => SpotifyStore?.getActiveSocketAndDevice?.();

  async function call(method, path, retried) {
    const current = active();
    if (!current) return { error: "افتح Spotify وشغل أي أغنية الأول، وتأكد إن حسابك مربوط بديسكورد." };

    const { socket, device } = current;
    const query = (path.includes("?") ? "&" : "?") + "device_id=" + encodeURIComponent(device.id);
    const res = await fetch("https://api.spotify.com/v1/me/player/" + path + query, {
      method,
      headers: { Authorization: "Bearer " + socket.accessToken },
    });

    if (res.status === 401 && !retried) {
      const utils = metro.findByProps("getAccessToken", "pause");
      if (utils) {
        await utils.getAccessToken(socket.accountId);
        return call(method, path, true);
      }
    }
    if (res.ok) return {};
    if (res.status === 401) return { error: "جلسة Spotify انتهت. اقفل ديسكورد وافتحه تاني." };
    if (res.status === 403) return { error: "Spotify رفض الأمر. غالباً محتاج Premium." };
    if (res.status === 404) return { error: "مفيش جهاز شغال. افتح Spotify وشغل أغنية." };
    return { error: "خطأ من Spotify رقم " + res.status };
  }

  function add(name, description, run) {
    unregister.push(commands.registerCommand({
      name,
      displayName: name,
      description,
      displayDescription: description,
      options: [],
      type: 1,
      inputType: 1,
      applicationId: "-1",
      execute: async (args, ctx) => {
        let text;
        try {
          text = await run();
        } catch (e) {
          logger.error(String(e));
          text = "حصل خطأ: " + (e?.message ?? e);
        }
        messages.sendBotMessage(ctx.channel.id, text);
      },
    }));
  }

  const control = (method, path, done) => async () => (await call(method, path)).error ?? done;

  const { React, ReactNative: RN } = metro.common;
  const h = React.createElement;
  const VERSION = "6.0.0";

  const store = vendetta.plugin?.storage ?? {};
  const defaults = { style: "discord", glass: true, dylib: false, floating: true, progress: true, times: true, hidePaused: false, bottom: 100, accent: "auto" };
  const get = (key) => store[key] ?? defaults[key];
  const listeners = new Set();
  const refresh = () => listeners.forEach((fn) => fn());
  const animate = () => RN.LayoutAnimation?.configureNext?.({
    duration: 380,
    create: { type: "easeInEaseOut", property: "opacity" },
    update: { type: "spring", springDamping: 0.82 },
    delete: { type: "easeInEaseOut", property: "opacity" },
  });
  const set = (key, value) => { animate(); store[key] = value; refresh(); };

  // Native iOS glass, only if this Discord build ships it.
  const glassModule = metro.findByProps("LiquidGlassView");
  const LiquidGlass = glassModule?.isLiquidGlassSupported === false ? null : glassModule?.LiquidGlassView ?? null;
  const svgModule = metro.findByProps("Svg", "Path");
  const Svg = svgModule?.Svg ?? svgModule?.default;
  const Path = svgModule?.Path;

  let expanded = false;
  let hidden = null;
  let shuffle = false;
  let repeat = 0;
  let last;
  let mounted = "لسه";
  let alive = true;

  const toast = (text) => vendetta.ui.toasts.showToast(text);

  async function press(method, path) {
    try {
      const { error } = await call(method, path);
      if (error) toast(error);
      return !error;
    } catch (e) {
      logger.error(String(e));
      toast("حصل خطأ: " + (e?.message ?? e));
      return false;
    }
  }

  const time = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };

  const ICONS = {
    play: { fill: "M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z", text: "▶︎" },
    pause: { fill: "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z", text: "⏸︎" },
    next: { fill: "M3 6v12l8.5-6zM12.5 6v12l8.5-6z", text: "⏭︎" },
    prev: { fill: "M21 6v12l-8.5-6zM11.5 6v12L3 12z", text: "⏮︎" },
    shuffle: { line: "M3 7h3c5 0 7 10 12 10h3M3 17h3c5 0 7-10 12-10h3M18 4l3 3-3 3M18 14l3 3-3 3", text: "⇄" },
    repeat: { line: "M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1", text: "↻" },
    repeatOne: { line: "M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1M11 10.5l1.5-1v5", text: "↻¹" },
    link: { line: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1", text: "⧉" },
  };

  function Icon({ name, size, color }) {
    const icon = ICONS[name];
    if (!Svg || !Path) return h(RN.Text, { style: { color, fontSize: size * 0.9 } }, icon.text);
    return h(Svg, { width: size, height: size, viewBox: "0 0 24 24" },
      h(Path, icon.fill
        ? { d: icon.fill, fill: color }
        : { d: icon.line, fill: "none", stroke: color, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }));
  }

  // A button that springs down while pressed.
  function Tap({ onPress, onLongPress, style, children }) {
    const scale = React.useRef(new RN.Animated.Value(1)).current;
    const to = (value) => RN.Animated.spring(scale, { toValue: value, speed: 30, bounciness: 8, useNativeDriver: true }).start();
    return h(RN.Pressable, { onPress, onLongPress, hitSlop: 6, onPressIn: () => to(0.88), onPressOut: () => to(1) },
      h(RN.Animated.View, { style: [style, { transform: [{ scale }] }] }, children));
  }

  function Player({ floating }) {
    const [, setTick] = React.useState(0);
    const width = React.useRef(0);
    const fill = React.useRef(new RN.Animated.Value(0)).current;
    const appear = React.useRef(new RN.Animated.Value(0)).current;
    const artScale = React.useRef(new RN.Animated.Value(1)).current;

    const track = SpotifyStore?.getTrack?.();
    if (track) {
      const stamps = SpotifyStore.getActivity?.()?.timestamps;
      const duration = track.duration ?? (stamps ? stamps.end - stamps.start : 0);
      const position = stamps ? Math.min(Math.max(Date.now() - stamps.start, 0), duration) : 0;
      last = { track, duration, position };
    }

    const playing = !!track;
    const apple = get("style") === "apple";
    const percent = last?.duration ? (last.position / last.duration) * 100 : 0;
    const visible = !!last
      ? !(floating && (!get("floating") || hidden === last.track.id || (get("hidePaused") && !playing)))
      : !floating;

    React.useEffect(() => {
      const redraw = () => setTick((n) => n + 1);
      listeners.add(redraw);
      const id = setInterval(redraw, 1000);
      return () => { clearInterval(id); listeners.delete(redraw); };
    }, []);
    React.useEffect(() => {
      RN.Animated.timing(fill, { toValue: percent, duration: playing ? 950 : 250, easing: RN.Easing?.linear, useNativeDriver: false }).start();
    }, [percent]);
    React.useEffect(() => {
      appear.setValue(0);
      RN.Animated.spring(appear, { toValue: 1, speed: 14, bounciness: 6, useNativeDriver: true }).start();
    }, [visible, last?.track.id]);
    React.useEffect(() => {
      RN.Animated.spring(artScale, { toValue: apple && expanded && !playing ? 0.82 : 1, speed: 10, bounciness: 10, useNativeDriver: true }).start();
    }, [playing, apple, expanded]);

    if (!visible) return null;

    const accent = get("accent") === "auto" ? (apple ? "#fa2d48" : "#5865f2") : get("accent");
    const radius = apple ? 28 : 14;
    const place = floating
      ? { position: "absolute", left: 10, right: 10, bottom: get("bottom"), zIndex: 999, elevation: 20 }
      : { margin: 10 };
    const useDylib = get("glass") && !LiquidGlass && get("dylib");
    const useNative = (get("glass") && !!LiquidGlass) || useDylib;
    const frosted = get("glass") && !useNative;
    const card = {
      borderRadius: radius,
      padding: 12,
      overflow: "hidden",
      borderWidth: useNative ? 0 : 1,
      borderColor: get("glass") ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.07)",
      backgroundColor: useNative ? "transparent" : frosted ? "rgba(28,30,34,0.8)" : apple ? "#1c1c1e" : "#2b2d31",
    };
    const text = (value, style) => h(RN.Text, { numberOfLines: 1, style }, value);

    const shell = (children) => h(RN.Animated.View, {
      style: [place, {
        // Glass does not render inside a faded parent.
        opacity: useNative ? 1 : appear,
        transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
      }],
    }, useDylib
      // LiquidGlass.dylib fills this empty view with real glass.
      ? h(RN.View, { style: card }, h(RN.View, {
          key: "glass", testID: "liquid-glass:" + radius, collapsable: false, pointerEvents: "none",
          style: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
        }), children)
      : useNative
      ? h(LiquidGlass, { effect: "regular", interactive: true, colorScheme: "dark", style: card }, children)
      : h(RN.View, { style: card }, children));

    if (!last) return shell(text("شغل أغنية في Spotify عشان تظهر هنا", { color: "#fff" }));

    const album = last.track.album;
    const cover = album?.image?.url ?? album?.images?.[0]?.url;
    const artist = (last.track.artists ?? []).map((a) => a.name).join(", ");

    const toggle = () => { animate(); expanded = !expanded; refresh(); };

    const button = (name, size, onPress, color = "#fff") =>
      h(Tap, { key: name, onPress, style: { padding: expanded ? 12 : 7, alignItems: "center" } },
        h(Icon, { name, size, color }));

    const big = expanded ? 1.45 : 1;
    const play = button(playing ? "pause" : "play", 24 * big, () => press("PUT", playing ? "pause" : "play"));
    const controls = h(RN.View, { key: "controls", style: { flexDirection: "row", alignItems: "center", justifyContent: "center" } },
      button("prev", 22 * big, () => press("POST", "previous")),
      // Discord style puts play on a filled circle.
      apple ? play : h(RN.View, { key: "circle", style: { borderRadius: 40, backgroundColor: accent } }, play),
      button("next", 22 * big, () => press("POST", "next")));

    const seek = (event) => {
      if (!width.current || !last.duration) return;
      const ratio = Math.min(Math.max(event.nativeEvent.locationX / width.current, 0), 1);
      press("PUT", "seek?position_ms=" + Math.round(ratio * last.duration));
    };

    const bar = get("progress") ? h(RN.Pressable, {
      key: "bar",
      onPress: seek,
      onLayout: (e) => { width.current = e.nativeEvent.layout.width; },
      style: { paddingVertical: 8 },
    },
      h(RN.View, { pointerEvents: "none", style: { height: expanded ? 7 : 3, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.22)", overflow: "hidden" } },
        h(RN.Animated.View, { style: {
          height: "100%",
          backgroundColor: apple && get("accent") === "auto" ? "#fff" : accent,
          width: fill.interpolate({ inputRange: [0, 100], outputRange: ["0%", "100%"] }),
        } }))) : null;

    const times = get("times") ? h(RN.View, { key: "times", style: { flexDirection: "row", justifyContent: "space-between" } },
      text(time(last.position), { color: "#d0d0d0", fontSize: 10 }),
      text(apple ? "-" + time(last.duration - last.position) : time(last.duration), { color: "#d0d0d0", fontSize: 10 })) : null;

    const size = expanded ? (apple ? 250 : 190) : 46;
    const art = cover ? h(RN.Animated.View, { key: "art", style: {
      shadowColor: "#000", shadowOpacity: apple ? 0.5 : 0, shadowRadius: 18, shadowOffset: { width: 0, height: 8 },
      transform: [{ scale: artScale }],
    } }, h(RN.Image, { source: { uri: cover }, style: { width: size, height: size, borderRadius: apple ? size / 16 : expanded ? 12 : 8 } })) : null;

    const center = expanded && !apple;
    const titles = h(RN.View, { key: "titles", style: expanded
      ? { alignSelf: "stretch", alignItems: center ? "center" : "flex-start", marginTop: 14 }
      : { flex: 1, marginHorizontal: 10 } },
      text(last.track.name, { color: "#fff", fontWeight: "700", fontSize: expanded ? 19 : 14 }),
      text(artist, { color: apple ? "rgba(255,255,255,0.65)" : "#b5bac1", fontSize: expanded ? 15 : 12 }));

    const header = h(RN.Pressable, {
      key: "header",
      onPress: toggle,
      onLongPress: () => { if (floating) { animate(); hidden = last.track.id; refresh(); } },
      style: expanded ? { alignItems: "center" } : { flexDirection: "row", alignItems: "center" },
    }, art, titles, expanded ? null : controls);

    const extra = expanded ? h(RN.View, { key: "more", style: { flexDirection: "row", justifyContent: "space-around" } },
      button("shuffle", 22, async () => {
        if (await press("PUT", "shuffle?state=" + !shuffle)) { shuffle = !shuffle; refresh(); }
      }, shuffle ? accent : "#d0d0d0"),
      button(repeat === 2 ? "repeatOne" : "repeat", 22, async () => {
        const next = (repeat + 1) % 3;
        if (await press("PUT", "repeat?state=" + ["off", "context", "track"][next])) { repeat = next; refresh(); }
      }, repeat ? accent : "#d0d0d0"),
      button("link", 22, () => {
        metro.common.clipboard?.setString?.("https://open.spotify.com/track/" + last.track.id);
        toast("الرابط اتنسخ");
      }, "#d0d0d0")) : null;

    // Blurred artwork gives the card its color when native glass is not available.
    const backdrop = cover && !useNative && (frosted || apple) ? h(RN.Image, {
      key: "backdrop", source: { uri: cover }, blurRadius: apple ? 45 : 30,
      style: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: apple ? 0.65 : 0.4 },
    }) : null;

    return shell([backdrop, header, bar, times, expanded ? controls : null, extra]);
  }

  function Settings() {
    const [, setTick] = React.useState(0);
    React.useEffect(() => {
      const redraw = () => setTick((n) => n + 1);
      listeners.add(redraw);
      return () => listeners.delete(redraw);
    }, []);

    const label = (value) => h(RN.Text, { style: { color: "#fff", fontSize: 15, flex: 1 } }, value);
    const row = (title, ...right) => h(RN.View, { key: title, style: { flexDirection: "row", alignItems: "center", paddingVertical: 10 } }, label(title), ...right);
    const toggle = (title, key) => row(title, h(RN.Switch, { value: get(key), onValueChange: (v) => set(key, v) }));
    const chip = (key, value, text, color) => h(Tap, {
      key: String(value),
      onPress: () => set(key, value),
      style: {
        marginLeft: 8, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16,
        backgroundColor: color ?? (get(key) === value ? "#5865f2" : "rgba(255,255,255,0.1)"),
        borderWidth: 2, borderColor: get(key) === value ? "#fff" : "transparent",
      },
    }, h(RN.Text, { style: { color: "#fff", fontSize: 13 } }, text));

    return h(RN.ScrollView, { contentContainerStyle: { padding: 14, paddingBottom: 60 } },
      h(Player, { floating: false }),
      row("الاستايل", chip("style", "discord", "Discord"), chip("style", "apple", "Apple Music")),
      row("اللون", chip("accent", "auto", "تلقائي"), chip("accent", "#1db954", "  ", "#1db954"), chip("accent", "#eb459e", "  ", "#eb459e"), chip("accent", "#f0b232", "  ", "#f0b232")),
      toggle("تأثير الزجاج", "glass"),
      toggle("زجاج أصلي (محتاج LiquidGlass.dylib)", "dylib"),
      toggle("المشغل العايم", "floating"),
      toggle("شريط التقدم", "progress"),
      toggle("الوقت", "times"),
      toggle("إخفاء المشغل وقت الإيقاف", "hidePaused"),
      row("المسافة من تحت: " + get("bottom"),
        ...[["-", -20], ["+", 20]].map(([sign, step]) => h(Tap, {
          key: sign,
          onPress: () => set("bottom", Math.min(500, Math.max(20, get("bottom") + step))),
          style: { marginLeft: 8, width: 36, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.1)" },
        }, h(RN.Text, { style: { color: "#fff", fontSize: 18 } }, sign)))),
      h(RN.Text, { style: { color: "#999", marginTop: 16, fontSize: 12 } },
        "الإصدار " + VERSION + " | العايم: " + mounted + " | زجاج أصلي: " + (LiquidGlass ? "متاح" : get("dylib") ? "dylib" : "غير متاح") + " | أيقونات: " + (Svg && Path ? "SVG" : "نص")));
  }

  // Wraps Discord's root view so the player floats above every screen.
  // Only takes effect when registered before the app's first render (on launch).
  function mount() {
    const registry = RN.AppRegistry;
    if (!registry?.setWrapperComponentProvider) {
      mounted = "مش مدعوم";
      return;
    }
    function Root({ children }) {
      mounted = "ظاهر";
      return h(RN.View, { style: { flex: 1 } }, children, alive ? h(Player, { floating: true }) : null);
    }
    registry.setWrapperComponentProvider(() => Root);
    mounted = "متسجل";
  }

  return {
    settings: Settings,
    onLoad() {
      mount();
      add("spplay", "تشغيل Spotify", control("PUT", "play", "▶️ اتشغل"));
      add("sppause", "إيقاف Spotify", control("PUT", "pause", "⏸️ وقف"));
      add("spnext", "الأغنية اللي بعدها", control("POST", "next", "⏭️ التالية"));
      add("spprev", "الأغنية اللي قبلها", control("POST", "previous", "⏮️ السابقة"));
      add("splink", "رابط الأغنية الحالية", async () => {
        const track = SpotifyStore?.getTrack?.();
        if (!track) return "مفيش أغنية شغالة.";
        const url = "https://open.spotify.com/track/" + track.id;
        metro.common.clipboard?.setString?.(url);
        return "🔗 اتنسخ: " + url;
      });
    },
    onUnload() {
      alive = false;
      unregister.splice(0).forEach((off) => off());
    },
  };
})()
