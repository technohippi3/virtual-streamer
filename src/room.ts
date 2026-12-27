import type { Requests } from "./requests.ts";
import { elapsed, monitorDelay, type Reading } from "./mixxx.ts";
import { randomUUID } from "node:crypto";
import { answer, chatInfo } from "./chat.ts";
import { suitableForAir, rates, type Exchange, type Cue } from "./director.ts";
import { context, fallback, ShowAllowance } from "./show.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

import { fits, type Score, type Window } from "./score.ts";
type Notify = (cmd: string, data?: object) => void;
type Turn = {
  id: string;
  controller: AbortController;
  wav?: Buffer;
  timer?: NodeJS.Timeout;
  delivered?: Exchange;
};
type Show = {
  id: number;
  model: string;
  tracks: string[];
  score: Score;
  lastReading?: number;
  allowance: ShowAllowance;
  lastAttempt: number;
  start: number;

  lastCue: number;
  lastSpoken: number;
  external: boolean;
  decks?: Reading;
};
let active: Turn | undefined, show: Show | undefined;
let history: Exchange[] = [];
let last = "",
  lastAt = 0,
  epoch = 0;
const calls: number[] = [];
export function turnPending() {
  return !!active;
}
export function cancelTurn() {
  epoch++;
  if (!active) return;
  clearTimeout(active.timer);
  active.controller.abort();
  active = undefined;
}
export function resetRoom() {
  cancelTurn();
  show = undefined;
  history = [];
  last = "";
}
export function showState() {
  return show
    ? {
        hostModel: show.model,
        used: show.allowance.used,
        limit: show.allowance.limit,
        spent: show.allowance.spent,
        budgetStopped: show.allowance.stopped,
      }
    : {};
}
export function startShow(
  params: URLSearchParams,
  id: number,
  tracks: string[],
  external = false,
  score = fallback(tracks),
) {
  const model = params.get("model") ?? "";
  const valid = rates.has(model) && params.get("paid") === "once";
  if (chatInfo().reason || !valid || active || show) return false;
  resetRoom();
  show = {
    id,
    model,
    tracks,
    score,
    allowance: new ShowAllowance(
      model,
      score.length,
      params.get("budget") === "cent",
    ),
    lastAttempt: -Infinity,
    external,
    start: 0,

    lastCue: -1,
    lastSpoken: 0,
  };
  return true;
}
export function chatClip(path: string) {
  return active?.wav && path === "/reply/" + active.id ? active.wav : undefined;
}
// A completed source, in either renderer, can acknowledge a turn exactly once.
export function heard(id: string) {
  if (!active?.delivered || active.id !== id) return;
  history = [...history, active.delivered].slice(-4);
  active.delivered = undefined;
  if (show) show.lastSpoken = position();
}
function position() {
  if (show?.decks) return elapsed(show.decks);
  return show?.start ? (Date.now() - show.start) / 1000 : 0;
}
function quiet() {
  return show?.lastSpoken ? position() - show.lastSpoken : position();
}
export function deckUpdate(r: Reading, muted: boolean, notify: Notify) {
  if (!show?.external) return;
  if (!show.decks || elapsed(show.decks) !== elapsed(r))
    show.lastReading = Date.now();
  show.decks = r;
  if (
    r.phase === "mix" ||
    r.phase === "done" ||
    !(r.phase === "first" ? r.a : r.b).playing
  )
    return;
  const t = elapsed(r);
  const i = show.score.windows.findLastIndex((w) => w.at <= t);
  if (i < 0 || i <= show.lastCue) return;
  consider(i, muted, notify);
}
function boothContext(action: string, viewer?: string) {
  const cue = context(
    show!.tracks,
    action,
    position(),
    quiet(),
    viewer,
    show!.score,
  );
  return cue;
}
export function opportunity(
  params: URLSearchParams,
  muted: boolean,
  notify: Notify,
) {
  if (!show || show.external || params.get("id") !== String(show.id)) return;
  const index = Number(params.get("i"));
  const scene = show.score.windows[index];
  if (
    !Number.isInteger(index) ||
    !scene ||
    index <= show.lastCue ||
    (!show.start && index !== 0)
  )
    return;
  consider(index, muted, notify);
}
function consider(index: number, muted: boolean, notify: Notify) {
  if (!show) return;
  const scene = show.score.windows[index];
  if (index === 0) show.start = Date.now();
  const t = position();
  if (t < scene.at - 0.5) return;
  show.lastCue = index;
  if (
    t > scene.at + 4 ||
    muted ||
    active ||
    (show.lastSpoken && scene.from - show.lastSpoken < 20) ||
    (scene.kind !== "close" && t - show.lastAttempt < 16) ||
    show.allowance.used >= show.allowance.limit
  )
    return;
  const cue = { ...boothContext(scene.action), kind: scene.kind };
  void perform(cue, show.model, notify, scene);
}
function available(start: number, duration: number, window?: Window) {
  if (!show) return true;
  if (
    show.external &&
    (!show.decks ||
      !show.lastReading ||
      Date.now() - show.lastReading > 750 ||
      show.decks.phase === "done" ||
      show.decks.phase === "mix" ||
      !(show.decks.phase === "first" ? show.decks.a : show.decks.b).playing)
  )
    return false;
  return fits(show.score, start, duration, window);
}

async function perform(
  cue: Cue,
  selected: string,
  notify: Notify,
  window?: Window,
) {
  if (show) {
    if (show.allowance.stopped)
      return "Model usage changed. Paid calls stopped.";
    if (
      show.allowance.used >= show.allowance.limit ||
      position() > show.score.length - 8
    )
      return "No more turns in this show.";
    if (
      cue.viewer &&
      ((show.lastSpoken && quiet() < 20) ||
        !available(position() + 6 - (show.external ? monitorDelay : 0), 3))
    )
      return "Leaving room for the music.";
    if (!show.allowance.take(cue, show.score, position()))
      return "Saving room for a later track.";
    show.lastAttempt = position();
  }
  const allowance = show?.allowance;
  const turn: Turn = { id: randomUUID(), controller: new AbortController() };
  active = turn;
  const automatic = !cue.viewer;
  // Only a fixed expression ID can reach the stage. The chat filter has already run.
  const textForMood = cue.viewer ?? "";
  const intent = automatic
    ? "smile"
    : /\bno\s+thank(?:s|\s+you)\b/iu.test(textForMood)
      ? "smile"
      : /\b(?:thanks|thank\s*you|thx|tysm|appreciate)\b|[❤♥]/iu.test(
            textForMood,
          )
        ? "thanks"
        : /\b(?:l+o+l+|lmf?ao+|rofl|(?:ha+){2,}h*)\b|[😂🤣]/iu.test(textForMood)
          ? "laugh"
          : /\b(?:tease|cheeky|dare|bet you)\b|[😉😏]/iu.test(textForMood)
            ? "playful"
            : "smile";
  notify("thinking", { action: cue.action, automatic, intent });
  try {
    const outcome = await answer(
      cue,
      history,
      selected,
      turn.controller.signal,
      show ? 12000 : 30000,
      allowance ? (result) => allowance.record(result) : undefined,
    );
    if (active !== turn) return "Canceled.";
    if (!outcome.ok) {
      cancelTurn();
      const text = outcome.reason + ". No retry.";
      notify("passed", { text });
      return text;
    }
    const line = outcome.line;
    const duration = line.wav ? Math.ceil(line.wav.length / 96) : 0;
    // The private monitor trails the deck. Leave the full operator preview intact.
    const lag = show?.external ? monitorDelay : 0;
    // A cue exactly on a boundary can fall between two 5 Hz deck readings.
    const margin = window && show?.external ? 0.25 : 0;
    const target =
      window?.kind === "break"
        ? Math.max(window.from, window.until - duration / 1000 - 1.15)
        : (window?.from ?? 0);
    const delay = Math.max(
      4000,
      Math.ceil((target + lag + margin - position()) * 1000),
    );
    const late = !available(
      position() + delay / 1000 - lag,
      duration / 1000,
      window,
    );
    if (
      !line.reply ||
      !line.wav ||
      late ||
      history.some((h) => h.host.toLowerCase() === line.reply?.toLowerCase())
    ) {
      cancelTurn();
      const text = late
        ? "Held for the music."
        : line.decision === "incomplete"
          ? "No complete line."
          : "The host passed.";
      notify("passed", { text });
      return text;
    }
    turn.wav = line.wav;
    const host = line.reply;
    notify("review", {
      line: host,
      delay,
      engine: line.engine,
      modelMs: line.ms,
      voiceMs: line.voiceMs,
      cost: line.cost,
    });
    turn.timer = setTimeout(() => {
      if (active !== turn) return;
      if (!available(position() - lag, duration / 1000, window)) {
        cancelTurn();
        notify("passed", {
          text: "The moment passed. Leaving room for the music.",
        });
        return;
      }
      turn.delivered = { viewer: cue.viewer, host };
      notify("speak", { clip: "/reply/" + turn.id, intent });
      turn.timer = setTimeout(() => {
        if (active === turn) {
          cancelTurn();
          notify("finished");
        }
      }, duration + 1500);
    }, delay);
    return "Ready";
  } catch {
    if (active !== turn) return "Canceled.";
    cancelTurn();
    const text = "Reply unavailable. No retry.";
    notify("passed", { text });
    return text;
  }
}
export async function chatRequest(
  req: IncomingMessage,
  res: ServerResponse,
  notify: Notify,
  requests?: Requests,
  onlyRequest = false,
) {
  const send = (text: string, status = 200) => {
    if (!res.destroyed) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ text }));
    }
  };

  let body = "";
  const initial = epoch;
  try {
    req.setEncoding("utf8");
    for await (const part of req) {
      body += part;
      if (body.length > 2048) return send("Message too long.", 413);
    }
  } catch {
    return;
  }
  if (initial !== epoch) return send("Canceled.");
  let message: string, selected: string;
  try {
    const data = JSON.parse(body);
    message = data.message.trim();
    if (/^!request\b/i.test(message) || onlyRequest) {
      if (!requests) return send("Request list unavailable.", 400);
      const before = requests.snapshot().items.length;
      const result = requests.submit(message.replace(/^!request\b/i, ""));
      if (requests.snapshot().items.length > before)
        notify("react", { kind: "request", automatic: true });
      return send(result);
    }
    const reason = chatInfo().reason;
    if (reason) return send(reason, 503);
    selected = show?.model ?? data.model;
    if (!rates.has(selected)) throw Error();
    if (!show && data.paid !== "once")
      return send("Confirm one paid call.", 409);
  } catch {
    return send("Choose an available model and enter a message.", 400);
  }
  if (!suitableForAir(message))
    return send("Skipped by the local chat filter.");
  if (active) return send("One reply at a time.", 409);
  const now = Date.now();
  if (message.toLowerCase() === last && now - lastAt < 30000)
    return send("Duplicate skipped.");
  while (calls.length && calls[0] < now - 60000) calls.shift();
  if (calls.length >= 6)
    return send("Six turns per minute. Try again shortly.", 429);
  last = message.toLowerCase();
  lastAt = now;
  calls.push(now);
  const cue = show
    ? boothContext("chat", message)
    : { action: "chat in a test booth with no song queue", viewer: message };
  const request = perform(cue, selected, notify);
  const turn = active;
  res.on("close", () => {
    if (!res.writableEnded && turn && active === turn) {
      cancelTurn();
      notify("passed", { text: "Canceled." });
    }
  });
  const result = await request;
  send(result, result.endsWith("No retry.") ? 502 : 200);
}
