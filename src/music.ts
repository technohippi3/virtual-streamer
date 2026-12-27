import { existsSync, readFileSync, statSync, lstatSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { acceptable } from "./director.ts";

// Only an operator-authored title leaves this computer. Do not send file names or tags.
export function loadQueue(
  minutes: 2 | 5 | 15 = 2,
  order?: { file: string; title: string; displayTitle: string }[],
) {
  const dir = "private/music/";
  const path =
    dir +
    (minutes === 15
      ? "queue-club.json"
      : minutes === 5
        ? "queue-five.json"
        : "queue.json");
  const list: unknown =
    order ??
    (existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : existsSync(dir + "night-shift.wav")
        ? [{ file: "night-shift.wav", title: "Night Shift" }]
        : []);
  if (
    !Array.isArray(list) ||
    (minutes === 15 ? list.length !== 6 : list.length > 2) ||
    (minutes === 5 && list.length !== 2)
  )
    throw Error(
      "Choose six prepared tracks for 15 minutes, or up to two for a shorter show",
    );
  const length =
    minutes === 15 ? 160 : list.length === 2 ? minutes * 30 + 4 : 120;
  return list.map(({ file, title, displayTitle }) => {
    if (
      typeof file !== "string" ||
      !/^[^/\\]+\.(mp3|wav|flac)$/i.test(file) ||
      typeof title !== "string" ||
      !acceptable(title) ||
      title.length > 48 ||
      (displayTitle !== undefined &&
        (typeof displayTitle !== "string" ||
          !displayTitle.trim() ||
          displayTitle.length > 64 ||
          !acceptable(displayTitle))) ||
      !lstatSync(dir + file).isFile() ||
      statSync(dir + file).size > 120_000_000
    )
      throw Error("Check local track and title in private/music/queue.json");
    // The preparation command already wrote standard stereo PCM. Read those
    // files directly so switching the set never starts six decoder processes.
    const data =
      minutes === 15 && /^prepared-\d+\.wav$/.test(file)
        ? readFileSync(dir + file)
        : execFileSync(
            "ffmpeg",
            [
              "-v",
              "error",
              "-nostdin",
              "-protocol_whitelist",
              "file",
              "-f",
              file.slice(file.lastIndexOf(".") + 1).toLowerCase(),
              "-i",
              dir + file,
              "-map_metadata",
              "-1",
              "-t",
              String(list.length >= 2 ? length + 2 : length),
              "-ac",
              "2",
              "-ar",
              "48000",
              "-f",
              "wav",
              "pipe:1",
            ],
            {
              maxBuffer: (length + 3) * 192000,
              timeout: 20000,
              env: { PATH: process.env.PATH },
            },
          );
    if (
      data.length - data.indexOf("data") - 8 <
      (minutes === 15 ? length : length - 0.05) * 192000
    )
      throw Error("Each track needs at least " + length + " seconds");
    if (
      data.toString("ascii", 0, 4) !== "RIFF" ||
      data.indexOf("data") < 36 ||
      data.readUInt16LE(20) !== 1 ||
      data.readUInt16LE(22) !== 2 ||
      data.readUInt32LE(24) !== 48000 ||
      data.readUInt16LE(34) !== 16
    )
      throw Error("Expected a prepared PCM stereo track");
    data.writeUInt32LE(data.length - 8, 4);
    const pos = data.indexOf("data") + 4;
    data.writeUInt32LE(data.length - pos - 4, pos);
    return {
      title: title as string,
      data,
      ...(displayTitle ? { displayTitle: displayTitle as string } : {}),
    };
  });
}

// Compact stereo amplitude envelope for each deck display. No filename or tags.
export function deckDisplay(data: Buffer, title: string, limit?: number) {
  const start = data.indexOf("data") + 8;
  const frames = Math.min(
    Math.floor((data.length - start) / 4),
    limit ? Math.round(limit * 48000) : Infinity,
  );
  const samples = new Int16Array(
    data.buffer,
    data.byteOffset + start,
    frames * 2,
  );
  const bins = 96;
  const envelope = Array.from({ length: bins }, (_, i) => {
    const lo = Math.floor((i * frames) / bins),
      hi = Math.floor(((i + 1) * frames) / bins);
    let energy = 0;
    for (let j = lo * 2; j < hi * 2; j++) energy += samples[j] * samples[j];
    return Math.sqrt(energy / Math.max(1, 2 * (hi - lo)));
  });
  const peak = Math.max(1, ...envelope);
  const wave = envelope.map((v) => Math.round(100 * Math.pow(v / peak, 0.8)));
  return { title, wave, duration: frames / 48000 };
}
