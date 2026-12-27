import { loadAvatar, manifestPath, selectionFile } from "../src/avatar.ts";
import { mkdirSync, writeFileSync, renameSync } from "node:fs";

try {
  const [input, label] = process.argv.slice(2);
  if (input) {
    const settings = { model: manifestPath(input), label: label ?? "Custom" };
    loadAvatar(settings);
    mkdirSync("private", { recursive: true, mode: 0o700 });
    const tmp = selectionFile + "." + process.pid + ".tmp";
    writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(tmp, selectionFile);
    console.log("Saved selection. Restart the studio and reload the stage.");
  }
  const active = loadAvatar();
  console.log(active.label, active.path);
} catch (err) {
  console.error(err instanceof Error ? err.message : "Cannot load this model.");
  process.exitCode = 1;
}
