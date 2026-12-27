import { availablePool, orderFor } from "./src/crate.ts";
import { Requests } from "./src/requests.ts";
import { runMixxx, monitorDelay } from "./src/mixxx.ts";
import { turnLimits } from "./src/show.ts";
import { chatInfo } from "./src/chat.ts";
import { prepareShow } from "./src/program.ts";
import { plan, rehearsalCues } from "./src/score.ts";
import {
  cancelTurn,
  turnPending,
  deckUpdate,
  chatClip,
  chatRequest,
  clearAudience,
  audienceMessage,
  heard,
  opportunity,
  resetRoom,
  showState,
  startShow,
} from "./src/room.ts";
import { createServer, type ServerResponse } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { rehearsalVoice } from "./src/voice.ts";

import { LiveInbox } from "./src/live-chat.ts";
import { loadPrepared } from "./src/prepared.ts";
import { loadAvatar } from "./src/avatar.ts";

const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 4317);
const base = "http://" + host + ":" + port;
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("Choose a port from 1 to 65535.");
if (!existsSync("private/purismcore.js"))
  throw Error("Missing rendering runtime. Run npm run setup.");
const publicFiles = new Map<string, [string, Buffer]>();
for (const name of [
  "index.html",
  "stage.html",
  "stage.js",
  "replay.js",
  "booth.js",
  "chat.js",
  "audience.js",
  "performer.js",
  "decks.js",
  "deck-reader.js",
  "deck-processor.js",
  "deck-state.js",
]) {
  const mime = {
    html: "text/html",
    js: "text/javascript",
    svg: "image/svg+xml",
  }[name.split(".")[1]];
  publicFiles.set("/" + name, [
    mime!,
    readFileSync(new URL("public/" + name, import.meta.url)),
  ]);
}
for (const [name, file] of Object.entries({
  "core.js": "private/purismcore.js",
  "pixi.js": "node_modules/pixi.js/dist/browser/pixi.min.js",
  "live2d.js": "node_modules/pixi-live2d-display/dist/cubism4.min.js",
}))
  publicFiles.set("/" + name, ["text/javascript", readFileSync(file)]);
const avatar = loadAvatar();
for (const [path, file] of avatar.assets) publicFiles.set(path, file);
let minutes: 2 | 5 | 15 =
  process.env.SET_MINUTES === "15"
    ? 15
    : process.env.SET_MINUTES === "5"
      ? 5
      : 2;
if (minutes === 15 && process.env.MIXXX !== "1")
  throw Error("Use Mixxx for a six-track set.");
const prepared = process.env.STUDIO_SET
  ? loadPrepared(process.env.STUDIO_SET)
  : undefined;
if (prepared && process.env.MIXXX === "1")
  throw Error("Choose a prepared set or Mixxx.");
let setStart = 0;
function setState() {
  return prepared && playing && setStart
    ? {
        prepared: true,
        rehearsal,
        score,
        position: Math.max(0, (Date.now() - setStart) / 1000),
      }
    : {};
}
const recordings = [
  "connected",
  "five-minute",
  "hype",
  "club",
  "glm",
  "deepseek",
];
if (existsSync("private/voice-check.wav"))
  publicFiles.set("/voice-check.wav", [
    "audio/wav",
    readFileSync("private/voice-check.wav"),
  ]);
function recordingMedia(name: string) {
  return name + (name === "connected" ? ".webm" : ".m4a");
}
function availableRecording(name: string) {
  const base = "private/" + name;
  return (
    existsSync(base + ".json") && existsSync("private/" + recordingMedia(name))
  );
}
let { tracks, profiles, length, score, titles, displays } =
  prepared?.program ?? prepareShow(minutes);
const pool = availablePool();
const requests = new Requests(
  displays.map((d) => d.title),
  pool.map((t) => t.title),
);
if (process.env.SONG_LIBRARY) void requests.scan(process.env.SONG_LIBRARY);
let showTitles = true;
const useMixxx =
  process.env.MIXXX === "1" && (tracks.length === 2 || tracks.length === 6);
const canPlan = useMixxx && pool.length >= 6 && minutes !== 2;
let mix: ReturnType<typeof runMixxx> | undefined;
let rehearsal = false;

if (!useMixxx)
  tracks.forEach((track, i) =>
    publicFiles.set("/track/" + i, ["audio/wav", track.data]),
  );
const replay = existsSync("private/rehearsal.mp4");
if (replay)
  publicFiles.set("/rehearsal.mp4", [
    "video/mp4",
    readFileSync("private/rehearsal.mp4"),
  ]);
const voice = rehearsalVoice(minutes >= 5);
const clipLengths = voice.clips.map((clip) => clip.length / 96000);
for (const [i, clip] of voice.clips.entries())
  publicFiles.set("/clip/" + i, ["audio/wav", clip]);
console.log("Host voice", voice.label);
const streams = new Set<ServerResponse>();
let endTimer: NodeJS.Timeout | undefined;
let muted = false,
  playing = false,
  generation = 0;
function notify(cmd: string, data: object = {}) {
  for (const s of streams)
    s.write(
      "data: " +
        JSON.stringify({
          cmd,
          muted,
          playing,
          generation,
          showTitles,
          ...showState(),
          ...data,
        }) +
        "\n\n",
    );
}
const room = process.env.LIVE_CHAT_URL
  ? new LiveInbox(process.env.LIVE_CHAT_URL, (event) => {
      if (event.kind === "clear") {
        clearAudience(notify);
        return;
      }
      if (event.kind === "request") {
        const before = requests.snapshot().items.length;
        requests.submit(event.title);
        if (requests.snapshot().items.length > before)
          notify("react", { kind: "request", automatic: true });
        return;
      }
      if (
        playing &&
        !muted &&
        !rehearsal &&
        audienceMessage(event.item, "auto", notify)
      )
        room?.consume(event.item.token);
    })
  : undefined;
function scheduleEnd(seconds: number) {
  clearTimeout(endTimer);
  const expected = generation;
  endTimer = setTimeout(() => {
    if (!playing || generation !== expected) return;
    resetRoom();
    room?.disconnect();
    playing = false;
    rehearsal = false;
    setStart = 0;
    notify("ended");
  }, seconds * 1000);
  endTimer.unref();
}
const server = createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self' blob:; img-src 'self' data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob: 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'",
  );
  const fail = (status: number) => {
    res.writeHead(status);
    res.end();
  };
  if (req.headers.host !== host + ":" + port) return fail(403);
  const url = new URL(req.url!, base);
  if (req.method === "GET" && url.pathname === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    streams.add(res);
    res.write(
      "data: " +
        JSON.stringify({
          cmd: "init",
          ...setState(),
          muted,
          playing,
          generation,
          showTitles,
          ...showState(),
        }) +
        "\n\n",
    );
    res.on("close", () => streams.delete(res));
    return;
  }
  if (req.method === "GET" && url.pathname === "/audience") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(room?.snapshot() ?? null));
    return;
  }
  if (req.method === "GET" && url.pathname === "/requests") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(requests.snapshot()));
    return;
  }
  const recording = recordings.find(
    (name) => url.pathname === "/" + name + ".json",
  );
  if (req.method === "GET" && recording) {
    if (!availableRecording(recording)) return fail(404);
    res.writeHead(200, { "Content-Type": "application/json" });
    const input = createReadStream("private/" + recording + ".json");
    input.on("error", () => res.destroy());
    res.on("close", () => input.destroy());
    input.pipe(res);
    return;
  }
  const media = [
    "/mixxx-rehearsal.mp4",
    "/five-minute.mp4",
    ...recordings.map((name) => "/" + recordingMedia(name)),
  ];
  if (prepared) media.push("/bed.mp3");
  const demo =
    prepared && url.pathname === "/bed.mp3"
      ? prepared.audio
      : "private" + url.pathname;
  if (req.method === "GET" && url.pathname === "/voice") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        avatar: avatar.label,
        provider: voice.provider,
        label: voice.label,
        replay,
        club: availableRecording("club"),
        connected: availableRecording("connected"),
        glm: availableRecording("glm"),
        deepseek: availableRecording("deepseek"),
        comparison: publicFiles.has("/voice-check.wav"),
        mixReplay: existsSync("private/mixxx-rehearsal.mp4"),
        fiveReplay: existsSync("private/five-minute.mp4"),
        hype: availableRecording("hype"),
        replayStage: availableRecording("five-minute"),
      }),
    );
    return;
  }
  if (req.method === "GET" && media.includes(url.pathname)) {
    const size = statSync(demo, { throwIfNoEntry: false })?.size;
    if (!size) return fail(404);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    const start = Number(range?.[1] ?? 0);
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) return fail(416);
    res.writeHead(range ? 206 : 200, {
      "Content-Type":
        url.pathname === "/bed.mp3"
          ? "audio/mpeg"
          : url.pathname.endsWith(".webm")
            ? "video/webm"
            : url.pathname.endsWith(".m4a")
              ? "audio/mp4"
              : "video/mp4",
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
      ...(range
        ? { "Content-Range": "bytes " + start + "-" + end + "/" + size }
        : {}),
    });
    const stream = createReadStream(demo, { start, end });
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
    return;
  }
  if (req.method === "GET" && url.pathname === "/chat") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ...chatInfo(),
        audience: !!room,
        reviewMs: Number(process.env.STUDIO_REVIEW_MS ?? 4000),
        callLimits: turnLimits(length),
        tracks: displays.map((t) => t.title),
        displays,
        mixxx: useMixxx,
        prepared: !!prepared,
        canPlan,
        poolCount: pool.length,
        length,
        clipCount: voice.clips.length,
        returns: score.changes.length,
      }),
    );
    return;
  }
  if (req.method === "GET" && url.pathname === "/deck-audio") {
    if (!mix || !playing || url.searchParams.get("id") !== String(generation))
      return fail(409);
    mix.attach(res);
    return;
  }
  const clip = chatClip(url.pathname);
  if (clip && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "audio/wav" });
    res.end(clip);
    return;
  }
  if (req.method === "POST") {
    if (req.headers.origin !== base || req.headers["x-rehearsal"] !== "local")
      return fail(403);
    let cmd = url.pathname.slice(1);
    if (cmd === "audience" && room) {
      const action = url.searchParams.get("action");
      if (action === "connect") room.connect();
      else if (action === "disconnect") room.disconnect();
      else if (action === "voice" || action === "draft") {
        if (
          !playing ||
          rehearsal ||
          muted ||
          turnPending() ||
          !showState().hostModel
        )
          return fail(409);
        const entry = room.peek(url.searchParams.get("token") ?? "");
        if (!entry) return fail(410);
        if (!audienceMessage(entry, action, notify)) return fail(409);
        room.consume(entry.token);
      } else return fail(400);
      return fail(204);
    }
    if (cmd === "program") {
      if (!canPlan || playing || mix || turnPending()) return fail(409);
      const n = url.searchParams.get("minutes");
      if (n !== "5" && n !== "15") return fail(400);
      const include = url.searchParams.get("include") === "yes";
      const requested = include
        ? requests.snapshot().items.map((i) => i.title)
        : [];
      const next = n === "15" ? 15 : 5;
      try {
        const order = next === 15 ? orderFor(pool, requested) : undefined;
        const show = prepareShow(next, order);
        ({ tracks, profiles, length, score, titles, displays } = show);
        minutes = next;
        requests.updateQueue(displays.map((d) => d.title));
        notify("program", {
          displays,
          length,
          callLimits: turnLimits(length),
          returns: score.changes.length,
        });
        return fail(204);
      } catch {
        return fail(422);
      }
    }
    if (cmd === "titles") {
      const choice = url.searchParams.get("show");
      if (choice !== "yes" && choice !== "no") return fail(400);
      showTitles = choice === "yes";
      notify("titles");
      return fail(204);
    }
    if (cmd === "react") {
      const kind = url.searchParams.get("kind") ?? "";
      if (
        ![
          "nod",
          "surprise",
          "smile",
          "read",
          "thinking",
          "playful",
          "laugh",
          "request",
          "thanks",
          "reset",
        ].includes(kind)
      )
        return fail(400);
      notify("react", { kind });
      return fail(204);
    }
    if (cmd === "heard") {
      heard(url.searchParams.get("id") ?? "");
      return fail(204);
    }
    if (cmd === "cue") {
      opportunity(url.searchParams, muted, notify);
      return fail(204);
    }
    if (prepared && cmd === "seek") {
      const pos = Number(url.searchParams.get("seconds"));
      if (
        !playing ||
        !rehearsal ||
        !setStart ||
        !Number.isFinite(pos) ||
        pos < 0 ||
        pos >= length
      )
        return fail(409);
      setStart = Date.now() - pos * 1000;
      scheduleEnd(length - pos + 10);
      notify("seek", { position: pos });
      return fail(204);
    }
    if (
      cmd === "show" &&
      url.searchParams.get("audience") === "voice" &&
      !room?.snapshot().connected
    )
      return fail(409);
    if (prepared && (cmd === "show" || cmd === "mix")) {
      if (playing || muted || turnPending()) return fail(409);
      if (
        cmd === "show" &&
        !startShow(url.searchParams, generation + 1, titles, false, score, true)
      )
        return fail(409);
      if (cmd === "mix") resetRoom();
      room?.beginShow();
      rehearsal = cmd === "mix";
      playing = true;
      generation++;
      setStart = Date.now();
      scheduleEnd(length + 10);
      notify("start", setState());
      return fail(204);
    }
    if (useMixxx && (cmd === "mix" || cmd === "show")) {
      if (playing || muted || mix) return fail(409);
      score = plan(profiles, length);
      rehearsal = cmd === "mix";
      if (rehearsal) resetRoom();
      else if (
        !startShow(url.searchParams, generation + 1, titles, true, score)
      )
        return fail(409);
      room?.beginShow();
      playing = true;
      generation++;
      const expected = generation;
      const finish = (reason?: string) => {
        if (expected !== generation) return;
        clearTimeout(endTimer);
        resetRoom();
        room?.disconnect();
        mix = undefined;
        playing = false;
        rehearsal = false;
        notify("ended", { reason });
      };
      try {
        mix = runMixxx(tracks, {
          ready() {
            endTimer = setTimeout(() => mix?.stop(), (length + 15) * 1000);
            notify("start", {
              mixxx: true,
              monitorDelay,
              rehearsal,
              score,
              cues:
                rehearsal && minutes >= 5
                  ? rehearsalCues(score, clipLengths)
                  : undefined,
            });
          },
          reading(decks) {
            notify("decks", { decks });
            if (!rehearsal) deckUpdate(decks, muted, notify);
          },
          end: finish,
        });
        notify("warming", { rehearsal });
        return fail(204);
      } catch {
        finish("Could not prepare Mixxx.");
        return fail(503);
      }
    }
    if (cmd === "show") {
      if (playing) return fail(409);
      score = plan(profiles, length);
      if (
        muted ||
        !startShow(url.searchParams, generation + 1, titles, false, score)
      )
        return fail(409);
      cmd = "start";
    } else if (cmd === "start") {
      if (playing) return fail(409);
      resetRoom();
    }
    if (cmd === "clear-requests") {
      requests.clear();
      return fail(204);
    }
    if (cmd === "request") {
      void chatRequest(req, res, notify, requests, true);
      return;
    }
    if (cmd === "chat") {
      if (muted || rehearsal) return fail(409);
      void chatRequest(req, res, notify, requests);
      return;
    }
    if (cmd === "cancel") {
      cancelTurn();
      notify("cancel");
      return fail(204);
    }
    if (!["start", "stop", "mute", "unmute", "skip", "ended"].includes(cmd))
      return fail(400);
    if (cmd === "ended" && url.searchParams.get("id") !== String(generation))
      return fail(204);
    if (mix && (cmd === "stop" || cmd === "ended")) {
      mix.stop();
      return fail(204);
    }
    if (cmd !== "unmute") cancelTurn();
    if (cmd === "start") {
      setStart = 0;
      rehearsal = false;
      room?.beginShow();
      playing = true;
      generation++;
      // The normal end follows the audio clock. A suspended scene may never report it.
      scheduleEnd(showState().hostModel ? length + 5 : 125);
    }
    if (cmd === "stop" || cmd === "ended") {
      room?.disconnect();
      clearTimeout(endTimer);
      resetRoom();
      playing = false;
      setStart = 0;
      rehearsal = false;
    }
    if (cmd === "mute" || cmd === "unmute") muted = cmd === "mute";
    notify(cmd, cmd === "start" && showState().hostModel ? { score } : {});
    return fail(204);
  }
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return fail(400);
  }
  const file = publicFiles.get(path === "/" ? "/index.html" : path);
  if (!file || req.method !== "GET") return fail(404);
  res.writeHead(200, { "Content-Type": file[0] });
  res.end(file[1]);
});
server.listen(port, host, () =>
  console.log("Rehearsal controls " + base + " / OBS " + base + "/stage.html"),
);
