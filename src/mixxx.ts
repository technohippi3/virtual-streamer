import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, renameSync, lstatSync } from "node:fs";
import type { ServerResponse } from "node:http";

// One latency for music, animation, speech placement and the final drain.
export const monitorDelay = 4.25;
type Deck = {
  index?: number;
  loaded: boolean;
  playing: boolean;
  seconds: number;
  bpm: number;
  level?: number;
  length: number;
};
export type Reading = {
  position?: number;
  phase: "first" | "mix" | "second" | "done";
  a: Deck;
  b: Deck;
  fader: number;
};
export function elapsed(reading: Reading) {
  if (reading.position !== undefined) return reading.position;
  const overlap =
    reading.a.length >= 153.95 && reading.b.length >= 153.95 ? 146 : 56;
  return Math.max(
    0,
    reading.phase === "first" ? reading.a.seconds : overlap + reading.b.seconds,
  );
}
export function readDecks(data: Reading) {
  return (
    ["first", "mix", "second", "done"].includes(data?.phase) &&
    (data.position === undefined ||
      (Number.isFinite(data.position) &&
        data.position >= 0 &&
        data.position <= 901)) &&
    Number.isFinite(data.fader) &&
    Math.abs(data.fader) <= 1 &&
    [data.a, data.b].every(
      (d) =>
        d?.loaded === true &&
        (data.position === undefined ||
          (d.index !== undefined &&
            Number.isInteger(d.index) &&
            d.index >= 0 &&
            d.index < 6 &&
            d.index % 2 === (d === data.a ? 0 : 1))) &&
        typeof d.playing === "boolean" &&
        Number.isFinite(d.length) &&
        Number.isFinite(d.seconds) &&
        Number.isFinite(d.bpm) &&
        d.length >= 63.95,
    )
  );
}

type Callbacks = {
  ready(): void;
  reading(r: Reading): void;
  end(reason?: string): void;
};
// Each side holds three independent slots. Pad past each transition to avoid
// decoding the next song before the fader closes. Mixxx seeks on the idle side.
export function deckFiles(tracks: { data: Buffer }[]) {
  if (tracks.length === 2) return tracks;
  if (tracks.length !== 6) throw Error("Expected two or six tracks");
  const stride = 164 * 192000;
  return [0, 1].map((side) => {
    const first = tracks[side].data;
    const start = first.indexOf("data") + 8;
    const data = Buffer.alloc(start + stride * 3);
    first.copy(data, 0, 0, start);
    data.writeUInt32LE(data.length - 8, 4);
    data.writeUInt32LE(data.length - start, start - 4);
    for (let i = 0; i < 3; i++) {
      const b = tracks[side + i * 2].data;
      const offset = b.indexOf("data") + 8;
      if (b.length - offset < 160 * 192000)
        throw Error("Track too short for deck");
      b.copy(data, start + i * stride, offset, offset + 162 * 192000);
    }
    return { data };
  });
}
// A single bridge owns the two decks and private monitor for this take.
export function runMixxx(tracks: { data: Buffer }[], callbacks: Callbacks) {
  const files = deckFiles(tracks);
  const dir = "private/mixxx/audio";
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Mixxx caches analysis by filename. Reuse prepared audio across rehearsals
  // and publish new files only once they are fully written.
  const decks = files.map(({ data }, i) => {
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 16);
    const name = (i ? "B-" : "A-") + hash + ".wav";
    const file = dir + "/" + name;
    const prev = lstatSync(file, { throwIfNoEntry: false });
    if (!prev?.isFile() || prev.size !== data.length) {
      const temporary = file + "." + process.pid + ".tmp";
      writeFileSync(temporary, data, { mode: 0o600, flag: "wx" });
      renameSync(temporary, file);
    }
    return name;
  });
  const env = Object.fromEntries(
    [
      "PATH",
      "HOME",
      "LANG",
      "DISPLAY",
      "XDG_RUNTIME_DIR",
      "XDG_DATA_DIRS",
      "DBUS_SESSION_BUS_ADDRESS",
      "XAUTHORITY",
      "TMPDIR",
    ].map((k) => [k, process.env[k]]),
  );
  const proc = spawn("python3", ["-B", "mixxx/bridge.py", ...decks], {
    env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  let recorder: ReturnType<typeof spawn> | undefined;
  const streams = new Set<ServerResponse>();
  let closed = false,
    started = false,
    finished = false;
  let timer = setTimeout(
    () => end("Mixxx did not finish loading. Check the private audio route."),
    tracks.length === 6 ? 150000 : 60000,
  );
  function end(reason?: string) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    proc.stdin.end("stop\n");
    recorder?.kill();
    for (const s of streams) s.end();
    const force = setTimeout(() => proc.kill(), 5000);
    force.unref();
    proc.once("exit", () => clearTimeout(force));
    callbacks.end(reason);
  }
  function disconnected() {
    if (!finished) end("Mixxx disconnected. The show stopped.");
  }
  proc.on("error", disconnected);
  proc.stdin.on("error", disconnected);
  proc.on("close", disconnected);
  const lines = createInterface({ input: proc.stdout });
  lines.on("line", (line) => {
    if (closed || finished) return;
    try {
      const message = JSON.parse(line);
      if (message.failed) return disconnected();
      if (!recorder && /^night_shift_[0-9]+$/.test(message.ready)) {
        const input = spawn(
          "parec",
          [
            "--raw",
            "--device=" + message.ready + ".monitor",
            "--format=s16le",
            "--rate=48000",
            "--channels=2",
            "--latency-msec=100",
          ],
          { env, stdio: ["ignore", "pipe", "ignore"] },
        );
        recorder = input;
        input.on("close", disconnected);
        input.on("error", disconnected);
        input.stdout.on("data", (chunk: Buffer) => {
          for (const s of streams) {
            if (s.writableLength > 192000 * (monitorDelay + 1)) {
              s.destroy();
              continue;
            }
            s.write(chunk);
          }
        });
        callbacks.ready();
      }
      if (!message.decks) return;
      const r: Reading = message.decks;
      if (!readDecks(r)) return end("Deck state unavailable.");
      clearTimeout(timer);
      callbacks.reading(r);
      if (r.phase === "done") {
        finished = true;
        timer = setTimeout(() => end(), (monitorDelay + 0.4) * 1000);
      } else timer = setTimeout(() => end("Deck updates stopped."), 5500);
    } catch {
      disconnected();
    }
  });
  return {
    stop: () => end(),
    attach(s: ServerResponse) {
      if (!recorder || closed || finished) {
        s.writeHead(409);
        s.end();
        return;
      }
      streams.add(s);
      s.writeHead(200, { "Content-Type": "application/octet-stream" });
      s.flushHeaders();
      s.once("close", () => {
        streams.delete(s);
        if (!streams.size) end();
      });
      if (!started) {
        started = true;
        proc.stdin.write("start\n");
      }
    },
  };
}
