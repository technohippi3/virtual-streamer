// Only the operator's prepared pool is playable. A request can rank a title, never name a path.
import {
  readFileSync,
  writeFileSync,
  renameSync,
  lstatSync,
  existsSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { acceptable } from "./director.ts";

export type Candidate = {
  title: string;
  file: string;
  bpm: number;
  energy: number;
};
const dir = "private/music/";
import { titleKey as norm } from "./requests.ts";
export function selectSet(
  pool: Candidate[],
  requests: string[] = [],
  random = Math.random,
) {
  const todo = new Set(requests.map(norm));
  const available = pool.filter(
    (t) => Math.abs(t.bpm - 90) <= 4.5 && Number.isFinite(t.energy),
  );
  const out: Candidate[] = [];
  // Build toward a peak, then ease off for the last record.
  for (const target of [0.32, 0.45, 0.58, 0.75, 0.9, 0.53]) {
    let best = -Infinity,
      pick: Candidate | undefined;
    for (const t of available) {
      if (out.some((c) => c.file === t.file || norm(c.title) === norm(t.title)))
        continue;
      const merit =
        (todo.has(norm(t.title)) ? 2 : 0) -
        Math.abs(t.energy - target) -
        0.032 * Math.abs((out.at(-1)?.bpm ?? 90) - t.bpm) +
        random() * 0.12;
      if (merit > best) {
        best = merit;
        pick = t;
      }
    }
    if (!pick)
      throw Error("Choose at least six different tracks close to 90 BPM.");
    out.push(pick);
  }
  return out;
}

export function preparePool() {
  const list = JSON.parse(readFileSync(dir + "pool.json", "utf8"));
  const tracks: Candidate[] = [];
  if (!Array.isArray(list)) throw Error("Expected a list of approved tracks");
  for (const t of list) {
    if (
      typeof t.file !== "string" ||
      /^prepared-\d+\.wav$/i.test(t.file) ||
      !/^[A-Za-z0-9_-]+\.(mp3|wav|flac)$/i.test(t.file) ||
      typeof t.title !== "string" ||
      !acceptable(t.title) ||
      t.title.length > 48 ||
      !norm(t.title) ||
      tracks.some((item) => norm(item.title) === norm(t.title)) ||
      !Number.isFinite(t.offset) ||
      t.offset < 0 ||
      !Number.isFinite(t.bpm) ||
      !lstatSync(dir + t.file).isFile()
    )
      throw Error("Check the approved pool metadata");
    if (Math.abs(t.bpm - 90) > 4.5) continue;
    // Tempo correction is local and preserves pitch. Start on the supplied beat.
    const args = [
      "-nostdin",
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-ss",
      String(t.offset),
      "-f",
      t.file.slice(t.file.lastIndexOf(".") + 1).toLowerCase(),
      "-i",
      dir + t.file,
      "-vn",
      "-map_metadata",
      "-1",
      "-af",
      "atempo=" + (90 / t.bpm).toFixed(7),
      "-t",
      "162",
      "-ac",
      "2",
      "-ar",
      "48000",
    ];
    const pcm = execFileSync("ffmpeg", [...args, "-f", "f32le", "pipe:1"], {
      maxBuffer: 65000000,
      timeout: 30000,
    });
    if (pcm.length < 161 * 384000)
      throw Error("Track too short after tempo correction");
    const data = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
    let sum = 0,
      peak = 0,
      high = 0;
    for (let i = 2; i < data.length; i++) {
      sum += data[i] ** 2;
      high += (data[i] - data[i - 2]) ** 2;
      peak = Math.max(peak, Math.abs(data[i]));
    }
    const rms = Math.sqrt(sum / data.length);
    if (rms < 0.0001) throw Error("Empty track");
    const gain = Math.min(0.105 / rms, 0.9 / peak);
    const file = "prepared-" + tracks.length + ".wav";
    // The cache contains only normalized audio, no tags.
    const path = dir + file;
    execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-f",
        "f32le",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-i",
        "pipe:0",
        "-af",
        "volume=" + gain,
        "-map_metadata",
        "-1",
        "-c:a",
        "pcm_s16le",
        "-f",
        "wav",
        path + ".tmp",
      ],
      { input: pcm, timeout: 30000 },
    );
    renameSync(path + ".tmp", path);
    tracks.push({
      file,
      title: t.title,
      bpm: t.bpm,
      energy: Math.log(rms) + 0.3 * Math.log(1e-6 + high / sum),
    });
  }
  const ordered = tracks.map((t) => t.energy).sort((a, b) => a - b);
  for (const t of tracks)
    t.energy = ordered.indexOf(t.energy) / Math.max(1, tracks.length - 1);
  writeFileSync(dir + "pool-ready.json", JSON.stringify(tracks, null, 2), {
    mode: 0o600,
  });
  return tracks;
}
export function availablePool(): Candidate[] {
  if (!existsSync(dir + "pool-ready.json")) return [];
  const result = JSON.parse(readFileSync(dir + "pool-ready.json", "utf8"));
  if (
    !Array.isArray(result) ||
    !result.every(
      (t) =>
        typeof t.title === "string" &&
        acceptable(t.title) &&
        t.title.length <= 48 &&
        typeof t.file === "string" &&
        /^prepared-\d+\.wav$/.test(t.file) &&
        Number.isFinite(t.bpm) &&
        Number.isFinite(t.energy),
    )
  )
    throw Error("Invalid pool. Prepare the approved tracks again.");
  return result;
}
export function orderFor(pool: Candidate[], requests: string[]) {
  return selectSet(pool, requests).map(({ file, title }, i) => ({
    file,
    title: "Selection " + (i + 1),
    displayTitle: title,
  }));
}
export function planSet(requests: string[] = []) {
  const queue = orderFor(availablePool(), requests);
  writeFileSync(dir + "queue-club.json.tmp", JSON.stringify(queue, null, 2), {
    mode: 0o600,
  });
  renameSync(dir + "queue-club.json.tmp", dir + "queue-club.json");
  return queue;
}
if (import.meta.main) {
  process.umask(0o077);
  const flags = process.argv.slice(2);
  if (flags.includes("--prepare") || !existsSync(dir + "pool-ready.json"))
    preparePool();
  const set = planSet(flags.filter((a) => a !== "--prepare"));
  console.log(
    "Prepared",
    set.length,
    "tracks for a private 15-minute rehearsal.",
  );
}
