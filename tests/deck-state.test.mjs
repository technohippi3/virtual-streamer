import test from "node:test";
import assert from "node:assert/strict";
import { browserDecks, monitorTimeline } from "../public/deck-state.js";
import { deckDisplay } from "../src/music.ts";
test("live markers interpolate measured deck positions and hold the last sample on a stall", () => {
  const track = { playing: true, seconds: 41, bpm: 120, length: 66 };
  const queued = { playing: false, seconds: 0, bpm: 119, length: 66 };
  const q = monitorTimeline();
  q.push(1, { a: track, b: queued, fader: -1 });
  q.push(1.2, { a: { ...track, seconds: 41.2 }, b: queued, fader: -0.8 });
  assert.equal(q.sample(0.9), undefined);
  const sample = q.sample(1.1);
  assert(Math.abs(sample.a.seconds - 41.1) < 1e-6);
  assert.equal(sample.b.seconds, 0);
  assert(Math.abs(sample.fader + 0.9) < 1e-6);
  assert.equal(q.sample(28).a.seconds, 41.2);
  q.push(32, {
    a: { ...track, seconds: 64, playing: false },
    b: { ...track, seconds: 8 },
    fader: 1,
  });
  assert.equal(q.sample(31).a.seconds, 41.2);
  assert.equal(q.sample(32).a.playing, false);
  assert.equal(q.sample(32).b.playing, true);
});
test("browser playback advances only the appropriate deck", () => {
  const tracks = [{ duration: 66 }, { duration: 66 }];
  assert.equal(browserDecks(54, tracks).b.playing, false);
  assert.equal(browserDecks(60, tracks).fader, 0);
  assert.equal(browserDecks(60, tracks).b.seconds, 4);
  assert.equal(browserDecks(88, tracks).a.seconds, 64);
  assert.equal(browserDecks(88, tracks).a.playing, false);
  assert.equal(browserDecks(60, tracks.slice(0, 1)).b, undefined);
});
test("waveforms preserve silence and use both channels without leaking source metadata", () => {
  const wav = Buffer.alloc(44 + 48000 * 4);
  wav.write("data", 36);
  for (let i = 24000; i < 48000; i++) wav.writeInt16LE(12000, 44 + i * 4 + 2);
  const info = deckDisplay(wav, "Track A");
  assert.equal(info.duration, 1);
  assert.equal(info.wave.length, 96);
  assert(info.wave.slice(0, 48).every((n) => n === 0));
  assert(info.wave.slice(48).every((n) => n === 100));
  assert.deepEqual(Object.keys(info), ["title", "wave", "duration"]);
});
test("deck interpolation never blends positions across a song replacement", () => {
  const q = monitorTimeline();
  const b = { index: 1, seconds: 11, playing: true };
  const a = { index: 0, seconds: 160, playing: false };
  q.push(0, { a, b, fader: 1, position: 160 });
  q.push(0.2, {
    a: { ...a, index: 2, seconds: 0 },
    b: { ...b, seconds: 11.2 },
    fader: 1,
    position: 160.2,
  });
  const m = q.sample(0.1);
  assert.equal(m.a.index, 0);
  assert.equal(m.a.seconds, 160);
  assert.equal(m.position, 160.1);
  assert.equal(q.sample(0.2).a.index, 2);
});

test("highlight controls replay the next call and crossfade and wrap after the last", async (t) => {
  const { replay } = await import("../public/replay.js");
  const controls = [];
  function element() {
    return {
      setAttribute() {},
      addEventListener() {},
      append(el) {
        controls.push(el);
      },
      classList: { add() {} },
      currentTime: 0,
      paused: true,
      async play() {
        this.paused = false;
      },
    };
  }
  const original = globalThis.document;
  globalThis.document = { createElement: element, body: element() };
  t.after(() => {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  });
  const deck = { playing: false, seconds: 0 };
  const point = (at, phase) => [at, { phase, a: deck, b: deck, fader: 0 }];
  const recording = {
    voice: [
      { at: 10, levels: [65] },
      { at: 40, levels: [55] },
    ],
    frames: [
      point(0, "first"),
      point(20, "mix"),
      point(20.2, "mix"),
      point(30, "second"),
      point(60, "mix"),
    ],
  };
  const scene = replay(
    {
      ...recording,
      chat: [{ at: 6, message: "One more?", skipped: true }],
    },
    "glm",
  );
  const button = (label) =>
    controls.find((el) => el.textContent === label).onclick();
  assert.equal(scene.mouth(10), 0);
  assert.equal(scene.gesture(10), undefined);
  button("Next DJ call");
  assert.equal(scene.player.currentTime, 8.5);
  assert.equal(scene.gesture(7.1).kind, "read");
  assert.equal(scene.gesture(7.7), undefined);
  assert.equal(scene.mouth(7.1), 0);
  assert.equal(scene.mouth(10), 0.65);
  assert.equal(scene.gesture(10).kind, "smile");
  assert.equal(scene.gesture(11), scene.gesture(10));
  assert.equal(scene.gesture(12.5), undefined);
  assert.equal(scene.mouth(10.2), 0);
  button("Next DJ call");
  assert.equal(scene.player.currentTime, 38.5);
  button("Next mix");
  assert.equal(scene.player.currentTime, 58);
  button("Next mix");
  assert.equal(scene.player.currentTime, 18);
  assert.equal(scene.sample(36).phase, "second");
  assert.equal(scene.sample(20).phase, "mix");
  controls.length = 0;
  const connected = replay(
    { voice: [{ at: 30 }], mixes: [52, 140] },
    "connected",
  );
  assert.equal(connected.player.src, "/connected.webm");
  assert(connected.player.playsInline);
  button("Next DJ call");
  assert.equal(connected.player.currentTime, 28.5);
  button("Next mix");
  assert.equal(connected.player.currentTime, 50);
});

test("the audio thread joins split stereo samples and drops only expired frames", async () => {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  let Processor;
  runInNewContext(readFileSync("public/deck-processor.js", "utf8"), {
    AudioWorkletProcessor: class {
      port = { postMessage() {} };
    },
    registerProcessor: (_, p) => {
      Processor = p;
    },
  });
  const node = new Processor({ processorOptions: { delay: 1 / 48000 } });
  const render = (n) => {
    const out = [new Float32Array(n), new Float32Array(n)];
    node.process([], [out]);
    return out.map((a) => [...a]);
  };
  const raw = Buffer.from([0, 64, 0, 192, 0, 128, 0, 32]);
  node.receive(raw.subarray(0, 1));
  node.receive(raw.subarray(1));
  assert.deepEqual(render(3), [
    [0, 0.5, -1],
    [0, -0.5, 0.25],
  ]);
  assert.equal(node.missing, 0);
  assert.deepEqual(render(1), [[0], [0]]);
  assert.equal(node.missing, 1);
  node.receive(raw);
  assert.deepEqual(render(1), [[-1], [0.25]]);
  assert.equal(node.missing, 1);
});
test("beat motion follows the audible deck and the eyes follow chat without opening the mouth", async () => {
  const { performer } = await import("../public/performer.js");
  const actor = performer(),
    a = { playing: true, bpm: 90, seconds: 2 };
  const beat = actor.sample(200, 2, 0, { a, fader: -1 });
  const half = actor.sample(200, 2, 0, {
    a: { ...a, seconds: 2 + 1 / 3 },
    fader: -1,
  });
  assert(beat.pitch + 8 < half.pitch);
  const down = actor.sample(200, 2, 0, { a, fader: 0, phase: "mix" });
  assert(down.gazeY < beat.gazeY - 0.5);
  actor.react("read", 210);
  const chat = actor.sample(700, 2.5, 0, { a, fader: -1 });
  assert.equal(chat.mouth, 0);
  assert(chat.gazeY > 0);
  assert.equal(actor.sample(700, 2.5, 0.62, { a, fader: -1 }).mouth, 0.62);
});

test("silent chat, passes and canceled replies release the host's attention", async () => {
  const { performer } = await import("../public/performer.js");
  const actor = performer();
  for (const [i, cmd] of ["passed", "cancel", "skip", "mute"].entries()) {
    const start = 4000 * i;
    actor.event({ cmd: "thinking", intent: "playful" }, start);
    actor.event({ cmd: "review", delay: 4000 }, start + 200);
    const glance = actor.sample(start + 550, 1, 0);
    assert.equal(glance.reaction, "read");
    assert.equal(glance.lip, 0);
    actor.event({ cmd }, start + 610);
    assert.equal(actor.sample(start + 660, 1.1, 0).reaction, "idle");
  }
  actor.event({ cmd: "thinking", automatic: true }, 18000);
  assert.equal(actor.sample(18500, 2, 0).reaction, "idle");
  actor.event({ cmd: "speak", intent: "thanks" }, 19000);
  const reply = actor.sample(19100, 3, 0.65);
  assert.equal(reply.reaction, "thanks");
  assert(reply.lip > 0.2);
  actor.event({ cmd: "mute" }, 19120);
  assert.equal(actor.sample(19140, 3.04, 0).lip, 0);
});

test("automatic request glances are spaced out and a new take resets them", async () => {
  const { performer } = await import("../public/performer.js");
  const actor = performer();
  function request(ms) {
    actor.react("request", ms, false);
    return actor.sample(ms + 220, 1, 0).reaction;
  }
  assert.equal(request(1000), "request");
  assert.equal(request(8000), "idle");
  assert.equal(request(21000), "request");
  actor.event({ cmd: "start" }, 22000);
  assert.equal(request(22500), "request");
});

test("the drop uses a measured beat only when the track has a clear pulse", async () => {
  const { beatOrigin } = await import("../src/program.ts");
  const { planDrops } = await import("../public/performer.js");
  const pcm = Buffer.alloc(44 + 48000 * 4 * 15);
  pcm.write("data", 36);
  assert.equal(beatOrigin(pcm), undefined);
  for (let beat = 0; beat < 22; beat++) {
    const at = 44 + 4 * (12000 + beat * 32000);
    pcm.writeInt16LE(24000, at);
  }
  const beatOffset = beatOrigin(pcm);
  assert(Math.abs(beatOffset - 0.25) < 0.02);
  const score = {
    changes: [
      { start: 2, hit: 4, lift: 8 },
      { start: 5, hit: 8.09, lift: 33 },
      { start: 9, hit: 10, lift: 31 },
    ],
  };
  const drops = planDrops(score, [{ bpm: 90, beatOffset }]);
  assert.equal(drops.length, 1);
  assert(Math.abs(drops[0].hit - 8.25) < 0.02);
  assert.equal(planDrops(score, [{ bpm: 90 }])[0].hit, 8.09);
});

test("laughter and thanks each close the eyelids only once", async () => {
  const { performer } = await import("../public/performer.js");
  for (let seed = 0; seed < 40; seed++) {
    const actor = performer({ seed });
    for (const [i, kind] of ["laugh", "thanks"].entries()) {
      const start = 2 + 3 * i;
      const closed = [];
      for (let frame = -15; frame < 55; frame++) {
        const t = start + frame / 30;
        if (!frame) actor.react(kind, t * 1000);
        const pose = actor.sample(t * 1000, t, 0);
        if (frame >= 0 && pose.eye < 0.27) closed.push(frame);
      }
      assert(closed.length > 9);
      assert.equal(closed.at(-1) - closed[0] + 1, closed.length);
    }
  }
});

test("prepared audio follows both decks through a seek, a reverse fade and the last track", async () => {
  const { preparedDecks } = await import("../public/deck-state.js");
  const displays = [0, 1, 2].map(() => ({
    duration: 100,
    bpm: 174,
    meter: Array(500).fill(74),
  }));
  const sample = (t) =>
    preparedDecks(t, displays, { starts: [0, 80, 160], fade: 20 });
  assert.equal(sample(90).fader, 0);
  assert.equal(sample(172).a.index, 2);
  assert.equal(sample(172).b.index, 1);
  assert.equal(sample(172).phase, "mix");
  assert.equal(sample(217).a.seconds, 57);
  assert.equal(sample(217).b.loaded, false);
  assert.equal(sample(25).a.level, 0.74);
});
