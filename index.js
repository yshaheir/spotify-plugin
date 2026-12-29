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
  let patch;
  let last;

  const toast = (text) => vendetta.ui.toasts.showToast(text);

  async function press(method, path) {
    try {
      const { error } = await call(method, path);
      if (error) toast(error);
    } catch (e) {
      logger.error(String(e));
      toast("حصل خطأ: " + (e?.message ?? e));
    }
  }

  const time = (ms) => {
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };

  function Player() {
    const [, setTick] = React.useState(0);
    React.useEffect(() => {
      const id = setInterval(() => setTick((n) => n + 1), 1000);
      return () => clearInterval(id);
    }, []);

    const track = SpotifyStore?.getTrack?.();
    if (track) {
      const stamps = SpotifyStore.getActivity?.()?.timestamps;
      const duration = track.duration ?? (stamps ? stamps.end - stamps.start : 0);
      const position = stamps ? Math.min(Math.max(Date.now() - stamps.start, 0), duration) : 0;
      last = { track, duration, position };
    }

    const card = { backgroundColor: "#181818", borderRadius: 12, margin: 8, padding: 10 };
    const text = (value, style) => h(RN.Text, { numberOfLines: 1, style }, value);
    if (!last) return h(RN.View, { style: card }, text("🎵 شغل أغنية في Spotify عشان تظهر هنا", { color: "#b3b3b3" }));

    const album = last.track.album;
    const cover = album?.image?.url ?? album?.images?.[0]?.url;
    const artist = (last.track.artists ?? []).map((a) => a.name).join(", ");
    const percent = last.duration ? (last.position / last.duration) * 100 : 0;

    const button = (icon, onPress) =>
      h(RN.Pressable, { key: icon, onPress, hitSlop: 6, style: { paddingHorizontal: 8, paddingVertical: 4 } },
        h(RN.Text, { style: { color: "#fff", fontSize: 22 } }, icon));

    return h(RN.View, { style: card },
      h(RN.View, { style: { flexDirection: "row", alignItems: "center" } },
        cover ? h(RN.Image, { source: { uri: cover }, style: { width: 44, height: 44, borderRadius: 6 } }) : null,
        h(RN.View, { style: { flex: 1, marginHorizontal: 8 } },
          text(last.track.name, { color: "#fff", fontWeight: "600" }),
          text(artist, { color: "#b3b3b3", fontSize: 12 })),
        button("⏮︎", () => press("POST", "previous")),
        button(track ? "⏸︎" : "▶︎", () => press("PUT", track ? "pause" : "play")),
        button("⏭︎", () => press("POST", "next"))),
      h(RN.View, { style: { height: 3, backgroundColor: "#404040", borderRadius: 2, marginTop: 8 } },
        h(RN.View, { style: { height: 3, width: percent + "%", backgroundColor: "#1db954", borderRadius: 2 } })),
      h(RN.View, { style: { flexDirection: "row", justifyContent: "space-between", marginTop: 2 } },
        text(time(last.position), { color: "#b3b3b3", fontSize: 10 }),
        text(time(last.duration), { color: "#b3b3b3", fontSize: 10 })));
  }

  // Draws the player above the DM list.
  function mount() {
    const list = globalThis.bunny?.metro?.findByFilePath?.(
      "modules/main_tabs_v2/native/tabs/messages/MessagesFastestList.tsx")?.default;
    const target = list?.type?.render ? [list.type, "render"]
      : list?.render ? [list, "render"]
      : typeof list?.type === "function" ? [list, "type"] : null;
    if (!target) return toast("مكان المشغل مش موجود، هتلاقيه في إعدادات الإضافة");
    patch = vendetta.patcher.after(target[1], target[0], (_, ret) =>
      h(RN.View, { style: { flex: 1 } }, h(Player), ret));
  }

  return {
    settings: Player,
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
      patch?.();
      patch = undefined;
      unregister.splice(0).forEach((off) => off());
    },
  };
})()
