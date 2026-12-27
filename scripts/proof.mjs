import { chromium } from "playwright-core";
import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: [
    "--enable-unsafe-swiftshader",
    "--autoplay-policy=no-user-gesture-required",
    "--use-angle=swiftshader",
  ],
});
try {
  const p = await browser.newPage({ viewport: { width: 1180, height: 810 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (!r.ok()) errors.push(String(r.status()) + " " + r.url());
  });
  const origin = "http://127.0.0.1:" + (process.env.PORT ?? 4318);
  await p.goto(origin, { waitUntil: "domcontentloaded" });
  const view = p.frameLocator("iframe");
  await view.locator("body[data-ready=yes]").waitFor({ timeout: 15000 });
  const stage = view.locator("#stage");
  const button = (name) => p.getByRole("button", { name, exact: true }).click();
  const frame = p.frames()[1];
  const at = async (t) =>
    frame.waitForFunction(
      (t) => +document.querySelector("canvas").dataset.position >= t,
      t,
      { timeout: 12000 },
    );
  const mouth = async () => Number(await stage.getAttribute("data-mouth"));
  await p.screenshot({ path: "evidence/dashboard.png" });
  await writeFile(
    "evidence/scene.png",
    Buffer.from(
      (await stage.evaluate((el) => el.toDataURL())).split(",")[1],
      "base64",
    ),
  );
  const info = await (await p.request.get(origin + "/voice")).json();
  assert.equal(await p.locator("#provider").textContent(), info.label);
  if (process.env.TTS_PROVIDER)
    assert.equal(info.provider, process.env.TTS_PROVIDER);
  console.log("Host voice", info.label);
  const requests = [];
  p.on("request", (r) => {
    if (r.method() === "POST" || !r.url().startsWith(origin + "/"))
      requests.push(r.method());
  });
  await button("Preview voice");
  await frame.waitForFunction(
    () => +document.querySelector("canvas").dataset.mouth > 0.25,
    null,
    { timeout: 4500 },
  );
  assert.equal(await p.locator("#status").textContent(), "Standby");
  await button("Stop preview");
  await frame.waitForFunction(
    () => document.querySelector("canvas").dataset.position === "-1.000",
    null,
    { timeout: 3000 },
  );
  assert.equal(await mouth(), 0);
  assert.deepEqual(requests, []);
  await button("Start take");
  await at(0.5);
  assert.equal(await mouth(), 0);
  await frame.waitForFunction(
    () => +document.querySelector("canvas").dataset.mouth > 0.4,
    null,
    { timeout: 9000 },
  );
  await writeFile(
    "evidence/speaking.png",
    Buffer.from(
      (await stage.evaluate((el) => el.toDataURL())).split(",")[1],
      "base64",
    ),
  );
  await button("Mute voice");
  const muteRequestedAt = Number(await stage.getAttribute("data-position"));
  await frame.waitForFunction(
    () => document.querySelector("canvas").dataset.muted === "true",
    null,
    { timeout: 1000 },
  );
  await at(Math.max(6.4, muteRequestedAt + 0.1));
  assert.equal(await mouth(), 0);
  await button("Unmute voice");
  await button("Stop");
  await frame.waitForFunction(
    () => document.querySelector("canvas").dataset.position === "-1.000",
    null,
    { timeout: 3000 },
  );
  assert.equal(+(await stage.getAttribute("data-position")), -1);
  await button("Start take");
  await at(0.3);
  await button("Skip line");
  await at(5.9);
  assert.equal(await mouth(), 0);
  if (process.argv.includes("--isolation")) {
    await at(12);
    await at(19);
    const result = await frame.evaluate(async () => {
      let samples = 0,
        peak = 0;
      const canvas = document.querySelector("#stage");
      await new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          const t = Number(canvas.dataset.position);
          if (t >= 23 && t <= 46) {
            samples++;
            peak = Math.max(peak, Number(canvas.dataset.mouth));
          }
          if (t > 46) {
            observer.disconnect();
            resolve();
          }
        });
        observer.observe(canvas, {
          attributes: true,
          attributeFilter: ["data-position"],
        });
      });
      return { samples, peak };
    });
    console.log("Background speech from 23 to 46 seconds", result);
    assert(result.samples > 100);
    assert.equal(result.peak, 0);
  }
  await button("Stop");
  assert.deepEqual(errors, []);
  console.log(
    "PASS | rig, spoken cue, mute, stop, restart, skip and console checks",
  );
} finally {
  await browser.close();
}
