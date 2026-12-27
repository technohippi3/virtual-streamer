import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { hostTurn, type Providers } from "../src/host.ts";
import { promptFor } from "../src/director.ts";
import { context, fallback } from "../src/show.ts";

const decision = {
  engine: "fixture",
  ms: 1,
  decision: "speak",
  cost: 0,
  input: 100,
  output: 8,
  reply: "The rooftop is all yours.",
};
const stub: Providers = {
  think: async () => decision,
  speak: async () => Buffer.from("test"),
};
const hang = (signal: AbortSignal) =>
  new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(Error("stopped")), {
      once: true,
    }),
  );

test("pass spends no voice quota", async () => {
  let called = false;
  const result = await Effect.runPromise(
    hostTurn(
      {
        think: async () => ({
          ...decision,
          decision: "pass",
          reply: undefined,
        }),
        speak: async () => {
          called = true;
          return Buffer.alloc(0);
        },
      },
      1000,
    ),
  );
  assert(result.ok);
  assert.equal(result.line.wav, undefined);
  assert.equal(called, false);
});
test("a single deadline interrupts the voice request", async () => {
  let signal: AbortSignal | undefined;
  const result = await Effect.runPromise(
    hostTurn(
      {
        ...stub,
        speak: (_, s) => {
          signal = s;
          return hang(s);
        },
      },
      35,
    ),
  );
  assert.deepEqual(result, { ok: false, reason: "Reply timed out" });
  assert.equal(signal?.aborted, true);
});
for (const provider of ["think", "speak"])
  test("stop interrupts " + provider, async () => {
    const controller = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>((done) => {
      started = done;
    });
    let running: AbortSignal | undefined;
    const stopHere = (signal: AbortSignal) => {
      running = signal;
      started();
      return hang(signal);
    };
    const ports: Providers =
      provider === "think"
        ? { ...stub, think: stopHere }
        : { ...stub, speak: (_, s) => stopHere(s) };
    const task = Effect.runPromise(hostTurn(ports, 2000), {
      signal: controller.signal,
    });
    await ready;
    controller.abort();
    await assert.rejects(task);
    assert.equal(running?.aborted, true);
  });
test("typed provider failure reveals only status", async () => {
  const result = await Effect.runPromise(
    hostTurn(
      {
        ...stub,
        think: async () => {
          throw Error("sensitive body HTTP 429");
        },
      },
      100,
    ),
  );
  assert.deepEqual(result, { ok: false, reason: "OpenRouter HTTP 429" });
});
test("the model sees the right queue and at most four completed lines", () => {
  const tracks = ["Glass Roof", "Low Orbit"];
  const cue = context(tracks, "chat", 32, 18, "What follows this one?");
  assert.equal(cue.now, tracks[0]);
  assert.equal(cue.next, tracks[1]);
  const changed = context(tracks, fallback(tracks).windows[1].action, 65, 21);
  assert.equal(changed.now, tracks[1]);
  assert.equal(changed.next, undefined);
  assert.match(changed.action, /crossfade/);
  const history = Array.from({ length: 6 }, (_, i) => ({ host: "Line " + i }));
  const messages = promptFor(cue, history);
  assert.deepEqual(JSON.parse(messages[1].content).history, history.slice(-4));
  const long = promptFor(
    cue,
    history.map((h) => ({ ...h, viewer: "a".repeat(210) })),
  );
  assert(Buffer.byteLength(JSON.stringify(long)) <= 1800);
  assert.equal(JSON.parse(long[1].content).history.at(-1).host, "Line 5");
});

import { fishText } from "../src/fish.ts";
import { decide, suitableForAir } from "../src/director.ts";
import { clipPath } from "../src/voice.ts";
import { deliveryFor, boothDelivery, boothLines } from "../src/script.ts";
test("only the Fish request receives a direction, scoped to the chosen clip", () => {
  const text = "You thought we were done?";
  assert.equal(fishText(text, deliveryFor("break")), "[excited] " + text);
  assert.equal(fishText(text, deliveryFor("quiet")), text);
  assert.equal(fishText(text, deliveryFor()), text);
  assert.throws(() => fishText("[excited] " + text));
  assert.throws(() => fishText("<whisper>Test</whisper>"));
  assert.notEqual(clipPath(text, "playful"), clipPath(text));
  assert.notEqual(clipPath(text, "playful"), clipPath(text, "excited"));
  assert(boothLines.every((s) => suitableForAir(s)));
  assert.equal(boothDelivery.length, boothLines.length);
  assert(!suitableForAir("[playful] Hello"));
});
test("GLM uses low reasoning effort and unsuitable output never reaches Fish", async (t) => {
  const model = "z-ai/glm-5.3-flash";
  let output = "Ditch the shirt.";
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.reasoning, { effort: "low", exclude: true });
      assert.equal(body.model, model);
      return Response.json({
        model,
        choices: [{ message: { content: output }, finish_reason: "stop" }],
      });
    },
  );
  const ask = () =>
    decide(
      "fixture",
      model,
      { action: "before a hit" },
      [{ host: "Come on in." }],
      new AbortController().signal,
    );
  for (const text of [
    "Ditch the shirt.",
    "Wait for the low end.",
    "Come on in.",
    "[warm] Hello",
    "<whisper>Test</whisper>",
  ]) {
    output = text;
    assert.equal((await ask()).decision, "filtered");
  }
  output = "I saved you a spot.";
  assert.equal((await ask()).reply, output);
});

test("chat asks for a direct answer and excludes the music brief", () => {
  const viewer = "Should we turn it down or invite them up?";
  const [rules, data] = promptFor({ action: "chat", viewer }, []);
  assert.match(rules.content, /Reply to the latest viewer/);
  assert(!rules.content.includes(viewer));
  assert.equal(JSON.parse(data.content).viewer, viewer);
  assert(!rules.content.includes("Before a big hit"));
  const [music] = promptFor({ action: "breathing space", kind: "break" }, []);
  assert.match(music.content, /Before a big hit/);
  assert.match(music.content, /callback must come from a real viewer/);
  assert.match(music.content, /Never continue your own monologue/);
  assert(!music.content.includes("Reply to the latest viewer"));
});

test("one delivered music call retires a chat callback while chat keeps the thread", () => {
  const earlier = { viewer: "What's that tune?", host: "Here you go." };
  const latest = {
    viewer: "We made our laundry room into a club.",
    host: "Call it Spin Cycle.",
  };
  const followUp = { host: "Spin Cycle, all yours." };
  const cue = { action: "break", kind: "break" as const };
  const before = [earlier, latest];
  const after = [...before, followUp];
  assert.deepEqual(JSON.parse(promptFor(cue, before)[1].content).history, [
    latest,
  ]);
  assert.deepEqual(JSON.parse(promptFor(cue, after)[1].content).history, []);
  assert.deepEqual(
    JSON.parse(
      promptFor({ action: "chat", viewer: "Which club?" }, after)[1].content,
    ).history,
    after,
  );
});
