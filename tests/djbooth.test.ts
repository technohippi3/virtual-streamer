import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyzer, compareGrid, readGrid } from "../src/djbooth.ts";

function fixture() {
  return {
    summary: {
      beat_grid: {
        first_beats: [
          { beat: 4, time_ms: 100 },
          { beat: 1, time_ms: 600 },
        ],
        first_downbeat_ms: 600,
        last_beat_ms: 160100,
        beat_count: 321,
        min_bpm: 120,
        max_bpm: 120,
      },
      key: "Dm",
      song_structure: {
        phrase_count: 15,
        first_phrases: [{ beat: 2 }, { beat: 66 }, { beat: 130 }],
      },
      files: [{ path: "private-output" }],
    },
  };
}

test("a pickup starts the grid and phrase numbers start at one", () => {
  const grid = readGrid(fixture());
  assert.equal(grid.firstDownbeat, 0.6);
  assert.deepEqual(grid.phrases, [0.6, 32.6, 64.6]);
  assert.equal(grid.phraseCount, 15);
  const view = compareGrid(grid, 120, 32.59);
  assert.equal(view.beatCorrectionMs, 10);
  assert.equal(view.downbeatCorrectionMs, 10);
  assert.equal(compareGrid(grid, 120, 180).downbeatCorrectionMs, null);
  assert.deepEqual(view.cueOptions, [0.6, 32.6]);
});

test("half-time changes the mix beat without moving the source phrase", () => {
  const grid = readGrid(fixture());
  const view = compareGrid(grid, 240);
  assert.equal(view.mixBpm, 240);
  assert.equal(view.bpmDelta, 0);
  assert.equal(view.beatCorrectionMs, null);
  assert.deepEqual(view.cueOptions, [16.6, 48.6]);
  assert.equal(compareGrid(grid, 60).mixBpm, 60);
  assert.equal(compareGrid(grid).bpmDelta, null);
  const conflict = compareGrid(grid, 193, 10);
  assert.equal(conflict.scale, 1);
  assert.equal(conflict.tempoConflict, true);
  assert.deepEqual(conflict.cueOptions, []);
  assert.equal(conflict.beatCorrectionMs, null);
  assert.deepEqual(compareGrid(grid, 120, 0, 70).cueOptions, [0.6]);
  assert.deepEqual(compareGrid(grid, 120, 0, 90).cueOptions, []);
});

test("reject variable timing, inconsistent timestamps and unordered phrases", () => {
  const value = fixture();
  const beats = value.summary.beat_grid;
  beats.min_bpm = 110;
  assert.throws(() => readGrid(value), /constant/);
  beats.min_bpm = 120;
  beats.last_beat_ms = 150000;
  assert.throws(() => readGrid(value), /timing/);
  beats.last_beat_ms = 160100;
  value.summary.song_structure.first_phrases[1].beat = 1;
  assert.throws(() => readGrid(value), /phrase/);
  assert.throws(() => readGrid(null), /constant/);
});

test("cache is local, omits paths, and invalidates when audio changes", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "studio-grid-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const exe = join(folder, "test-cli");
  const file = join(folder, "a track.flac");
  const cache = join(folder, "cache");
  writeFileSync(file, "fixture");
  writeFileSync(
    exe,
    `#!/bin/sh
set -eu
test "$1 $2" = "analyzer analyze"
test -f "$3"
test -d "$4"
printf 'x' >> "$0.calls"
printf '%s' '${JSON.stringify(fixture())}'
`,
    { mode: 0o700 },
  );
  const run = analyzer(exe, cache);
  assert.deepEqual(run(file), run(file));
  assert.equal(readFileSync(exe + ".calls", "utf8"), "x");
  const stored = readFileSync(join(cache, readdirSync(cache)[0]), "utf8");
  assert(!stored.includes("private-output") && !stored.includes(file));
  writeFileSync(join(cache, readdirSync(cache)[0]), "broken");
  assert.deepEqual(run(file), readGrid(fixture()));
  writeFileSync(file, "new fixture");
  run(file);
  assert.equal(readFileSync(exe + ".calls", "utf8"), "xxx");
});
