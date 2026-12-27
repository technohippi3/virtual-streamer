// Requires a separate chat service, an explicit test flag and a fresh port.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { writeFileSync, appendFileSync, mkdirSync } from "node:fs";
const port = process.env.PORT;
assert(port && port !== "4317" && process.argv.includes("--paid-once"));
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
    writeFileSync("evidence/rehearsal.webm", Buffer.alloc(0));
    await page.exposeFunction("capture", (data) =>
      appendFileSync("evidence/rehearsal.webm", Buffer.from(data, "base64")),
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
  await page.selectOption("#director", "z-ai/glm-5.3-flash");
  assert(await page.locator("#go").isDisabled());
  await page.check("#monitor");
  await page.locator("[data-reaction=surprise]").click();
  await frame.waitForSelector("#stage[data-reaction=surprise]", {
    timeout: 3500,
  });
  await page.screenshot({ path: "evidence/reaction.png" });
  await page.locator("[data-reaction=reset]").click();
  await frame.waitForSelector("#stage[data-reaction=idle]", { timeout: 3500 });
  await page.exposeFunction("observe", (s) => {
    const { cmd, action, text, used, engine, line, modelMs, voiceMs, cost } = s;
    logs.push({
      cmd,
      action,
      text,
      used,
      engine,
      line,
      modelMs,
      voiceMs,
      cost,
      at: Date.now(),
    });
    writeFileSync("evidence/show.json", JSON.stringify(logs, null, 2));
    console.log(cmd, used ?? "", modelMs ?? "", voiceMs ?? "", text ?? "");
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
  const heard = [];
  page.on("request", (r) => {
    if (r.url().includes("/heard?")) heard.push(Date.now());
  });
  await page.check("#paid");
  await page.click("#go");
  await page.waitForFunction(
    () => document.querySelector("#status").textContent === "Playing",
    null,
    { timeout: 7000 },
  );
  const wait = (ms) => page.waitForTimeout(ms);
  const start = Date.now();
  let mouth = 0,
    sent = false,
    snap = false;
  while (Date.now() - start < 130000) {
    const d = await frame.evaluate(() => ({
      ...document.getElementById("stage").dataset,
    }));
    if (+d.mouth > 0.12) {
      mouth++;
      if (!snap) {
        snap = true;
        await page.screenshot({ path: "evidence/show.png" });
      }
    }
    if (
      !sent &&
      +d.position > 46 &&
      +d.position < 51 &&
      (await page.isEnabled("#send"))
    ) {
      sent = true;
      await page.fill(
        "#viewer",
        "Drawing the skyline here. What color should I use for the windows?",
      );
      await page.click("#send");
    }
    if (logs.some((s) => s.cmd === "ended")) break;
    await wait(240);
  }
  if (record) await frame.evaluate(() => window.finish());
  console.log(
    "Mouth samples",
    mouth,
    "Delivered",
    heard.length,
    "Errors",
    errors.length,
  );
  assert(logs.some((s) => s.cmd === "ended"));
  assert(sent && mouth > 0 && heard.length > 0);
  assert(logs.filter((s) => s.cmd === "thinking").length <= 5);
  assert(!(await page.isChecked("#paid")) && (await page.isDisabled("#go")));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
