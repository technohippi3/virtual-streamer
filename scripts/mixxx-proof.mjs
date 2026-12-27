// Run against a local, offline Mixxx session with two operator-provided files.
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { writeFileSync, appendFileSync, mkdirSync } from "node:fs";
const port = process.env.PORT;
assert(port && port !== "4317");
const base = "http://127.0.0.1:" + port;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: [
    "--enable-unsafe-swiftshader",
    "--autoplay-policy=no-user-gesture-required",
    "--use-angle=swiftshader",
  ],
});
const logs = [],
  errors = [];
const record = process.argv.includes("--record");
let recordingAt = 0;
try {
  mkdirSync("evidence", { recursive: true });
  const page = await browser.newPage({
    viewport: { width: 1260, height: 950 },
  });
  page.on("pageerror", (err) => {
    errors.push(err.message);
    console.log("Page error", err.message);
  });
  if (record) {
    writeFileSync("evidence/mixxx.webm", Buffer.alloc(0));
    await page.exposeFunction("capture", (data) =>
      appendFileSync("evidence/mixxx.webm", Buffer.from(data, "base64")),
    );
    await page.addInitScript(() => {
      const old = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (...args) {
        if (args[0] === this.context.destination) {
          window.captureAudio = this.context.createMediaStreamDestination();
          old.call(this, window.captureAudio);
        }
        return old.apply(this, args);
      };
    });
  }
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const frame = page.frames()[1];
  await frame.waitForSelector("body[data-ready=yes]", { timeout: 24000 });
  assert(await page.locator("#go").isDisabled());
  await page.check("#monitor");
  await page.locator("[data-reaction=surprise]").click();
  await frame.waitForSelector("#stage[data-reaction=surprise]", {
    timeout: 3500,
  });
  await page.screenshot({ path: "evidence/mixxx-dashboard.png" });
  await page.locator("[data-reaction=reset]").click();
  await frame.waitForSelector("#stage[data-reaction=idle]", { timeout: 3500 });
  await page.exposeFunction("observe", (s) => {
    if (
      s.cmd !== "decks" ||
      logs.at(-1)?.decks?.phase !== s.decks.phase ||
      s.decks.phase === "mix"
    ) {
      console.log(
        s.cmd,
        s.decks?.phase ?? "",
        s.decks?.a.seconds ?? "",
        s.decks?.b.seconds ?? "",
        s.decks?.fader ?? "",
        s.reason ?? "",
      );
    }
    logs.push({ ...s, at: Date.now() });
    if (s.cmd !== "decks" || logs.length % 25 === 0)
      writeFileSync("evidence/mixxx.json", JSON.stringify(logs));
  });
  await page.evaluate(() =>
    events.addEventListener("message", (e) =>
      window.observe(JSON.parse(e.data)),
    ),
  );
  if (record)
    await frame.evaluate(() => {
      const stream = document.getElementById("stage").captureStream(15);
      stream.addTrack(window.captureAudio.stream.getAudioTracks()[0]);
      const rec = new MediaRecorder(stream, {
        mimeType: "video/webm;codecs=vp8,opus",
        videoBitsPerSecond: 1300000,
      });
      let queue = Promise.resolve();
      rec.ondataavailable = (e) => {
        if (e.data.size)
          queue = queue.then(async () => {
            const audioBytes = new Uint8Array(await e.data.arrayBuffer());
            let str = "";
            for (let i = 0; i < audioBytes.length; i += 16384)
              str += String.fromCharCode(...audioBytes.subarray(i, i + 16384));
            await window.capture(btoa(str));
          });
      };
      window.finish = () =>
        new Promise((resolve) => {
          rec.onstop = () => queue.then(resolve);
          rec.stop();
        });
      rec.start(2000);
    });
  recordingAt = Date.now();
  await page.click("#rehearse");
  const start = Date.now();
  let first = 0,
    second = 0,
    leaks = 0;
  const captures = new Set();
  while (Date.now() - start < 155000) {
    const data = await frame.evaluate(() => ({
      ...document.getElementById("stage").dataset,
    }));
    for (const [at, label] of [
      [7, "a"],
      [60, "blend"],
      [82, "b"],
    ]) {
      if (+data.position >= at && !captures.has(label)) {
        captures.add(label);
        const png = await frame.evaluate(() =>
          document.getElementById("stage").toDataURL(),
        );
        writeFileSync(
          "evidence/deck-" + label + ".png",
          Buffer.from(png.split(",")[1], "base64"),
        );
      }
    }
    if (+data.mouth > 0.08) {
      if (data.deck === "first" && +data.position < 14) {
        if (!first) await page.screenshot({ path: "evidence/mixxx-take.png" });
        first++;
      } else if (data.deck === "second" && +data.position < 78) second++;
      else leaks++;
    }
    if (logs.at(-1)?.cmd === "ended") break;
    await page.waitForTimeout(220);
  }
  if (record) await frame.evaluate(() => window.finish());
  const decks = logs.filter((s) => s.cmd === "decks").map((s) => s.decks);
  console.log({ first, second, leaks, samples: decks.length, errors });
  assert(first > 0 && second > 0 && !leaks);
  assert(
    decks.some(
      (d) =>
        d.phase === "mix" &&
        d.a.playing &&
        d.b.playing &&
        Math.abs(d.fader) < 0.15,
    ),
  );
  assert(
    decks.some(
      (d) =>
        d.phase === "second" && !d.a.playing && d.b.playing && d.fader === 1,
    ),
  );
  assert(decks.at(-1)?.phase === "done");
  assert(!logs.some((s) => s.cmd === "thinking"));
  assert(logs.at(-1)?.cmd === "ended" && !logs.at(-1)?.reason);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

// Keep startup outside the review copy. The original browser capture stays intact.
if (record) {
  const firstDeck = logs.find((event) => event.cmd === "decks");
  const from = Math.max(
    0,
    (firstDeck.at - recordingAt) / 1000 - firstDeck.decks.a.seconds + 0.95,
  );
  execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      "-i",
      "evidence/mixxx.webm",
      "-vf",
      "trim=start=" + from + ",setpts=PTS-STARTPTS,fps=15",
      "-af",
      "atrim=start=" +
        from +
        ",asetpts=PTS-STARTPTS,aresample=async=1,afade=t=in:st=0:d=0.7,afade=t=out:st=118:d=2",
      "-t",
      "120.4",
      "-c:v",
      "libx264",
      "-crf",
      "18",
      "-preset",
      "veryfast",
      "-threads",
      "3",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      "evidence/mixxx-full.mp4",
    ],
    { stdio: "inherit", timeout: 180000 },
  );
}
