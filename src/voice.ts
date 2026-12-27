import { boothLines, boothDelivery, type Delivery } from "./script.ts";
export { boothLines } from "./script.ts";
import { createHash } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

export const lines = [
  "Night shift! Who’s still wide awake with me?",
  "Oh, we’re just getting started. Let’s go!",
];
const isolation =
  "Left channel. Right channel. Checking audio isolation. This voice belongs to the background. The host should stay quiet.";
export const model = process.env.TTS_MODEL || "s3-pro-free";
export const voiceId =
  process.env.TTS_VOICE_ID?.trim() ||
  (existsSync("private/voice-id")
    ? readFileSync("private/voice-id", "utf8").trim()
    : "");
export const cacheDir = "private/voice";
export function clipPath(line: string, delivery?: Delivery) {
  const id = createHash("sha256")
    .update(
      JSON.stringify([
        "fish",
        model,
        voiceId,
        line,
        "wav48-v1",
        ...(delivery ? [delivery] : []),
      ]),
    )
    .digest("hex");
  return cacheDir + "/" + id + ".wav";
}

const outputArgs = [
  "-t",
  "18",
  "-ac",
  "1",
  "-ar",
  "48000",
  "-map_metadata",
  "-1",
  "-bitexact",
  "-f",
  "wav",
  "pipe:1",
];
const limits = {
  maxBuffer: 2_000_000,
  timeout: 12_000,
  env: { PATH: process.env.PATH },
};
function decodeWav(text: string) {
  return finishWav(
    execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "flite=voice=slt:text='" + text + "'",
        ...outputArgs,
      ],
      { ...limits, stdio: ["pipe", "pipe", "pipe"] },
    ),
  );
}

// The connected host must keep processing deck readings during speech decoding.
export async function decodeSpeech(input: Buffer, signal: AbortSignal) {
  const data = await new Promise<Buffer>((resolve, reject) => {
    const proc = execFile(
      "ffmpeg",
      ["-v", "error", "-f", "mp3", "-i", "pipe:0", ...outputArgs],
      { ...limits, encoding: "buffer", signal },
      (err, output) => (err ? reject(err) : resolve(output)),
    );
    proc.stdin?.on("error", reject);
    proc.stdin?.end(input);
  });
  return finishWav(data);
}
function finishWav(wav: Buffer) {
  const pos = wav.indexOf("data") + 4;
  if (pos < 12 || wav.length < 48000 || wav.length >= 18 * 96000)
    throw Error("Invalid clip length");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - pos - 4, pos);
  return wav;
}

export function rehearsalVoice(extended = false) {
  const cached = lines.map((line) => clipPath(line));
  const provider =
    process.env.TTS_PROVIDER ||
    (cached.every((p) => existsSync(p)) ? "fish" : "offline");
  if (provider !== "fish" && provider !== "offline")
    throw Error("Use TTS_PROVIDER=fish or offline");
  if (provider === "fish" && !cached.every((p) => existsSync(p)))
    throw Error("Fish clips missing. Run npm run prepare:fish first.");
  const clips =
    provider === "fish"
      ? cached.map((p) => readFileSync(p))
      : lines.map(decodeWav);
  const extra = extended
    ? boothLines.map((text, i) => {
        const path = clipPath(text, boothDelivery[i]);
        return provider === "fish" && existsSync(path)
          ? readFileSync(path)
          : decodeWav(text);
      })
    : [];
  return {
    provider,
    label: provider === "fish" ? "Fish Audio · " + model : "Offline · Flite",
    clips: [...clips, decodeWav(isolation), ...extra],
  };
}
