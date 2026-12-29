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

  return {
    onLoad() {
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
      unregister.splice(0).forEach((off) => off());
    },
  };
})()
