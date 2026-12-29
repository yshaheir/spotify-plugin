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
  const VERSION = "7.0.0";

  const store = vendetta.plugin?.storage ?? {};
  const defaults = { style: "discord", surface: "discord", dylib: false, floating: true, open: false, progress: true, hidePaused: false, anchor: 90, accent: "auto" };
  const get = (key) => store[key] ?? defaults[key];
  const listeners = new Set();
  const refresh = () => listeners.forEach((fn) => fn());
  const set = (key, value) => { store[key] = value; refresh(); };
  const useRefresh = () => {
    const [, setTick] = React.useState(0);
    React.useEffect(() => {
      const redraw = () => setTick((n) => n + 1);
      listeners.add(redraw);
      return () => listeners.delete(redraw);
    }, []);
  };

  const glassModule = metro.findByProps("LiquidGlassView");
  const LiquidGlass = glassModule?.isLiquidGlassSupported === false ? null : glassModule?.LiquidGlassView ?? null;
  const svgModule = metro.findByProps("Svg", "Path");
  const Svg = svgModule?.Svg ?? svgModule?.default;
  const Path = svgModule?.Path;

  // Discord's semantic colors, so the player follows whatever theme is applied.
  const color = (names, fallback) => {
    for (const name of names) {
      const token = vendetta.ui.semanticColors?.[name];
      if (!token) continue;
      try {
        const value = vendetta.ui.colors?.resolveSemanticColor?.(token);
        if (typeof value === "string") return value;
      } catch {}
    }
    return fallback;
  };
  const palette = () => {
    const themed = Object.values(vendetta.themes?.themes ?? {}).some((t) => t?.selected);
    const chosen = get("accent");
    return {
      surface: color(["CARD_BACKGROUND_DEFAULT", "BACKGROUND_SURFACE_HIGH", "BACKGROUND_SECONDARY"], "#35363c"),
      text: color(["TEXT_DEFAULT", "TEXT_NORMAL", "HEADER_PRIMARY"], "#ffffff"),
      muted: color(["TEXT_MUTED", "TEXT_SECONDARY"], "#b5bac1"),
      accent: chosen !== "auto" ? chosen
        : themed ? color(["BACKGROUND_BRAND", "BUTTON_FILLED_BRAND_BACKGROUND", "TEXT_BRAND"], "#5865f2")
        : "#a87c49",
    };
  };

  const TAB = 22;
  const GAP = 10;
  let expanded = false;
  let shuffle = false;
  let repeat = 0;
  let last;
  let seeked = null; // position we show until Spotify reports it back
  let pending = null; // play state we show until Spotify reports it back
  let mounted = "لسه";
  let alive = true;

  const toast = (text) => vendetta.ui.toasts.showToast(text);
  const ease = RN.Easing?.bezier?.(0.22, 1, 0.36, 1);
  const glide = (value, toValue, duration = 520) =>
    RN.Animated.timing(value, { toValue, duration, easing: ease, useNativeDriver: false }).start();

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

  function playback() {
    const track = SpotifyStore?.getTrack?.();
    const now = Date.now();
    if (track) {
      const stamps = SpotifyStore.getActivity?.()?.timestamps;
      const duration = track.duration ?? (stamps ? stamps.end - stamps.start : 0);
      const position = stamps ? Math.min(Math.max(now - stamps.start, 0), duration) : 0;
      last = { track, duration, position };
    }
    if (!last) return null;
    let playing = !!track;
    if (pending && (pending.playing === playing || now - pending.at > 6000)) pending = null;
    if (pending) playing = pending.playing;
    let position = last.position;
    if (seeked && seeked.id === last.track.id) {
      const guess = Math.min(seeked.position + (playing ? now - seeked.at : 0), last.duration);
      const age = now - seeked.at;
      if (track && !pending && age > 800 && (Math.abs(last.position - guess) < 2500 || age > 8000)) seeked = null;
      else position = guess;
    }
    return { ...last, position, playing };
  }

  // Buttons update the screen first and talk to Spotify after.
  async function togglePlay(state) {
    pending = { playing: !state.playing, at: Date.now() };
    seeked = { id: state.track.id, position: state.position, at: Date.now() };
    refresh();
    if (!(await press("PUT", state.playing ? "pause" : "play"))) { pending = seeked = null; refresh(); }
  }

  async function seekTo(state, position) {
    seeked = { id: state.track.id, position, at: Date.now() };
    refresh();
    if (!(await press("PUT", "seek?position_ms=" + Math.round(position)))) { seeked = null; refresh(); }
  }

  const skip = (path) => { seeked = pending = null; press("POST", path); };

  const time = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };

  const ICONS = {
    play: { fill: "M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z", text: "▶︎" },
    pause: { fill: "M6 5h4v14H6zM14 5h4v14h-4z", text: "⏸︎" },
    next: { fill: "M3 6v12l9-6zM12 6v12l9-6z", text: "⏭︎" },
    prev: { fill: "M21 6v12l-9-6zM12 6v12l-9-6z", text: "⏮︎" },
    shuffle: { line: "M3 7h3c5 0 7 10 12 10h3M3 17h3c5 0 7-10 12-10h3M18 4l3 3-3 3M18 14l3 3-3 3", text: "⇄" },
    repeat: { line: "M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1", text: "↻" },
    repeatOne: { line: "M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1M11 10.5l1.5-1v5", text: "↻¹" },
    link: { line: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1", text: "⧉" },
  };

  function Icon({ name, size, tint }) {
    const icon = ICONS[name];
    if (!Svg || !Path) return h(RN.Text, { style: { color: tint, fontSize: size * 0.8 } }, icon.text);
    return h(Svg, { width: size, height: size, viewBox: "0 0 24 24" },
      h(Path, icon.fill
        ? { d: icon.fill, fill: tint }
        : { d: icon.line, fill: "none", stroke: tint, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }));
  }

  function Tap({ onPress, style, children }) {
    const scale = React.useRef(new RN.Animated.Value(1)).current;
    const to = (value) => RN.Animated.spring(scale, { toValue: value, speed: 24, bounciness: 6, useNativeDriver: false }).start();
    return h(RN.Pressable, { onPress, hitSlop: 6, onPressIn: () => to(0.86), onPressOut: () => to(1) },
      h(RN.Animated.View, { style: [style, { transform: [{ scale }] }] }, children));
  }

  // Seek bar that follows the finger and seeks the moment it lifts.
  function Scrubber({ state, colors, showTimes, remaining }) {
    const fill = React.useRef(new RN.Animated.Value(0)).current;
    const knob = React.useRef(new RN.Animated.Value(1)).current;
    const width = React.useRef(0);
    const start = React.useRef(0);
    const drag = React.useRef(null);
    const latest = React.useRef(state);
    latest.current = state;
    const [, setTick] = React.useState(0);

    const move = (x) => {
      const ratio = width.current ? Math.min(Math.max(x / width.current, 0), 1) : 0;
      drag.current = ratio;
      fill.setValue(ratio);
      setTick((n) => n + 1);
    };
    const grow = (value) => RN.Animated.spring(knob, { toValue: value, speed: 24, useNativeDriver: false }).start();
    const finish = (commit) => {
      const ratio = drag.current;
      drag.current = null;
      grow(1);
      if (commit && ratio !== null) seekTo(latest.current, ratio * latest.current.duration);
      else setTick((n) => n + 1);
    };
    const responder = React.useRef(null);
    responder.current ??= RN.PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => { start.current = e.nativeEvent.locationX; grow(1.35); move(start.current); },
      onPanResponderMove: (e, g) => move(start.current + g.dx),
      onPanResponderRelease: () => finish(true),
      onPanResponderTerminate: () => finish(false),
    });

    React.useEffect(() => {
      if (drag.current !== null || !state.duration) return;
      const ahead = state.playing ? 1000 : 0;
      RN.Animated.timing(fill, {
        toValue: Math.min((state.position + ahead) / state.duration, 1),
        duration: state.playing ? 1000 : 200,
        easing: RN.Easing?.linear,
        useNativeDriver: false,
      }).start();
    });

    const shown = drag.current !== null ? drag.current * state.duration : state.position;
    const along = fill.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] });
    const stamp = (value) => h(RN.Text, { style: { color: colors.muted, fontSize: 11, fontVariant: ["tabular-nums"] } }, value);

    return h(RN.View, null,
      h(RN.View, {
        ...responder.current.panHandlers,
        onLayout: (e) => { width.current = e.nativeEvent.layout.width; },
        style: { height: 24, justifyContent: "center" },
      },
        h(RN.View, { pointerEvents: "none", style: { height: 6, borderRadius: 3, overflow: "hidden" } },
          h(RN.View, { style: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.muted, opacity: 0.28 } }),
          h(RN.Animated.View, { style: { height: 6, width: along, backgroundColor: colors.accent } })),
        h(RN.Animated.View, { pointerEvents: "none", style: {
          position: "absolute", left: along, marginLeft: -7, top: 5, width: 14, height: 14, borderRadius: 7,
          backgroundColor: colors.text, transform: [{ scale: knob }],
          shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 3, shadowOffset: { width: 0, height: 1 },
        } })),
      showTimes ? h(RN.View, { style: { flexDirection: "row", justifyContent: "space-between" } },
        stamp(time(shown)),
        stamp(remaining ? "-" + time(state.duration - shown) : time(state.duration))) : null);
  }

  function Player({ floating }) {
    useRefresh();
    const [, setTick] = React.useState(0);
    React.useEffect(() => {
      const id = setInterval(() => setTick((n) => n + 1), 1000);
      return () => clearInterval(id);
    }, []);

    const state = playback();
    const isOpen = !floating || get("open");
    const [height, setHeight] = React.useState(84);
    const open = React.useRef(new RN.Animated.Value(isOpen ? 1 : 0)).current;
    const size = React.useRef(new RN.Animated.Value(84)).current;
    React.useEffect(() => { glide(open, isOpen ? 1 : 0); }, [isOpen]);
    React.useEffect(() => { glide(size, height, 420); }, [height]);

    // Swipe up on the tab to open, down on the card to close. The card follows the finger.
    const openRef = React.useRef(isOpen);
    openRef.current = isOpen;
    const swipe = React.useRef(null);
    swipe.current ??= RN.PanResponder.create({
      onMoveShouldSetPanResponder: (e, g) => floating && Math.abs(g.dy) > 8 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (e, g) => open.setValue(Math.min(Math.max((openRef.current ? 1 : 0) - g.dy / 100, 0), 1)),
      onPanResponderRelease: (e, g) => {
        const next = g.dy < -30 ? true : g.dy > 30 ? false : openRef.current;
        glide(open, next ? 1 : 0);
        set("open", next);
      },
      onPanResponderTerminate: () => glide(open, openRef.current ? 1 : 0),
    });

    if (floating && (!get("floating") || !state || (get("hidePaused") && !state.playing))) return null;

    const colors = palette();
    const apple = get("style") === "apple";
    const glass = get("surface") === "glass";
    const useDylib = glass && !LiquidGlass && get("dylib");
    const useNative = (glass && !!LiquidGlass) || useDylib;

    const cover = state?.track.album?.image?.url ?? state?.track.album?.images?.[0]?.url;
    const artist = (state?.track.artists ?? []).map((a) => a.name).join(", ");
    const line = (value, style) => h(RN.Text, { numberOfLines: 1, style }, value);
    const glow = { shadowColor: colors.accent, shadowOpacity: 0.75, shadowRadius: 9, shadowOffset: { width: 0, height: 0 } };

    const button = (name, icon, onPress, tint = colors.text, lit = true) =>
      h(Tap, { key: name, onPress, style: [{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }, lit ? glow : null] },
        h(Icon, { name, size: icon, tint }));

    const art = (side, radius) => h(RN.View, { key: "art", style: [glow, { borderRadius: radius }] },
      h(RN.Image, { source: { uri: cover }, style: { width: side, height: side, borderRadius: radius } }));

    let content;
    if (!state) {
      content = line("شغل أغنية في Spotify عشان تظهر هنا", { color: colors.text, textAlign: "center", paddingVertical: 8 });
    } else {
      const toggle = () => { expanded = !expanded; refresh(); };
      const controls = [
        button("prev", 26, () => skip("previous")),
        button(state.playing ? "pause" : "play", 28, () => togglePlay(state)),
        button("next", 26, () => skip("next")),
      ];
      const bar = get("progress")
        ? h(Scrubber, { key: "bar", state, colors, showTimes: expanded, remaining: apple })
        : null;
      const titles = (big) => h(RN.Pressable, {
        key: "titles", onPress: toggle,
        style: big ? { alignItems: apple ? "flex-start" : "center", alignSelf: "stretch" } : { flex: 1, marginRight: 8 },
      },
        line(state.track.name, { color: colors.text, fontSize: big ? 19 : 16, fontWeight: "600" }),
        line(artist, { color: colors.muted, fontSize: big ? 14 : 12, marginTop: 2 }));

      content = expanded
        ? [
          h(RN.Pressable, { key: "cover", onPress: toggle, style: { alignItems: "center", marginBottom: 16 } }, cover ? art(apple ? 248 : 200, 16) : null),
          titles(true),
          h(RN.View, { key: "seek", style: { marginTop: 8 } }, bar),
          h(RN.View, { key: "controls", style: { flexDirection: "row", justifyContent: "space-evenly", marginTop: 4 } }, controls),
          h(RN.View, { key: "more", style: { flexDirection: "row", justifyContent: "space-evenly", marginTop: 4 } },
            button("shuffle", 22, async () => {
              if (await press("PUT", "shuffle?state=" + !shuffle)) { shuffle = !shuffle; refresh(); }
            }, shuffle ? colors.accent : colors.muted, shuffle),
            button(repeat === 2 ? "repeatOne" : "repeat", 22, async () => {
              const next = (repeat + 1) % 3;
              if (await press("PUT", "repeat?state=" + ["off", "context", "track"][next])) { repeat = next; refresh(); }
            }, repeat ? colors.accent : colors.muted, repeat > 0),
            button("link", 22, () => {
              metro.common.clipboard?.setString?.("https://open.spotify.com/track/" + state.track.id);
              toast("الرابط اتنسخ");
            }, colors.muted, false)),
        ]
        : h(RN.View, { style: { flexDirection: "row", alignItems: "center" } },
          cover ? h(RN.Pressable, { onPress: toggle, style: { marginRight: 12 } }, art(56, 12)) : null,
          h(RN.View, { style: { flex: 1 } },
            h(RN.View, { style: { flexDirection: "row", alignItems: "center" } }, titles(false), controls),
            bar));
    }

    // Blurred artwork stands in for glass, and colors the Apple Music style.
    const backdrop = cover && !useNative && (glass || apple)
      ? h(RN.Image, { source: { uri: cover }, blurRadius: 40, style: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: glass ? 0.4 : 0.3 } })
      : null;

    const corners = open.interpolate({ inputRange: [0, 1], outputRange: [0, 24], extrapolate: "clamp" });
    const card = {
      height: RN.Animated.add(TAB, RN.Animated.multiply(open, RN.Animated.subtract(size, TAB))),
      borderTopLeftRadius: 24, borderTopRightRadius: 24,
      borderBottomLeftRadius: corners, borderBottomRightRadius: corners,
      overflow: "hidden",
      borderWidth: glass && !useNative ? 1 : 0,
      borderColor: "rgba(255,255,255,0.18)",
    };
    const place = floating
      ? {
        position: "absolute", left: 12, right: 12, zIndex: 999, elevation: 20,
        bottom: open.interpolate({ inputRange: [0, 1], outputRange: [get("anchor"), get("anchor") + GAP], extrapolate: "clamp" }),
      }
      : { margin: 12 };

    return h(RN.Animated.View, {
      ...swipe.current.panHandlers,
      style: [place, { shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }],
    },
      h(RN.Animated.View, { style: card },
        useDylib ? h(RN.View, {
          testID: "liquid-glass:24", collapsable: false, pointerEvents: "none",
          style: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
        })
          : useNative ? h(LiquidGlass, { effect: "regular", pointerEvents: "none", style: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: 24 } })
            : h(RN.View, { pointerEvents: "none", style: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.surface, opacity: glass ? 0.82 : 1 } }),
        backdrop,
        // Content keeps its natural height so the card can measure it and grow to fit.
        h(RN.Animated.View, {
          pointerEvents: isOpen ? "auto" : "none",
          onLayout: (e) => { const next = Math.ceil(e.nativeEvent.layout.height); if (next !== height) setHeight(next); },
          style: {
            position: "absolute", top: 0, left: 0, right: 0, paddingHorizontal: 14, paddingTop: 16, paddingBottom: 12,
            opacity: open.interpolate({ inputRange: [0, 0.55, 1], outputRange: [0, 0, 1], extrapolate: "clamp" }),
          },
        }, content),
        floating ? h(RN.Pressable, {
          onPress: () => set("open", !isOpen), hitSlop: 10,
          style: { position: "absolute", top: 0, alignSelf: "center", width: 80, height: isOpen ? 16 : TAB, alignItems: "center", justifyContent: "center" },
        }, h(RN.View, { style: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.text, opacity: isOpen ? 0.3 : 0.85 } })) : null));
  }

  function Settings() {
    useRefresh();
    const colors = palette();
    const label = (value) => h(RN.Text, { style: { color: colors.text, fontSize: 15, flex: 1 } }, value);
    const row = (title, ...right) => h(RN.View, { key: title, style: { flexDirection: "row", alignItems: "center", minHeight: 52 } }, label(title), ...right);
    const toggle = (title, key) => row(title, h(RN.Switch, { value: get(key), onValueChange: (v) => set(key, v) }));
    const chip = (key, value, text, tint) => h(Tap, {
      key: value,
      onPress: () => set(key, value),
      style: {
        marginLeft: 8, minWidth: 36, height: 34, paddingHorizontal: tint ? 0 : 12, borderRadius: 17,
        alignItems: "center", justifyContent: "center",
        backgroundColor: tint ?? colors.surface,
        borderWidth: 2, borderColor: get(key) === value ? colors.text : "transparent",
      },
    }, text ? h(RN.Text, { style: { color: colors.text, fontSize: 13 } }, text) : null);
    const step = (sign, amount) => h(Tap, {
      key: sign,
      onPress: () => set("anchor", Math.min(500, Math.max(20, get("anchor") + amount))),
      style: { marginLeft: 8, width: 36, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
    }, h(RN.Text, { style: { color: colors.text, fontSize: 18 } }, sign));

    return h(RN.ScrollView, { contentContainerStyle: { padding: 16, paddingBottom: 60 } },
      h(Player, { floating: false }),
      row("الاستايل", chip("style", "discord", "Discord"), chip("style", "apple", "Apple Music")),
      row("الخلفية", chip("surface", "discord", "ثيم ديسكورد"), chip("surface", "glass", "زجاج")),
      row("اللون", chip("accent", "auto", "تلقائي"), chip("accent", "#5865f2", null, "#5865f2"), chip("accent", "#1db954", null, "#1db954"), chip("accent", "#eb459e", null, "#eb459e")),
      toggle("زجاج أصلي (محتاج LiquidGlass.dylib)", "dylib"),
      toggle("المشغل العايم", "floating"),
      toggle("شريط التقدم", "progress"),
      toggle("إخفاء المشغل وقت الإيقاف", "hidePaused"),
      row("المكان من تحت: " + get("anchor"), step("-", -4), step("+", 4)),
      h(RN.Text, { style: { color: colors.muted, marginTop: 16, fontSize: 12 } }, "الإصدار " + VERSION + " | العايم: " + mounted));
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
