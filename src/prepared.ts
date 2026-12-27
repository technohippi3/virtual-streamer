import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { plan, type Change } from "./score.ts";
import { suitableForAir } from "./director.ts";

type Display = {
  title: string;
  wave: number[];
  duration: number;
  bpm: number;
  beatOffset: number;
  meter: number[];
};
type SetData = {
  length: number;
  fade: number;
  starts: number[];
  changes: Change[];
  displays: Display[];
};

export function preparedProgram(data: SetData) {
  const { length, fade, starts, changes, displays } = data;
  const range = (v: number, min: number, max: number) =>
    Number.isFinite(v) && v >= min && v <= max;
  const envelope = (v: number[], n: number) =>
    Array.isArray(v) && v.length === n && v.every((x) => range(x, 0, 100));
  if (
    !range(length, 10, 86400) ||
    !range(fade, 0.1, 180) ||
    !Array.isArray(starts) ||
    starts[0] !== 0 ||
    starts.length < 2 ||
    starts.length > 200 ||
    !Array.isArray(displays) ||
    displays.length !== starts.length ||
    !Array.isArray(changes) ||
    changes.length > starts.length * 3 ||
    changes.some(
      (c) =>
        !range(c.start, 0, length) ||
        !range(c.hit, c.start, length) ||
        !range(c.lift, 0, 10000),
    )
  )
    throw Error("Invalid set timeline");
  const profiles = displays.map((d, i) => {
    const start = starts[i];
    const end = i + 1 === starts.length ? length : starts[i + 1] + fade;
    if (
      !range(start, 0, length) ||
      !range(d.duration, 2 * fade, 901) ||
      !(Math.abs(start + d.duration - end) < 0.002) ||
      typeof d.title !== "string" ||
      !suitableForAir(d.title) ||
      d.title.length > 48 ||
      !range(d.bpm, 50, 220) ||
      d.beatOffset !== 0 ||
      !envelope(d.wave, 96) ||
      !envelope(d.meter, Math.round(d.duration * 5))
    )
      throw Error("Check prepared track " + (i + 1));
    return {
      changes: changes
        .filter((c) => c.hit >= start && c.hit < end)
        .map((c) => ({ ...c, start: c.start - start, hit: c.hit - start })),
      levels: Array.from(
        { length: Math.floor(d.duration * 4) },
        (_, j) => (d.meter[Math.floor(j * 1.25)] / 500) ** 2,
      ),
    };
  });
  return {
    tracks: [],
    profiles,
    length,
    score: plan(profiles, length, Math.random, { fade, starts }),
    displays,
    titles: displays.map((d) => d.title),
  };
}

export function loadPrepared(dir: string) {
  const audio = resolve(dir, "bed.mp3");
  const file = resolve(dir, "set.json");
  if (
    !statSync(audio).isFile() ||
    !statSync(audio).size ||
    statSync(file).size > 8_000_000
  )
    throw Error("Check the rendered music and timeline");
  return {
    audio,
    program: preparedProgram(JSON.parse(readFileSync(file, "utf8"))),
  };
}
