import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { analyzer, compareGrid, saveJson } from "../src/djbooth.ts";

function main() {
  const [manifest] = process.argv.slice(2);
  if (!manifest) throw Error("Usage: npm run analyze -- path/to/tracks.json");
  const items = JSON.parse(readFileSync(manifest, "utf8"));
  if (
    !Array.isArray(items) ||
    !items.length ||
    !items.every(
      (item) =>
        typeof item?.file === "string" &&
        (item.bpm === undefined ||
          (Number.isFinite(item.bpm) && item.bpm >= 30 && item.bpm <= 300)) &&
        (item.bars === undefined ||
          (Number.isSafeInteger(item.bars) && item.bars >= 17)) &&
        (item.offset === undefined ||
          (Number.isFinite(item.offset) && item.offset >= 0)),
    )
  )
    throw Error(
      "Expected tracks with file, optional bpm and optional offset in seconds. Optional bars must be at least 17.",
    );
  const dir = "private/djbooth";
  const analyze = analyzer(
    process.env.DJBOOTH_BIN ?? "private/bin/djbooth-rs",
    dir + "/cache",
  );
  const results = items.map(({ file, bpm, offset, bars }, index) => {
    const track = index + 1;
    try {
      const grid = analyze(resolve(dirname(manifest), file));
      const comparison = compareGrid(grid, bpm, offset, bars);
      console.log(
        track + "/" + items.length,
        comparison.mixBpm.toFixed(2),
        "BPM",
        grid.key,
        comparison.tempoConflict ? "Check tempo" : "",
      );
      return { track, grid, ...comparison };
    } catch {
      console.error(
        "Track",
        track,
        "failed. Check the file, codec and analyzer.",
      );
      process.exitCode = 1;
      return { track, error: "Analysis unavailable" };
    }
  });
  saveJson(dir + "/report.json", results);
  console.log("Saved private/djbooth/report.json");
}
try {
  main();
} catch (e) {
  console.error(
    e instanceof Error && !(e instanceof SyntaxError)
      ? e.message
      : "Check the track manifest.",
  );
  process.exitCode = 1;
}
