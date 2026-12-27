import { boothDelivery } from "../src/script.ts";
import { synthesize } from "../src/fish.ts";
// The preparation command caches fixed lines. No credentials are stored.
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { cacheDir, clipPath, lines, model, boothLines } from "../src/voice.ts";

async function prepare() {
  const key = process.env.FISH_API_KEY?.trim();
  delete process.env.FISH_API_KEY;
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  const script = process.argv.includes("--booth") ? boothLines : lines;
  for (const [i, text] of script.entries()) {
    const delivery = script === boothLines ? boothDelivery[i] : undefined;
    const path = clipPath(text, delivery);
    if (existsSync(path)) {
      console.log("Cached host line", i + 1);
      continue;
    }
    if (!key) throw Error("Missing FISH_API_KEY in the development project.");
    const wav = await synthesize(
      key,
      text,
      AbortSignal.timeout(45000),
      delivery,
    );
    const temp = path + "." + process.pid + ".tmp";
    writeFileSync(temp, wav, { mode: 0o600 });
    renameSync(temp, path);
    console.log(
      "Prepared host line",
      i + 1,
      model,
      ((wav.length - 44) / 96000).toFixed(2) + "s",
    );
  }
}
prepare().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
