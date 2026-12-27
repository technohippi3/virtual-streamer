// Local controls. Public chat is read-only, even when a text draft is ready.
(() => {
  const el = (id) => document.getElementById(id);
  const post = (path) =>
    fetch(path, { method: "POST", headers: { "X-Rehearsal": "local" } });
  const auto = el("auto-voice"),
    connect = el("connect-chat"),
    notice = el("feed-note");
  const list = el("audience-list");
  let connected = false,
    saved = "";
  function controls() {
    auto.disabled = !connected || running || !enabled;
    if (!connected) auto.checked = false;
    for (const b of list.querySelectorAll("button"))
      b.disabled = !connected || !onShow || busy || muted;
  }
  async function read() {
    const response = await fetch("/audience");
    if (!response.ok) throw Error();
    const result = await response.json();
    if (!result) return false;
    el("audience").hidden = false;
    connected = result.connected;
    connect.textContent = connected ? "Disconnect chat" : "Connect chat";
    el("feed-status").textContent = result.status;
    const key = result.items.map((i) => i.token).join();
    if (key !== saved) {
      saved = key;
      list.replaceChildren();
      for (const item of result.items) {
        const li = document.createElement("li");
        li.append(item.text, document.createElement("br"));
        for (const [mode, title] of [
          ["voice", "On air"],
          ["draft", "Draft text"],
        ]) {
          const b = document.createElement("button");
          b.textContent = title;
          b.onclick = async () => {
            b.disabled = true;
            try {
              const r = await post(
                "/audience?action=" +
                  mode +
                  "&token=" +
                  encodeURIComponent(item.token),
              );
              notice.textContent = r.ok
                ? ""
                : r.status === 410
                  ? "Message expired."
                  : "No opening right now. Check the voice and show budget.";
              await read();
            } catch {
              notice.textContent = "Check the local service.";
            }
          };
          li.append(b);
        }
        list.append(li);
      }
    }
    controls();
    return true;
  }
  connect.onclick = async () => {
    connect.disabled = true;
    try {
      const r = await post(
        "/audience?action=" + (connected ? "disconnect" : "connect"),
      );
      if (!r.ok) throw Error();
      await read();
    } catch {
      notice.textContent = "Could not update the connection.";
    } finally {
      connect.disabled = false;
    }
  };
  async function refreshInbox() {
    try {
      if (!(await read())) return;
    } catch {
      connected = false;
      controls();
      el("feed-status").textContent = "Studio offline";
    }
    setTimeout(refreshInbox, 2000);
  }
  void refreshInbox();
  let timeline,
    seekable = false;
  const slider = el("set-position"),
    jump = el("next-mix");
  events.addEventListener("message", (e) => {
    const s = JSON.parse(e.data);
    if (s.cmd === "decks") return;
    if (s.cmd === "react" && s.kind === "request")
      loadRequests().catch(() => {});
    if (["start", "init", "stop", "ended"].includes(s.cmd)) {
      timeline = s.prepared ? s.score : undefined;
      seekable = !!(timeline && s.rehearsal);
      slider.disabled = jump.disabled = !seekable;
      if (timeline)
        el("decks").textContent = seekable
          ? "Music only · No API calls"
          : "Prepared music · Connected host";
      if (!timeline) {
        slider.value = "0";
        highlighted = -1;
        el("queue")
          .querySelector("[aria-current]")
          ?.removeAttribute("aria-current");
        el("play-time").textContent = "Prepared music";
      }
      auto.checked = !!s.autoAudience;
    }
    controls();
  });
  const position = () =>
    Math.max(
      0,
      Number(f.contentDocument?.querySelector("#stage")?.dataset.position) || 0,
    );
  const time = (t) =>
    [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":");
  let highlighted = -1;
  setInterval(() => {
    if (!timeline) return;
    const t = position();
    const index = timeline.starts.findLastIndex((n) => n <= t);
    if (index !== highlighted) {
      const list = el("queue").querySelector("ol");
      const row = list?.children[index];
      if (row) {
        list.querySelector("[aria-current]")?.removeAttribute("aria-current");
        row.setAttribute("aria-current", "true");
        list.scrollTop = row.offsetTop - list.children[0].offsetTop - 40;
        highlighted = index;
      }
    }
    el("play-time").textContent =
      time(t) +
      " / " +
      time(timeline.length) +
      " · Track " +
      (index + 1) +
      " of " +
      timeline.starts.length;
    if (!slider.matches(":active")) slider.value = String(Math.floor(t));
  }, 500);
  async function seek(seconds) {
    if (!seekable) return;
    const result = await post("/seek?seconds=" + seconds);
    if (!result.ok)
      el("status").textContent =
        "Seeking is only available during music rehearsal.";
  }
  slider.onchange = () => seek(slider.value);
  jump.onclick = () =>
    seek(
      Math.max(0, (timeline.starts.find((t) => t > position() + 4) ?? 0) - 3),
    );
})();
