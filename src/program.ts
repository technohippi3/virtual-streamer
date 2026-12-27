import { deckDisplay, loadQueue } from "./music.ts";
import { analyze, plan } from "./score.ts";

// Measure phase on the prepared 90 BPM tracks. Return no grid for weak or ambiguous pulses.
// Uses 10 ms windows of stereo PCM from the already loaded track. No additional files.
export function beatOrigin(data: Buffer) {
  const header = data.indexOf("data");
  if (header < 0) return;
  const bins = new Float64Array(200),
    start = header + 8;
  const n = Math.min(16000, Math.floor((data.length - start) / 1920));
  if (n < 1200) return;
  const pcm = new Int16Array(data.buffer, data.byteOffset + start, 960 * n);
  let prior = 0,
    low = 0,
    ref = 0,
    mass = 0;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 960 * i; j < 960 * (i + 1); j += 2) {
      low += 0.018 * (pcm[j] + pcm[j + 1] - low);
      ref += 0.018 * (low - ref);
      sum += ref * ref;
    }
    const e = Math.sqrt(sum / 480),
      rise = Math.max(0, e - prior);
    prior = 0.65 * e + 0.35 * prior;
    bins[(3 * i) % 200] += rise;
    mass += rise;
  }
  if (mass < 1000) return;
  const score = Array.from(bins, (_, i) => {
    let s = 0;
    for (let k = -12; k <= 12; k++)
      s += bins[(i + 200 + k) % 200] * (1 - Math.abs(k) / 13);
    return s;
  });
  const max = Math.max(...score),
    phase = score.indexOf(max);
  const next = Math.max(
    ...score.filter((_, i) => Math.abs(((i - phase + 300) % 200) - 100) > 24),
  );
  if (max < mass * 0.13 || max < next * 1.16) return;
  return phase / 300;
}

export function prepareShow(
  n: 2 | 5 | 15,
  order?: Parameters<typeof loadQueue>[1],
  random = Math.random,
) {
  const tracks = loadQueue(n, order);
  const profiles = tracks.map((t) => analyze(t.data));
  const length = n * 60;
  const titles = tracks.map((t) => t.title);
  const displays = tracks.map((t, i) => {
    const end =
      n !== 15 ? undefined : i === 5 ? 900 - (5 * 224 * 60) / 90 : 160;
    const display = deckDisplay(t.data, t.displayTitle ?? t.title, end);
    return n === 15
      ? { ...display, bpm: 90, beatOffset: beatOrigin(t.data) }
      : display;
  });
  return {
    tracks,
    profiles,
    length,
    score: plan(profiles, length, random),
    titles,
    displays,
  };
}
