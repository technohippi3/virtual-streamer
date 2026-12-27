import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { loadAvatar } from "../src/avatar.ts";

const problems: string[] = [];
function need(ok: boolean, message: string) {
  if (!ok) problems.push(message);
}
const [major, minor] = process.versions.node.split(".").map(Number);
need(major > 24 || (major === 24 && minor >= 2), "Install Node 24.2 or later.");
for (const pkg of ["effect", "pixi-live2d-display", "pixi.js"]) {
  need(
    existsSync("node_modules/" + pkg + "/package.json"),
    "Missing " + pkg + ". Run npm ci --ignore-scripts.",
  );
}
need(
  existsSync("private/purismcore.js"),
  "Run npm run setup to install the browser runtime.",
);
try {
  const avatar = loadAvatar();
  console.log("Avatar", avatar.label, avatar.path);
} catch (e) {
  problems.push(e instanceof Error ? e.message : "Check the selected model.");
}
const ff = spawnSync("ffmpeg", ["-hide_banner", "-filters"], {
  encoding: "utf8",
  timeout: 15000,
  env: { PATH: process.env.PATH },
});
need(
  ff.status === 0 && /\bflite\s/.test(ff.stdout ?? ""),
  "Install FFmpeg with the flite filter for the offline voice.",
);
if (process.argv.includes("--mixxx")) {
  for (const [program, ...args] of [
    ["flatpak", "info", "org.mixxx.Mixxx"],
    ["pactl", "info"],
    ["pw-link", "--version"],
    ["parec", "--version"],
  ]) {
    const result = spawnSync(program, args, {
      stdio: "ignore",
      timeout: 15000,
    });
    need(result.status === 0, "Check " + program + " " + args.join(" "));
  }
  need(existsSync("/dev/snd/seq"), "Enable the ALSA sequencer for Mixxx.");
}
if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else
  console.log("Offline prerequisites found. Start the studio with npm start.");
