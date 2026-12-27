const titleSwitch = document.querySelector("#show-titles");
titleSwitch.onchange = async () => {
  const choice = titleSwitch.checked;
  titleSwitch.disabled = true;
  try {
    const r = await fetch("/titles?show=" + (choice ? "yes" : "no"), {
      method: "POST",
      headers: { "X-Rehearsal": "local" },
    });
    if (!r.ok) throw Error();
  } catch {
    titleSwitch.checked = !choice;
    statusEl.textContent = "Could not update the deck titles.";
  } finally {
    titleSwitch.disabled = false;
  }
};
const rehearse = document.querySelector("#rehearse");
let rehearsing = false;
rehearse.onclick = async () => {
  rehearse.disabled = true;
  try {
    await f.contentWindow.monitorPreview(monitor.checked);
    const res = await fetch("/mix", {
      method: "POST",
      headers: { "X-Rehearsal": "local" },
    });
    if (!res.ok) throw Error();
  } catch {
    progress.textContent = "Could not start playback.";
    chatRefresh();
  }
};
const chatForm = document.querySelector("#chat"),
  viewer = document.querySelector("#viewer"),
  send = document.querySelector("#send"),
  cancel = document.querySelector("#cancel"),
  progress = document.querySelector("#progress"),
  answer = document.querySelector("#answer"),
  incoming = document.querySelector("#incoming");
const hostChoice = document.querySelector("#director"),
  go = document.querySelector("#go"),
  paid = document.querySelector("#paid"),
  consent = document.querySelector("#consent"),
  usage = document.querySelector("#usage");
let onShow = false;
let limits = {};
hostChoice.onchange = () => {
  paid.checked = false;
  chatRefresh();
};
paid.onchange = () => chatRefresh();
go.onclick = async () => {
  go.disabled = true;
  const params = new URLSearchParams({ model: hostChoice.value });
  const auto = document.querySelector("#auto-voice");
  if (auto.checked && !auto.disabled) params.set("audience", "voice");
  auto.checked = false;
  if (paid.checked) {
    params.set("paid", "once");
    params.set("budget", "cent");
  }
  paid.checked = false;
  try {
    await f.contentWindow.monitorPreview(monitor.checked);
    const r = await fetch("/show?" + params, {
      method: "POST",
      headers: { "X-Rehearsal": "local" },
    });
    if (!r.ok) throw Error();
  } catch {
    progress.textContent =
      "Could not start the show. Check the model and voice.";
    chatRefresh();
  }
};
for (const b of document.querySelectorAll("[data-reaction]"))
  b.onclick = () =>
    fetch("/react?kind=" + b.dataset.reaction, {
      method: "POST",
      headers: { "X-Rehearsal": "local" },
    });
let busy = false,
  enabled = false;
const replan = document.querySelector("#replan"),
  shortSet = document.querySelector("#short-set"),
  includeRequests = document.querySelector("#include"),
  planStatus = document.querySelector("#plan-status");
let planning = false;
function showQueue({ displays, length, returns, callLimits }) {
  limits = callLimits;
  const queue = document.querySelector("#queue");
  document.querySelector("#description").textContent = displays.length
    ? length / 60 +
      " minutes · " +
      displays.length +
      " tracks · " +
      returns +
      " likely energy changes"
    : "Two minutes in the booth. She can talk, answer chat or let the moment pass.";
  const list = document.createElement("ol");
  for (const track of displays) {
    const row = document.createElement("li");
    row.textContent = track.title;
    list.append(row);
  }
  queue.replaceChildren(
    displays.length ? list : "Voice only · No music queued",
  );
  replan.textContent = length === 900 ? "Replan 15 min" : "Plan 15 min";
  shortSet.hidden = length !== 900;
  paid.checked = false;
}
async function planNext(minutes) {
  planning = true;
  planStatus.textContent = "Checking the music…";
  chatRefresh();
  try {
    const params = new URLSearchParams({
      minutes,
      include: includeRequests.checked ? "yes" : "no",
    });
    const res = await fetch("/program?" + params, {
      method: "POST",
      headers: { "X-Rehearsal": "local" },
    });
    if (!res.ok) throw Error();
    includeRequests.checked = false;
    planStatus.textContent = "";
  } catch {
    planStatus.textContent =
      "Set unchanged. Check the prepared files and try again in standby.";
  } finally {
    planning = false;
    chatRefresh();
  }
}
replan.onclick = () => planNext(15);
shortSet.onclick = () => planNext(5);
function isSongRequest(message) {
  return /^!request\b/i.test(message);
}
function sendLabel() {
  send.textContent = isSongRequest(viewer.value.trim())
    ? "Request song"
    : onShow
      ? "Send"
      : "Send · 1 paid call";
}
viewer.oninput = sendLabel;
function chatRefresh() {
  replan.disabled =
    shortSet.disabled =
    includeRequests.disabled =
      running || busy || auditioning || planning;

  rehearse.disabled = planning || running || busy || muted || auditioning;
  const locked =
    planning || busy || !enabled || muted || auditioning || rehearsing;
  viewer.disabled = locked;
  hostChoice.disabled = locked || running;
  consent.hidden = running;
  document.querySelector("#allowance").textContent =
    limits[hostChoice.value] ?? 5;
  go.disabled = locked || running || !hostChoice.value || !paid.checked;
  send.disabled = locked;
  sendLabel();
  cancel.hidden = !busy;
  if (busy) {
    audition.disabled = true;
    document.querySelector('button[data-cmd="start"]').disabled = true;
  }
}
fetch("/chat")
  .then((r) => r.json())
  .then(
    ({
      reason,
      tracks,
      mixxx,
      prepared,
      reviewMs,
      length,
      returns,
      displays,
      canPlan,
      poolCount,
      showModels: paidIds,
      callLimits,
    }) => {
      showQueue({ displays, length, returns, callLimits });
      document.querySelector("#planner").hidden = !canPlan;
      document.querySelector("#pool-count").textContent =
        poolCount + " prepared";
      document.querySelector("#mixer").hidden = !(mixxx || prepared);
      if (prepared) {
        document.querySelector("#jump").hidden = false;
        document.querySelector("#rehearse").textContent = "Play prepared set";
        document.querySelector("#decks").textContent =
          "Music only · No API calls";
        document.querySelector("#set-position").max = String(
          Math.floor(length - 1),
        );
      }
      document.querySelector("#review-note").textContent =
        "At least " + reviewMs / 1000 + "s to cancel speech.";
      for (const id of paidIds) {
        const label =
          {
            "deepseek/deepseek-v4.1-flash-1214": "DeepSeek 1214",
            "moonshotai/kimi-k3.2-flash": "Kimi K3.2 Flash",
            "z-ai/glm-5.3-flash": "GLM 5.3 Flash",
          }[id] ?? id;
        hostChoice.add(new Option(label + " · paid", id));
      }
      document.querySelector("#title-option").hidden = !tracks.length;
      enabled = !reason;
      document.querySelector("#show-controls").hidden = !enabled;
      document.querySelector("#chat").hidden = !enabled;
      const offline = document.querySelector("#offline");
      offline.hidden = enabled;
      offline.textContent = reason ?? "";
      if (!enabled && !displays.length) {
        document.querySelector("#description").textContent =
          "Try Preview voice to check the mouth movement. For a two-minute sound check, turn on local monitoring and choose Start take.";
        document.querySelector("#host").hidden = true;
      }
      progress.textContent =
        reason ||
        "Each test message uses the selected model. Song requests stay local.";
      chatRefresh();
    },
  )
  .catch(() => (progress.textContent = "Chat controls unavailable."));
function settle(label) {
  clearInterval(countdown);
  busy = false;
  progress.textContent = label;
  refresh();
  chatRefresh();
}
let turn = 0,
  countdown;
events.addEventListener("message", (event) => {
  const s = JSON.parse(event.data);
  if (s.cmd === "program") {
    showQueue(s);
    receipt.textContent = "";
    chatRefresh();
    loadRequests().catch(() => {});
    return;
  }
  if (s.cmd === "init" || s.cmd === "titles")
    titleSwitch.checked = s.showTitles;
  if (s.cmd === "decks" || s.cmd === "titles") return;
  if (s.cmd === "warming" || s.cmd === "start" || s.cmd === "init")
    rehearsing = !!s.rehearsal;
  if (!s.playing) rehearsing = false;
  onShow = !!s.hostModel;
  if (onShow) hostChoice.value = s.hostModel;
  usage.textContent = onShow
    ? s.budgetStopped
      ? "Paid calls stopped. Unexpected model usage."
      : s.used +
        " of " +
        s.limit +
        " decisions used · $" +
        s.spent.toFixed(6) +
        " reported"
    : "";
  if (["init", "stop", "ended", "start"].includes(s.cmd)) {
    paid.checked = false;
    answer.textContent = "";
    incoming.textContent = "";
  }
  switch (s.cmd) {
    case "thinking":
      busy = true;
      if (s.audience) {
        incoming.textContent = s.audience;
        answer.textContent = "";
      }
      if (s.automatic) {
        incoming.textContent = s.action;
        answer.textContent = "";
      }
      progress.textContent = s.textOnly
        ? "Drafting a private reply…"
        : "Thinking and preparing voice…";
      break;
    case "draft":
      answer.textContent = s.line;
      settle("Private draft · Copy to chat if you choose.");
      break;
    case "review": {
      answer.textContent = s.line;
      clearInterval(countdown);
      const due = performance.now() + (s.delay ?? 4000);
      const update = () => {
        const left = Math.max(0, Math.ceil((due - performance.now()) / 1000));
        progress.textContent =
          (left ? "Speaking in " + left + "s" : "Preparing playback") +
          " · " +
          s.engine;
      };
      update();
      countdown = setInterval(update, 250);
      break;
    }
    case "speak":
      clearInterval(countdown);
      progress.textContent = s.playing
        ? "Reply sent to the scene."
        : "Speaking in the dashboard only.";
      break;
    case "finished":
      settle("Ready for another message.");
      break;
    case "passed":
      settle(s.text || "The host passed.");
      break;
    case "init":
    case "skip":
    case "cancel":
    case "stop":
    case "ended":
    case "mute":
    case "start":
      if (busy) {
        turn++;
        settle("Reply canceled.");
      }
      break;
  }
  chatRefresh();
});
events.addEventListener("error", () => {
  turn++;
  settle("Connection interrupted.");
});
cancel.onclick = async () => {
  turn++;
  await fetch("/cancel", {
    method: "POST",
    headers: { "X-Rehearsal": "local" },
  });
};
chatForm.onsubmit = async (event) => {
  event.preventDefault();
  const message = viewer.value.trim();
  if (!message || busy || !enabled) return;
  const current = ++turn;
  const singleCall = !onShow && !isSongRequest(message);
  busy = true;
  chatRefresh();
  incoming.textContent = message;
  answer.textContent = "";
  viewer.value = "";
  try {
    await f.contentWindow.monitorPreview(monitor.checked);
    if (turn !== current) return;
    const r = await fetch("/chat", {
      method: "POST",
      headers: { "X-Rehearsal": "local", "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        model: hostChoice.value,
        paid: singleCall ? "once" : undefined,
      }),
    });
    const data = await r.json();
    if (isSongRequest(message)) await loadRequests();
    if (current === turn && data.text !== "Ready") settle(data.text);
  } catch {
    if (current === turn) settle("Could not complete the reply.");
  }
};
document
  .querySelector("#audition")
  .addEventListener("click", () => queueMicrotask(chatRefresh));
window.addEventListener("message", (e) => {
  if (
    e.origin === location.origin &&
    e.source === f.contentWindow &&
    e.data === "cue-conflict"
  ) {
    cancel.click();
    answer.textContent = "Skipped to leave room for a scheduled cue.";
  }
});

const song = document.querySelector("#song"),
  receipt = document.querySelector("#receipt");
const clearRequests = document.querySelector("#clear-requests");
async function loadRequests() {
  const response = await fetch("/requests");
  const { indexed, items, scanning, incomplete } = await response.json();
  document.querySelector("#request-count").textContent = items.length
    ? " · " + items.length
    : "";
  document.querySelector("#library").textContent =
    (scanning
      ? "Scanning…"
      : indexed + " files indexed" + (incomplete ? " (partial)" : "")) +
    " · Type !request and a title in chat, or enter it below. Requests need review.";
  document.querySelector("#inbox").replaceChildren(
    ...items.map((item) => {
      const li = document.createElement("li");
      li.textContent = item.title + " — " + item.status;
      return li;
    }),
  );
  clearRequests.hidden = !items.length;
  if (scanning && document.querySelector("#requests").open)
    setTimeout(() => loadRequests().catch(() => {}), 3000);
}
const localPost = (url, message) =>
  fetch(url, {
    method: "POST",
    headers: { "X-Rehearsal": "local", "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
document.querySelector("#request-form").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await localPost("/request", song.value);
    const result = (await r.json()).text;
    receipt.textContent = result;
    if (r.ok) song.value = "";
    await loadRequests();
  } catch {
    receipt.textContent = "Request unavailable.";
  }
};
clearRequests.onclick = async () => {
  await localPost("/clear-requests", "");
  receipt.textContent = "";
  await loadRequests();
};
document.querySelector("#requests").ontoggle = () =>
  loadRequests().catch(() => {
    receipt.textContent = "List unavailable.";
  });
loadRequests().catch(() => {});
