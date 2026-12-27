import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { elapsed, readDecks, type Reading } from "../src/mixxx.ts";

test("the controller follows deck time, waits through stalls, and stops after deck B", () => {
  const state = new Map<string, number>();
  const engine = {
    beginTimer: () => 1,
    getValue: (group: string, key: string) => state.get(group + key) ?? 0,
    setValue: (group: string, key: string, value: number) =>
      state.set(group + key, value),
  };
  const samples: Reading[] = [];
  const controller = runInNewContext(
    readFileSync("mixxx/NightShift.js", "utf8") + "\nNightShift",
    {
      engine,
      print: (line: string) =>
        samples.push(JSON.parse(line.slice("NS_DECK ".length))),
    },
  );
  const a = "[Channel1]",
    b = "[Channel2]";
  for (const d of [a, b]) {
    engine.setValue(d, "duration", 66);
    engine.setValue(d, "track_loaded", 1);
    engine.setValue(d, "bpm", 120);
  }
  controller.init();
  controller.command(0, 60, 127);
  const update = (left: number, right: number) => {
    engine.setValue(a, "playposition", left / 66);
    engine.setValue(b, "playposition", right / 66);
    for (let i = 0; i < 6; i++) controller.poll();
    return samples.at(-1)!;
  };
  assert.equal(update(55, 0).phase, "first");
  assert.equal(update(55, 0).b.playing, false);
  assert.equal(update(56, 0).b.playing, true);
  const middle = update(60, 4);
  assert(readDecks(middle));
  assert(!readDecks({ ...middle, fader: NaN }));
  assert.equal(elapsed(middle), 60);
  assert.equal(middle.fader, 0);
  assert(middle.a.playing && middle.b.playing);
  const after = update(64, 8);
  assert.equal(after.phase, "second");
  assert(!after.a.playing && after.b.playing);
  assert.equal(after.fader, 1);
  assert.equal(update(64, 64).phase, "done");
  assert.equal(engine.getValue(b, "play"), 0);
  controller.command(0, 61, 127);
  assert.equal(engine.getValue("[Master]", "crossfader"), -1);
});

function simulateClub() {
  const state = new Map<string, number>();
  const engine = {
    beginTimer: () => 1,
    getValue: (g: string, k: string) => state.get(g + k) ?? 0,
    setValue: (g: string, k: string, v: number) => state.set(g + k, v),
  };
  const readings: Reading[] = [];
  const controller = runInNewContext(
    readFileSync("mixxx/NightShift.js", "utf8") + "\nNightShift",
    {
      engine,
      print: (s: string) => readings.push(JSON.parse(s.slice(8))),
    },
  );
  const channels = ["[Channel1]", "[Channel2]"];
  for (const c of channels) {
    engine.setValue(c, "duration", 492);
    engine.setValue(c, "track_loaded", 1);
  }
  controller.init();
  controller.command(0, 60, 127);
  return {
    controller,
    readings,
    engine,
    channels,
    advance() {
      for (const c of channels)
        if (engine.getValue(c, "play")) {
          engine.setValue(
            c,
            "playposition",
            engine.getValue(c, "playposition") + 0.04 / 492,
          );
        }
      controller.poll();
    },
  };
}
test("the six-song controller seeks the idle deck and completes five crossfades", () => {
  const { controller, readings, engine, channels, advance } = simulateClub();
  for (let i = 0; i < 22600 && controller.phase !== "done"; i++) advance();
  const phases = readings.filter((r, i) => readings[i - 1]?.phase !== r.phase);
  assert.deepEqual(
    phases.map((r) => r.phase),
    [
      "first",
      "mix",
      "second",
      "mix",
      "first",
      "mix",
      "second",
      "mix",
      "first",
      "mix",
      "second",
      "done",
    ],
  );
  assert.deepEqual(
    phases.filter((r) => r.phase === "mix").map((r) => [r.a.index, r.b.index]),
    [
      [0, 1],
      [2, 1],
      [2, 3],
      [4, 3],
      [4, 5],
    ],
  );
  for (const [i, r] of readings.entries()) {
    assert(readDecks(r));
    if (i) assert(elapsed(r) >= elapsed(readings[i - 1]) - 0.06);
  }
  const end = readings.at(-1)!;
  assert(Math.abs(elapsed(end) - 900) < 0.08);
  assert(!readDecks({ ...end, b: { ...end.b, index: 6 } }));
  assert(!readDecks({ ...end, a: { ...end.a, index: 1 } }));
  assert(channels.every((c) => !engine.getValue(c, "play")));
});
test("a missed seek stops the mix before the wrong record can start", () => {
  const { controller, readings, engine, channels, advance } = simulateClub();
  for (let i = 0; i < 4200 && controller.phase !== "second"; i++) advance();
  assert.equal(controller.phase, "second");
  engine.setValue(channels[0], "playposition", 0);
  engine.setValue(channels[1], "playposition", 150 / 492);
  advance();
  assert.equal(controller.phase, "idle");
  assert(readings.some((r) => !readDecks(r)));
  assert(channels.every((c) => !engine.getValue(c, "play")));
});
