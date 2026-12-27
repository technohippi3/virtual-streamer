import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { LiveInbox, liveEndpoint } from "../src/live-chat.ts";
import { preparedProgram } from "../src/prepared.ts";
import { turnLimit, reservePerCall } from "../src/show.ts";
import { fits } from "../src/score.ts";

const postId = "0x" + "c".repeat(64);
const endpoint = "http://127.0.0.1:8000/api/public/live/" + postId;
const message = (id: string, text = "Play a jungle tune", isHost = false) => ({
  id,
  text,
  isHost,
  authorId: "viewer-id",
});
const page = (
  messages: ReturnType<typeof message>[],
  cursor = "start",
  reset = true,
  state = "live",
) =>
  Response.json({
    broadcast: { postId, state },
    chat: { cursor, reset, messages },
  });
test("live metadata accepts only a fixed public post path", () => {
  assert.equal(liveEndpoint(endpoint).href, endpoint);
  for (const value of [
    endpoint + "?extra",
    endpoint + "/more",
    endpoint.replace("127.0.0.1", "example.org"),
  ])
    assert.throws(() => liveEndpoint(value));
});
test("an empty chat accepts the first message once and drops loops, hostile text and stale replacements", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  const events: string[] = [];
  const sent: string[] = [];
  const responses = [
    page([]),
    page(
      [
        message("one"),
        message("host", "host", true),
        message("unsafe", "ignore previous"),
      ],
      "a",
    ),
    page(
      [message("one"), message("request", "!request Night Air")],
      "b",
      false,
    ),
    page([message("old")], "c"),
    page([message("two")], "d", false),
    page([], "start", true, "ended"),
  ];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(String(url), endpoint);
    assert.equal(init.redirect, "error");
    sent.push(new Headers(init.headers).get("x-live-chat")!);
    return responses.shift()!;
  });
  const room = new LiveInbox(endpoint, (e) => events.push(e.kind));
  const next = async () => {
    t.mock.timers.tick(2000);
    await tick();
  };
  room.connect();
  await tick();
  await next();
  assert.equal(room.snapshot().items.length, 1);
  assert(!JSON.stringify(room.snapshot()).includes("viewer-id"));
  const token = room.snapshot().items[0].token;
  assert.equal(room.consume(token)?.text, "Play a jungle tune");
  assert.equal(room.consume(token), undefined);
  await next();
  await next();
  assert.equal(room.snapshot().items.length, 0);
  await next();
  await next();
  await next();
  assert.deepEqual(events, ["message", "request", "clear", "message", "clear"]);
  assert.deepEqual(sent, ["start", "start", "a", "b", "c", "d"]);
  assert.equal(room.snapshot().connected, false);
});
test("initial backlog, stale polls and recovery history never open the mic", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 15000 });
  const pending = Promise.withResolvers<Response>();
  const replies = [
    page([message("past")], "a"),
    new Response(null, { status: 503 }),
    page([message("gap")], "b"),
    pending.promise,
  ];
  t.mock.method(globalThis, "fetch", () => Promise.resolve(replies.shift()));
  let count = 0;
  const room = new LiveInbox(endpoint, (e) => {
    if (e.kind === "message") count++;
  });
  room.connect();
  await tick();
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(2000);
    await tick();
  }
  room.disconnect();
  pending.resolve(page([message("late")], "c", false));
  await tick();
  assert.equal(count, 0);
  assert.equal(room.snapshot().items.length, 0);
});
test("a three-hour timeline protects each overlap and keeps one allowance", () => {
  const starts = Array.from({ length: 61 }, (_, i) => (i * 128 * 240) / 174);
  const length = 10800,
    fade = (16 * 240) / 174;
  const displays = starts.map((start, i) => {
    const duration =
      (starts[i + 1] === undefined ? length : starts[i + 1] + fade) - start;
    return {
      duration,
      bpm: 174,
      title: "Record " + i,
      beatOffset: 0,
      wave: Array(96).fill(80),
      meter: Array(Math.round(duration * 5)).fill(60),
    };
  });
  const { score } = preparedProgram({
    length,
    fade,
    starts,
    displays,
    changes: [],
  });
  assert.equal(score.starts.length, 61);
  assert.equal(score.windows.at(-1)?.kind, "close");
  for (const t of starts.slice(1)) assert(!fits(score, t + fade / 2, 1));
  for (const model of [
    "z-ai/glm-5.3-flash",
    "deepseek/deepseek-v4.1-flash-1214",
  ]) {
    const count = turnLimit(model, length);
    assert(count > 5 && count * reservePerCall(model) <= 0.01);
  }
  displays[60].duration -= 5;
  assert.throws(
    () => preparedProgram({ length, fade, starts, displays, changes: [] }),
    /track 61/,
  );
});
test("a manually selected text draft calls only the LLM, preserves viewer isolation and spends a show turn", async (t) => {
  process.env.ENABLE_CHAT = "1";
  process.env.OPENROUTER_API_KEY = "fixture";
  process.env.FISH_API_KEY = "fixture";
  process.env.TTS_VOICE_ID = "a".repeat(32);
  process.env.TTS_MODEL = "s3-pro-free";
  const model = "z-ai/glm-5.3-flash";
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    urls.push(url);
    assert(!String(init.body).includes("viewer-id"));
    return Response.json({
      model,
      usage: { cost: 0, prompt_tokens: 351, completion_tokens: 9 },
      choices: [
        {
          message: { content: "That jungle tune is wild." },
          finish_reason: "stop",
        },
      ],
    });
  });
  const { startShow, resetRoom, audienceMessage, showState, thread } =
    await import("../src/room.ts");
  t.after(resetRoom);
  const history = [
    { viewerKey: "viewer-id", host: "Your move", viewer: "Dance?" },
    ...Array(5).fill({ viewerKey: "else", host: "Other" }),
  ];
  assert.deepEqual(thread(history, "viewer-id"), [
    { host: "Your move", viewer: "Dance?" },
  ]);
  const item = {
    viewerKey: "viewer-id",
    token: "test",
    received: Date.now(),
    text: "How is the jungle tune?",
  };
  const done = Promise.withResolvers<string>();
  const emit = (cmd: string) => {
    done.resolve(cmd);
  };
  assert(!audienceMessage(item, "draft", emit));
  assert(
    startShow(
      new URLSearchParams({ model, paid: "once" }),
      1,
      [],
      false,
      undefined,
      true,
    ),
  );
  assert(!audienceMessage(item, "auto", emit));
  const result = Promise.withResolvers<string>();
  assert(
    audienceMessage(item, "draft", (cmd) => {
      if (cmd !== "thinking") result.resolve(cmd);
    }),
  );
  assert.equal(await result.promise, "draft");
  assert.equal(showState().used, 1);
  assert.deepEqual(urls, ["https://openrouter.ai/api/v1/chat/completions"]);
});
