import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadQueue } from "../src/music.ts";
import { monitorDelay } from "../src/mixxx.ts";
import { maxTurns } from "../src/show.ts";

// No provider access. This test process only sees synthetic credentials and responses.
process.env.ENABLE_CHAT = "1";
process.env.OPENROUTER_API_KEY = "fixture";
process.env.FISH_API_KEY = "fixture";
process.env.TTS_VOICE_ID = "a".repeat(32);
process.env.TTS_MODEL = "s3-pro-free";

test("a local queue decodes two local excerpts and keeps file paths private", () => {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "show-"));
  try {
    process.chdir(dir);
    mkdirSync("private/music", { recursive: true });
    for (const file of ["01.mp3", "02.wav", "03.flac"])
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=sample_rate=8000",
        "-t",
        "65",
        "private/music/" + file,
      ]);
    const list = [
      { file: "01.mp3", title: "Glass Roof" },
      { file: "02.wav", title: "Low Orbit" },
    ];
    writeFileSync("private/music/queue.json", JSON.stringify(list));
    const flac = loadQueue(2, [
      { file: "03.flac", title: "A", displayTitle: "A" },
      { file: "02.wav", title: "B", displayTitle: "B" },
    ]);
    assert.equal(flac[0].data.toString("ascii", 0, 4), "RIFF");
    const queue = loadQueue();
    assert.deepEqual(
      queue.map((t) => t.title),
      list.map((t) => t.title),
    );
    for (const item of queue) {
      const data = item.data;
      assert.equal(data.readUInt32LE(data.indexOf("data") + 4), 65 * 192000);
      assert.equal(data.readUInt32LE(4), data.length - 8);
      assert.deepEqual(Object.keys(item), ["title", "data"]);
    }
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one show requires confirmation, consumes a cue once, and stays within its turn limit", async (t) => {
  const model = "z-ai/glm-5.3-flash";
  const calls: Array<{
    model: string;
    provider: { allow_fallbacks: boolean; max_price: { request: number } };
  }> = [];
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return Response.json({
      model,
      usage: { cost: 0, prompt_tokens: 234, completion_tokens: 12 },
      choices: [{ message: { content: "PASS" }, finish_reason: "stop" }],
    });
  });
  const room = await import("../src/room.ts");
  const params = new URLSearchParams({ model });
  assert(!room.startShow(params, 1, []));
  params.set("paid", "once");
  assert(room.startShow(params, 1, []));
  assert(!room.startShow(params, 2, []));
  const cue = new URLSearchParams({ id: "1", i: "0" });
  const passed = Promise.withResolvers<void>();
  const notify = (cmd: string) => {
    if (cmd === "passed") passed.resolve();
  };
  room.opportunity(cue, false, notify);
  room.opportunity(cue, false, notify);
  await passed.promise;
  room.opportunity(cue, false, notify);
  assert.equal(calls.length, 1);
  const { Readable } = await import("node:stream");
  const { ServerResponse } = await import("node:http");
  for (let i = 0; i < maxTurns; i++) {
    const req = Readable.from([
      JSON.stringify({ message: "Test turn " + i, model: "openrouter/free" }),
    ]) as import("node:http").IncomingMessage;
    const res = new ServerResponse(req);
    await room.chatRequest(req, res, notify);
  }
  assert.equal(calls.length, maxTurns);
  for (const call of calls) {
    assert.equal(call.model, model);
    assert.equal(call.provider.allow_fallbacks, false);
    assert.equal(call.provider.max_price.request, 0);
  }
  room.resetRoom();
  assert.deepEqual(room.showState(), {});
  assert(!room.startShow(new URLSearchParams({ model }), 2, []));
  room.opportunity(cue, false, notify);
  assert.equal(calls.length, maxTurns);
});

test("Mixxx cues use measured position, ignore browser timers and keep the handoff quiet", async (t) => {
  const room = await import("../src/room.ts");
  const prompts: Array<{ now: string; action: string; next?: string }> = [];
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    prompts.push(JSON.parse(body.messages[1].content));
    return Response.json({
      model: body.model,
      usage: { cost: 0, prompt_tokens: 234, completion_tokens: 12 },
      choices: [{ message: { content: "PASS" }, finish_reason: "stop" }],
    });
  });
  assert(
    room.startShow(
      new URLSearchParams({
        model: "deepseek/deepseek-v4.1-flash-1214",
        paid: "once",
      }),
      3,
      ["A", "B"],
      true,
    ),
  );
  let waiting = Promise.withResolvers<void>();
  const notify = (cmd: string) => {
    if (cmd === "passed") waiting.resolve();
  };
  room.opportunity(new URLSearchParams({ id: "3", i: "0" }), false, notify);
  assert.equal(prompts.length, 0);
  const deck = {
    seconds: 0.4,
    bpm: 121,
    length: 66,
    playing: true,
    loaded: true,
  };
  const first = {
    phase: "first" as const,
    a: deck,
    b: { ...deck, playing: false },
    fader: -1,
  };
  room.deckUpdate(first, false, notify);
  await waiting.promise;
  assert.equal(prompts[0].now, "A");
  assert.equal(prompts[0].next, "B");
  assert.doesNotMatch(prompts[0].action, /Mixxx|BPM/);
  room.deckUpdate(first, false, notify);
  room.deckUpdate(
    { ...first, phase: "mix", fader: 0, b: { ...deck, seconds: 4 } },
    false,
    notify,
  );
  assert.equal(prompts.length, 1);
  waiting = Promise.withResolvers<void>();
  room.deckUpdate(
    {
      ...first,
      phase: "second",
      fader: 1,
      a: { ...deck, playing: false },
      b: { ...deck, seconds: 10 },
    },
    false,
    notify,
  );
  await waiting.promise;
  assert.equal(prompts[1].now, "B");
  assert.match(prompts[1].action, /crossfade complete/);
  assert.equal(prompts[1].next, undefined);
  room.resetRoom();
});

test("local requests bypass providers and do not spend a show turn", async (t) => {
  const { Requests } = await import("../src/requests.ts");
  const room = await import("../src/room.ts");
  const inbox = new Requests(["Low Orbit"]);
  const { Readable } = await import("node:stream");
  const { ServerResponse } = await import("node:http");
  const req = Readable.from([
    JSON.stringify({ message: "!request Low Orbit" }),
  ]) as import("node:http").IncomingMessage;
  const res = new ServerResponse(req);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw Error();
  });
  assert(
    room.startShow(
      new URLSearchParams({
        model: "deepseek/deepseek-v4.1-flash-1214",
        paid: "once",
      }),
      41,
      ["Low Orbit"],
    ),
  );
  await room.chatRequest(req, res, () => {}, inbox);
  assert.equal(calls, 0);
  assert.equal(room.showState().used, 0);
  assert.equal(inbox.snapshot().items[0].status, "Already in this set");
  room.resetRoom();
});

for (const scenario of ["advancing", "stalled", "late"]) {
  test(
    "review checks the " + scenario + " deck again at playback",
    async (t) => {
      const room = await import("../src/room.ts");
      const { plan } = await import("../src/score.ts");
      const mp3 = execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=sample_rate=48000",
        "-t",
        "1",
        "-f",
        "mp3",
        "pipe:1",
      ]);
      const model = "deepseek/deepseek-v4.1-flash-1214";
      t.mock.method(globalThis, "fetch", async (url: string) =>
        url.includes("fish.audio")
          ? new Response(new Uint8Array(mp3))
          : Response.json({
              model,
              usage: { cost: 0, prompt_tokens: 234, completion_tokens: 12 },
              choices: [
                {
                  message: { content: "Listen to that." },
                  finish_reason: "stop",
                },
              ],
            }),
      );
      const score = plan([
        { changes: [], levels: [] },
        { changes: [{ start: 28, hit: 38, lift: 27 }], levels: [] },
      ]);
      const deck = {
        loaded: true,
        playing: true,
        seconds: 28 - 8,
        bpm: 117,
        length: 66,
      };
      const second = {
        phase: "second" as const,
        a: { ...deck, playing: false, seconds: 64 },
        b: deck,
        fader: 1,
      };
      const notices: string[] = [];
      const review = Promise.withResolvers<number>();
      const emit = (cmd: string, data?: object) => {
        notices.push(cmd);
        if (cmd === "review") review.resolve((data as { delay: number }).delay);
      };
      t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 30000 });
      try {
        assert(
          room.startShow(
            new URLSearchParams({ model, paid: "once" }),
            54,
            ["A", "B"],
            true,
            score,
          ),
        );
        room.deckUpdate(second, false, emit);
        const delay = await review.promise;
        assert(delay >= 4000);
        // The last 5 Hz report may lag the playback decision by nearly 200 ms.
        t.mock.timers.tick(delay - 190);
        if (scenario !== "stalled")
          room.deckUpdate(
            {
              ...second,
              b: {
                ...deck,
                seconds:
                  scenario === "late"
                    ? 36.54 + monitorDelay
                    : deck.seconds + (delay - 190) / 1000,
              },
            },
            false,
            emit,
          );
        t.mock.timers.tick(190);
        assert.equal(
          notices.at(-1),
          scenario === "advancing" ? "speak" : "passed",
        );
        assert.equal(notices.includes("speak"), scenario === "advancing");
      } finally {
        room.resetRoom();
      }
    },
  );
}

test("long shows keep the same paid limit and reject unpriced routes", async () => {
  const room = await import("../src/room.ts");
  const { plan } = await import("../src/score.ts");
  const tracks = Array.from({ length: 6 }, (_, i) => "Selection " + (i + 1));
  const score = plan(
    tracks.map(() => ({ changes: [], levels: [] })),
    900,
  );
  room.resetRoom();
  const paid = new URLSearchParams({ model: "z-ai/glm-5.3-flash" });
  assert(!room.startShow(paid, 42, tracks, true, score));
  paid.set("paid", "once");
  assert(room.startShow(paid, 42, tracks, true, score));
  assert.equal(room.showState().limit, 5);
  room.resetRoom();
  assert(
    !room.startShow(
      new URLSearchParams({ model: "openrouter/free", paid: "once" }),
      43,
      tracks,
      true,
      score,
    ),
  );
  assert(
    !room.startShow(
      new URLSearchParams({ model: "unlisted:free", paid: "once" }),
      44,
      tracks,
      true,
      score,
    ),
  );
});

test("standby chat requires a listed paid model and a single call opt-in", async (t) => {
  const room = await import("../src/room.ts");
  const { Readable } = await import("node:stream");
  const { ServerResponse } = await import("node:http");
  const model = "z-ai/glm-5.3-flash";
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)).model);
    return Response.json({
      model,
      usage: { cost: 0, prompt_tokens: 234, completion_tokens: 12 },
      choices: [{ message: { content: "PASS" }, finish_reason: "stop" }],
    });
  });
  room.resetRoom();
  async function send(selected: string, paid?: string) {
    const req = Readable.from([
      JSON.stringify({
        model: selected,
        paid,
        message: "Room for a requested tune?",
      }),
    ]) as import("node:http").IncomingMessage;
    const res = new ServerResponse(req);
    await room.chatRequest(req, res, () => {});
    return res.statusCode;
  }
  assert.equal(await send("openrouter/free", "once"), 400);
  assert.equal(await send(model), 409);
  assert.deepEqual(calls, []);
  assert.equal(await send(model, "once"), 200);
  assert.deepEqual(calls, [model]);
  assert.equal(await send(model), 409);
  assert.deepEqual(calls, [model]);
  room.resetRoom();
});

test("a cent covers every attempted call, including failures, with room for the closing", async () => {
  const { ShowAllowance, turnLimits, showBudget } = await import(
    "../src/show.ts"
  );
  const { plan } = await import("../src/score.ts");
  const score = plan(
    Array.from({ length: 6 }, () => ({ changes: [], levels: [] })),
    900,
  );
  const model = "z-ai/glm-5.3-flash";
  assert.equal(turnLimits(900)[model], 24);
  assert.equal(turnLimits(300)[model], 9);
  for (const [id, limit] of Object.entries(turnLimits(900))) {
    const cap = new ShowAllowance(id, 900, true);
    assert(cap.reserve * limit <= showBudget);
  }
  const cap = new ShowAllowance(model, 900, true);
  const cue = { action: "a quiet moment" };
  const chat = { ...cue, viewer: "Please play more of these." };
  for (let i = 0; i < 4; i++) assert(cap.take(cue, score, 55));
  assert(!cap.take(chat, score, 55));
  for (let i = 0; i < 6; i++) assert(cap.take(chat, score, 700));
  assert(!cap.take(chat, score, 701));
  while (cap.take(cue, score, 820)) {}
  assert.equal(cap.used, 23);
  assert(cap.take({ ...cue, kind: "close" }, score, 885));
  assert(!cap.take({ ...cue, kind: "close" }, score, 885));
  assert.equal(cap.used, 24);
});
test("a changed model or missing or excessive usage blocks later calls", async () => {
  const { ShowAllowance, fallback } = await import("../src/show.ts");
  const engine = "z-ai/glm-5.3-flash";
  const ok = { engine, cost: 0.00001, input: 252, output: 17 };
  for (const bad of [
    { engine: "unlisted" },
    { input: 4097 },
    { cost: 0.001 },
    { output: 385 },
    { cost: undefined },
  ]) {
    const cap = new ShowAllowance(engine, 900, true);
    cap.record(ok);
    assert.equal(cap.spent, ok.cost);
    assert.throws(() => cap.record({ ...ok, ...bad }));
    assert(!cap.take({ action: "chat" }, fallback([]), 0));
  }
});
