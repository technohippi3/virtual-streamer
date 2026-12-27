import { possibleClips, type Kind } from "./script.ts";
// The analyzer consumes only our normalized stereo WAV. Times are seconds on the deck.
export type Change = { start: number; hit: number; lift: number };
export type Profile = { changes: Change[]; levels: number[] };

export function analyze(data: Buffer): Profile {
  const offset = data.indexOf("data") + 8;
  const pcm = new Int16Array(
    data.buffer,
    data.byteOffset + offset,
    (data.length - offset) / 2,
  );
  const bass = [0, 0],
    levels: number[] = [],
    lows: number[] = [];
  const alpha = 1 - Math.exp((-2 * Math.PI * 140) / 48000);
  // Quarter-second windows, measuring each channel separately to avoid phase cancellation.
  for (let i = 0; i + 24000 <= pcm.length; i += 24000) {
    let power = 0,
      low = 0;
    for (let j = i; j < i + 24000; j++) {
      const x = pcm[j] / 32768,
        c = j % 2;
      bass[c] += alpha * (x - bass[c]);
      power += x * x;
      low += bass[c] ** 2;
    }
    levels.push(power / 24000);
    lows.push(low / 24000);
  }
  const candidates = [];
  for (let i = 12; i + 10 <= levels.length; i++) {
    const before = db(levels, i - 12, i),
      after = db(levels, i, i + 10);
    const low = db(lows, i, i + 10);
    const rise = after - before,
      lift = low - db(lows, i - 12, i);
    // Require a sustained return. An isolated kick or a fade into silence is insufficient.
    if (
      rise < 4 ||
      lift < 5 ||
      after < -28 ||
      db(lows, i, i + 3) < low - 3 ||
      db(levels, i + 5, i + 10) < before + 3
    )
      continue;
    let start = i - 1;
    while (start >= 3 && db(lows, start - 3, start + 1) < low - 4) start--;
    candidates.push({
      start: (start + 1) / 4,
      hit: i / 4,
      lift: Math.round(lift),
      score:
        Math.min(rise, 18) +
        Math.min(lift, 18) +
        0.25 * (db(lows, i, i + 1) - db(lows, i - 1, i)),
    });
  }
  const changes: Change[] = [];
  for (const { start, hit, lift } of candidates.sort(
    (a, b) => b.score - a.score,
  )) {
    if (
      changes.some(
        (c) => Math.abs(c.hit - hit) < 5 || (c.start < hit && start < c.hit),
      )
    )
      continue;
    changes.push({ start, hit, lift });
  }
  return { changes: changes.sort((a, b) => a.hit - b.hit), levels };
}
function db(values: number[], start: number, end: number) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += values[i];
  return 10 * Math.log10(1e-9 + sum / (end - start));
}

export type { Kind } from "./script.ts";
export type Window = {
  kind: Kind;
  at: number;
  from: number;
  until: number;
  action: string;
};
export type Score = {
  length: number;
  cross: number | null;
  starts: number[];
  fade: number;
  changes: Change[];
  windows: Window[];
  protected: [number, number][];
};

export function plan(
  profiles: Profile[],
  length = 120,
  random = Math.random,
  timeline?: { starts: number[]; fade: number },
): Score {
  const club = !!timeline || profiles.length === 6;
  const fade = timeline?.fade ?? (club ? (16 * 60) / 90 : 8);
  const starts =
    timeline?.starts ??
    profiles.map((_, i) => i * (club ? (224 * 60) / 90 : length / 2 - 4));
  const cross = starts[1] ?? null;
  const changes = profiles.flatMap(({ changes }, i) => {
    const offset = starts[i];
    return changes
      .filter(
        (c) =>
          (!i || c.hit >= fade) && c.hit + offset < (starts[i + 1] ?? length),
      )
      .map((c) => ({ ...c, start: c.start + offset, hit: c.hit + offset }));
  });
  const protectedTimes: [number, number][] = changes.map((c) => [
    c.hit - 2,
    c.hit + 3,
  ]);
  for (const at of starts.slice(1))
    protectedTimes.push([at - 1.5, at + fade + 1.5]);
  protectedTimes.sort((a, b) => a[0] - b[0]);
  const windows: Window[] = [];
  function add(
    kind: Kind,
    from: number,
    until: number,
    action: string,
    earliest = 0,
  ) {
    for (const [lo, hi] of protectedTimes) {
      if (lo >= until || hi <= from) continue;
      if (lo - from >= 4) until = lo;
      else from = hi;
    }
    if (until - from < 3.5) return;
    windows.push({
      kind,
      at: Math.max(earliest, from - 8),
      from,
      until,
      action,
    });
  }
  add("open", 5, 22, "opening, draw someone into the first record");
  for (const at of starts.slice(1)) {
    add(
      "handoff",
      at + fade + 2,
      at + fade + 20,
      club
        ? "crossfade complete, let the new tune play unless you have a callback"
        : "crossfade complete, second track playing",
      at + fade,
    );
  }
  for (const c of changes) {
    if (c.hit - c.start < 6 || c.start < 22 || c.start > length - 25) continue;
    if (windows.some((w) => Math.abs(w.from - c.start) < 17)) continue;
    add(
      "break",
      c.start,
      c.hit - 2,
      "a gap before the hit, land one sharp call under six words or pass",
    );
  }
  // Pick actual low-energy phrases in long uninterrupted sections. Randomness only
  // breaks ties between similar phrases. Do not create chatter on a flat track.
  for (const [index, p] of profiles.entries()) {
    const offset = starts[index];
    const end = starts[index + 1] ?? length;
    const options = [];
    for (
      let t = offset + 12;
      t + 8 < Math.min(end, offset + p.levels.length / 4);
      t++
    ) {
      const i = Math.round((t - offset) * 4);
      const reduction = db(p.levels, i - 48, i) - db(p.levels, i, i + 24);
      if (
        reduction < 1.2 ||
        db(p.levels, i, i + 24) < -42 ||
        t > length - 39 ||
        protectedTimes.some(([a, b]) => a < t + 7 && b > t)
      )
        continue;
      options.push({ t, score: Math.min(reduction, 6) + random() * 2 });
    }
    for (const { t } of options.sort((a, b) => b.score - a.score)) {
      if (windows.some((w) => Math.abs(w.from - t) < 38)) continue;
      add(
        "quiet",
        t,
        t + 7,
        "a quieter phrase, ask a short question about dancing or pay off a viewer joke, otherwise pass",
      );
    }
  }
  const last = changes.findLast(
    (c) => c.hit > length - 27 && c.hit - c.start >= 6,
  );
  add(
    "close",
    last?.start ?? length - 15,
    last ? last.hit - 2 : length - 2,
    "closing the booth, short sign off, leave the last beat clear",
  );
  return {
    length,
    cross,
    starts,
    fade,
    changes,
    windows: windows.sort((a, b) => a.from - b.from),
    protected: protectedTimes,
  };
}

// Applies to chat and spontaneous lines alike. Include a small fade recovery margin.
export function fits(
  score: Score,
  start: number,
  duration: number,
  window?: Window,
) {
  const end = start + duration + 0.5;
  return (
    start >= 0 &&
    end <= score.length - 1 &&
    (!window || (start >= window.from - 0.15 && end <= window.until)) &&
    !score.protected.some(([lo, hi]) => start < hi && end > lo)
  );
}

export function rehearsalCues(score: Score, seconds: number[]) {
  const cues: { clip: number; at: number; until: number }[] = [];
  let lastEnd = -100;
  const closing = score.windows.find((w) => w.kind === "close");
  for (const w of score.windows) {
    const choices = possibleClips(
      w.kind,
      score.starts.length === 6 && w.from >= score.starts[5],
    );
    const clip = choices.find(
      (i) =>
        seconds[i] &&
        !cues.some((c) => c.clip === i) &&
        fits(score, w.from, seconds[i], w),
    );
    if (!clip) continue;
    const at =
      w.kind === "break"
        ? Math.max(w.from, w.until - seconds[clip] - 0.9)
        : w.from;
    if (at - lastEnd < 20) continue;
    if (closing && w !== closing && at + seconds[clip] + 20 > closing.from)
      continue;
    cues.push({ clip, at, until: w.until });
    lastEnd = at + seconds[clip];
  }
  return cues;
}
