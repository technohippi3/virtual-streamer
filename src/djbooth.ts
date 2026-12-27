import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Only the fields needed for set preparation leave the temporary analyzer directory.
export type Grid = {
  bpm: number;
  key: string;
  firstBeat: number;
  firstDownbeat: number;
  lastBeat: number;
  phrases: number[];
  phraseCount: number;
};

export function readGrid(result: unknown): Grid {
  const {
    beat_grid: grid,
    song_structure: structure,
    key,
  } = (
    result as {
      summary?: {
        beat_grid?: {
          beat_count: number;
          first_beats: { time_ms: number; beat: number }[];
          first_downbeat_ms: number;
          last_beat_ms: number;
          min_bpm: number;
          max_bpm: number;
        };
        song_structure?: {
          first_phrases: { beat: number }[];
          phrase_count: number;
        };
        key?: string;
      };
    }
  )?.summary ?? {};
  const first = grid?.first_beats?.[0]?.time_ms;
  if (
    !grid ||
    !structure ||
    typeof key !== "string" ||
    key.length > 24 ||
    first == null ||
    !Number.isSafeInteger(first) ||
    first < 0 ||
    !Number.isSafeInteger(grid.beat_count) ||
    grid.beat_count < 8 ||
    !Number.isSafeInteger(grid.last_beat_ms) ||
    grid.last_beat_ms <= first ||
    !Number.isSafeInteger(grid.first_downbeat_ms) ||
    !Array.isArray(grid.first_beats) ||
    grid.first_downbeat_ms < first ||
    grid.first_downbeat_ms > grid.last_beat_ms ||
    !grid.first_beats.some(
      (b) => b.beat === 1 && b.time_ms === grid.first_downbeat_ms,
    ) ||
    !Number.isFinite(grid.min_bpm) ||
    grid.min_bpm !== grid.max_bpm ||
    !Array.isArray(structure.first_phrases) ||
    !Number.isSafeInteger(structure.phrase_count) ||
    structure.phrase_count < structure.first_phrases.length
  )
    throw Error("Expected a constant djbooth beat grid.");
  // Normal mode rounds beat timestamps to milliseconds. Use the full span to avoid
  // accumulating the rounding error of the displayed two-decimal BPM.
  const interval = (grid.last_beat_ms - first) / (grid.beat_count - 1);
  const bpm = 60000 / interval;
  if (bpm < 30 || bpm > 300 || Math.abs(bpm - grid.min_bpm) > 0.1)
    throw Error("Inconsistent djbooth beat timing.");
  const phrases = structure.first_phrases.map(({ beat }, i, all) => {
    if (
      !Number.isSafeInteger(beat) ||
      beat < 1 ||
      beat > grid.beat_count ||
      (i && beat <= all[i - 1].beat)
    )
      throw Error("Invalid phrase position.");
    // Phrase positions are one-based indices into the grid, even with a pickup.
    return Math.round(first + (beat - 1) * interval) / 1000;
  });
  return {
    bpm,
    key,
    firstBeat: first / 1000,
    firstDownbeat: grid.first_downbeat_ms / 1000,
    lastBeat: grid.last_beat_ms / 1000,
    phrases,
    phraseCount: structure.phrase_count,
  };
}

export function compareGrid(
  grid: Grid,
  bpm?: number,
  offset?: number,
  bars = 17,
) {
  // Only fold a plausible octave error. A conflicting estimate needs review.
  const scale =
    bpm == null
      ? 1
      : ([2, 0.5].find((n) => Math.abs(grid.bpm * n - bpm) <= 0.03 * bpm) ?? 1);
  const mixBpm = grid.bpm * scale;
  const bpmDelta = bpm == null ? null : mixBpm - bpm;
  const tempoConflict = bpm != null && Math.abs(mixBpm - bpm) > bpm * 0.03;
  const beat = 60 / mixBpm;
  const distance = (period: number, origin: number) => {
    if (offset == null || offset > grid.lastBeat || tempoConflict) return null;
    const position = (offset - origin) / period;
    const last = Math.floor((grid.lastBeat - origin + 0.001) / period);
    const nearest = Math.min(
      last,
      Math.max(Math.round(position), Math.ceil(-origin / period)),
    );
    return Math.round((nearest - position) * period * 1000);
  };
  // A phrase can be a breakdown, a drop or another change. Audition before use.
  const cueOptions = tempoConflict
    ? []
    : grid.phrases
        .map((t) => Math.round((t - 64 * beat) * 1000) / 1000)
        .filter((t) => t >= 0 && t + bars * 4 * beat <= grid.lastBeat);
  return {
    mixBpm,
    scale,
    bpmDelta,
    tempoConflict,
    beatCorrectionMs: distance(beat, grid.firstBeat),
    downbeatCorrectionMs: distance(4 * beat, grid.firstDownbeat),
    cueOptions,
  };
}

export function saveJson(path: string, value: unknown) {
  const tmp = path + "." + process.pid + ".tmp";
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(tmp, path);
}

export function analyzer(binary: string, cacheDir: string) {
  const exe = resolve(binary);
  if (!existsSync(exe))
    throw Error(
      "Set DJBOOTH_BIN to a djbooth-rs executable or install it in private/bin/.",
    );
  const build = createHash("sha256").update(readFileSync(exe)).digest("hex");
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  return (path: string) => {
    const file = resolve(path);
    const fingerprint = () => {
      const stat = lstatSync(file, { bigint: true });
      if (!stat.isFile() || !/\.(flac|wav|aiff?|mp3|m4a|ogg)$/i.test(file))
        throw Error("Choose a regular local audio file.");
      return createHash("sha256")
        .update(
          [
            build,
            file,
            stat.dev,
            stat.ino,
            stat.size,
            stat.mtimeNs,
            stat.ctimeNs,
          ].join("\0"),
        )
        .digest("hex");
    };
    const before = fingerprint();
    const cached = join(cacheDir, before + ".json");
    if (existsSync(cached)) {
      try {
        return readGrid(JSON.parse(readFileSync(cached, "utf8")));
      } catch {
        // Recompute interrupted or obsolete entries from the operator's file.
      }
    }
    const temp = mkdtempSync(join(tmpdir(), "djbooth-"));
    try {
      const json = execFileSync(
        exe,
        [
          "analyzer",
          "analyze",
          file,
          temp,
          "--threads",
          "2",
          "--rhythm-mode",
          "normal",
        ],
        {
          env: { PATH: process.env.PATH },
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 240000,
          killSignal: "SIGKILL",
          encoding: "utf8",
          maxBuffer: 1024 * 1024,
        },
      );
      const { summary } = JSON.parse(json);
      const grid = readGrid({ summary });
      if (fingerprint() !== before)
        throw Error("Track changed during analysis.");
      // Drop all file paths and native diagnostics before caching.
      const { beat_grid, key, song_structure } = summary;
      saveJson(cached, {
        summary: {
          beat_grid,
          key,
          song_structure: {
            phrase_count: song_structure.phrase_count,
            first_phrases: song_structure.first_phrases.map(
              ({ beat }: { beat: number }) => ({ beat }),
            ),
          },
        },
      });
      return grid;
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  };
}
