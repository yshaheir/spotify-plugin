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
  const VERSION = "3.0.0";
  const seen = new Set();
  let anchor = null;
  let unpatchJsx = [];
  let expandedState = false;
  let shuffle = false;
  let repeat = 0;
  let last;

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
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };

  const glass = {
    backgroundColor: "rgba(30,32,36,0.82)",
    borderColor: "rgba(255,255,255,0.22)",
    borderWidth: 1,
    borderRadius: 26,
    overflow: "hidden",
    padding: 12,
  };

  function Player({ floating }) {
    const [, setTick] = React.useState(0);
    const width = React.useRef(0);
    const redraw = () => setTick((n) => n + 1);
    React.useEffect(() => {
      const id = setInterval(redraw, 1000);
      return () => clearInterval(id);
    }, []);

    const track = SpotifyStore?.getTrack?.();
    if (track) {
      const stamps = SpotifyStore.getActivity?.()?.timestamps;
      const duration = track.duration ?? (stamps ? stamps.end - stamps.start : 0);
      const position = stamps ? Math.min(Math.max(Date.now() - stamps.start, 0), duration) : 0;
      last = { track, duration, position };
    }

    const place = floating ? { position: "absolute", left: 10, right: 10, bottom: 100, zIndex: 999, elevation: 20 } : { margin: 10 };
    const text = (value, style) => h(RN.Text, { numberOfLines: 1, style }, value);

    // The floating bar stays hidden until something has played.
    if (!last) {
      if (floating) return null;
      return h(RN.View, { style: [glass, place] }, text("شغل أغنية في Spotify عشان تظهر هنا", { color: "#fff" }));
    }

    const expanded = expandedState;
    const toggle = () => {
      RN.LayoutAnimation?.configureNext?.(RN.LayoutAnimation.Presets.spring);
      expandedState = !expandedState;
      redraw();
    };

    const album = last.track.album;
    const cover = album?.image?.url ?? album?.images?.[0]?.url;
    const artist = (last.track.artists ?? []).map((a) => a.name).join(", ");
    const percent = last.duration ? (last.position / last.duration) * 100 : 0;

    const button = (key, label, onPress, color = "#fff", size = 22) =>
      h(RN.Pressable, { key, onPress, hitSlop: 6, style: { paddingHorizontal: 10, paddingVertical: 6 } },
        h(RN.Text, { style: { color, fontSize: size } }, label));

    const controls = [
      button("prev", "⏮︎", () => press("POST", "previous"), "#fff", expanded ? 30 : 22),
      button("play", track ? "⏸︎" : "▶︎", () => press("PUT", track ? "pause" : "play"), "#fff", expanded ? 36 : 24),
      button("next", "⏭︎", () => press("POST", "next"), "#fff", expanded ? 30 : 22),
    ];

    const seek = (event) => {
      if (!width.current || !last.duration) return;
      const ratio = Math.min(Math.max(event.nativeEvent.locationX / width.current, 0), 1);
      press("PUT", "seek?position_ms=" + Math.round(ratio * last.duration));
    };

    const bar = h(RN.Pressable, {
      key: "bar",
      onPress: seek,
      onLayout: (e) => { width.current = e.nativeEvent.layout.width; },
      style: { paddingVertical: 8 },
    },
      h(RN.View, { pointerEvents: "none", style: { height: expanded ? 6 : 3, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.25)", overflow: "hidden" } },
        h(RN.View, { style: { height: "100%", width: percent + "%", backgroundColor: "#1db954" } })));

    const times = h(RN.View, { key: "times", style: { flexDirection: "row", justifyContent: "space-between" } },
      text(time(last.position), { color: "#ddd", fontSize: 10 }),
      text(time(last.duration), { color: "#ddd", fontSize: 10 }));

    const art = (size) => cover
      ? h(RN.Image, { source: { uri: cover }, style: { width: size, height: size, borderRadius: size / 8 } })
      : null;

    const titles = (center) => h(RN.View, { style: center ? { alignSelf: "stretch", alignItems: "center", marginTop: 10 } : { flex: 1, marginHorizontal: 10 } },
      text(last.track.name, { color: "#fff", fontWeight: "700", fontSize: center ? 17 : 14 }),
      text(artist, { color: "#ddd", fontSize: center ? 14 : 12 }));

    const header = h(RN.Pressable, { key: "header", onPress: toggle, style: expanded ? { alignItems: "center" } : { flexDirection: "row", alignItems: "center" } },
      art(expanded ? 210 : 48),
      titles(expanded),
      expanded ? null : controls);

    const extra = expanded ? [
      h(RN.View, { key: "main", style: { flexDirection: "row", justifyContent: "center", alignItems: "center" } }, controls),
      h(RN.View, { key: "more", style: { flexDirection: "row", justifyContent: "space-around" } },
        button("shuffle", "🔀︎", async () => {
          if (await press("PUT", "shuffle?state=" + !shuffle)) { shuffle = !shuffle; redraw(); }
        }, shuffle ? "#1db954" : "#fff"),
        button("repeat", repeat === 2 ? "🔂︎" : "🔁︎", async () => {
          const next = (repeat + 1) % 3;
          if (await press("PUT", "repeat?state=" + ["off", "context", "track"][next])) { repeat = next; redraw(); }
        }, repeat ? "#1db954" : "#fff"),
        button("link", "🔗︎", () => {
          metro.common.clipboard?.setString?.("https://open.spotify.com/track/" + last.track.id);
          toast("الرابط اتنسخ");
        })),
    ] : null;

    return h(RN.View, { style: [glass, place] },
      // Blurred cover behind the card for a frosted glass look.
      cover ? h(RN.Image, { source: { uri: cover }, blurRadius: 30, style: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: 0.45 } }) : null,
      header, bar, times, extra);
  }

  function Settings() {
    return h(RN.View, null,
      h(RN.Text, { style: { color: "#999", margin: 10 } },
        "الإصدار " + VERSION + " | مكان المشغل: " + (anchor ?? "لسه") + " | " + ([...seen].join(", ") || "لا يوجد")),
      h(Player, { floating: false }));
  }

  // Puts the floating player next to the bottom user bar (YouBar) when Discord creates it.
  function mount() {
    const runtime = metro.findByProps("jsx", "jsxs");
    if (!runtime) return toast("مش قادر أحط المشغل، هتلاقيه في إعدادات الإضافة");
    const hook = ([type], element) => {
      if (!type || typeof type === "string") return;
      const name = type.displayName || type.name || type.type?.name || type.render?.name;
      if (!name || !name.startsWith("YouBar")) return;
      seen.add(name);
      if (/Button|Icon|Inbox|Sheet|Avatar|Status|Context|Provider/.test(name)) return;
      anchor ??= name;
      if (name !== anchor) return;
      return h(React.Fragment, { key: element.key }, element, h(Player, { floating: true }));
    };
    unpatchJsx = ["jsx", "jsxs"].map((method) => vendetta.patcher.after(method, runtime, hook));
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
      unpatchJsx.splice(0).forEach((off) => off());
      unregister.splice(0).forEach((off) => off());
    },
  };
})()
