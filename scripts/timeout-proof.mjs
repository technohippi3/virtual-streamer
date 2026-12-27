// Use a real service with no renderer attached, as if the dashboard closed.
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
const port = 4320;
const origin = "http://127.0.0.1:" + port;
const proc = spawn(process.execPath, ["service.ts"], {
  env: {
    PATH: process.env.PATH,
    PORT: String(port),
    TMPDIR: process.env.TMPDIR,
  },
});
const signal = AbortSignal.timeout(155000);
try {
  let ready = false;
  for await (const c of proc.stdout) {
    if (c.toString().includes(origin)) {
      ready = true;
      break;
    }
  }
  assert(ready);
  const events = await fetch(origin + "/events", { signal });
  const send = async (cmd) => {
    const r = await fetch(origin + "/" + cmd, {
      method: "POST",
      headers: { Origin: origin, "X-Rehearsal": "local" },
      signal,
    });
    assert.equal(r.status, 204);
  };
  await send("start");
  const start = Date.now();
  let started = false,
    ended = false;
  let text = "";
  for await (const part of events.body) {
    text += new TextDecoder().decode(part);
    while (text.includes("\n\n")) {
      const at = text.indexOf("\n\n"),
        s = JSON.parse(text.slice(6, at));
      text = text.slice(at + 2);
      if (s.cmd === "start") started = s.playing;
      if (s.cmd === "ended") {
        assert.equal(s.generation, 1);
        assert.equal(s.playing, false);
        ended = true;
      }
    }
    if (ended) break;
  }
  assert(started && ended);
  const elapsed = Date.now() - start;
  assert(elapsed >= 124000 && elapsed < 145000);
  await send("start");
  await send("stop");
  console.log(
    "PASS | abandoned take ended after",
    elapsed,
    "ms and restart succeeded",
  );
} finally {
  if (proc.exitCode === null) {
    const closing = once(proc, "exit");
    proc.kill();
    await closing;
  }
}
