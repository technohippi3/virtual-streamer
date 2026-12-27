// The host voice alone supplies mouth opening. A future viseme driver can replace this sampler.
export function voiceLevel(sources, time) {
  for (const s of sources) {
    if (!s.speech || s.skipped) continue;
    const buffer = s.source.buffer;
    const offset = Math.round((time - s.at) * buffer.sampleRate);
    if (offset < 0 || offset >= buffer.length) continue;
    const a = buffer.getChannelData(0);
    let sum = 0;
    for (let i = offset; i < Math.min(offset + 1200, a.length); i++)
      sum += a[i] * a[i];
    return Math.min(1, Math.sqrt(sum / 1200) * 9);
  }
  return 0;
}

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const ease = (x) => ((x = clamp(x)), x * x * (3 - 2 * x));
const lerp = (a, b, x) => a + (b - a) * x;
const rise = (x, a, b) => ease((x - a) / (b - a));
const tau = 2 * Math.PI,
  lidSwap = 0.27;
export const duration = {
  smile: 2.4,
  nod: 1.24,
  surprise: 1.65,
  playful: 2.1,
  laugh: 1.75,
  request: 2.25,
  thanks: 2.3,
  read: 1.6,
  thinking: 1.9,
};
const keys = [
  "yaw",
  "roll",
  "pitch",
  "sway",
  "browL",
  "browR",
  "gazeX",
  "gazeY",
  "smile",
  "form",
  "corner",
  "cheek",
];
const speed = {
  yaw: 63,
  pitch: 89,
  roll: 64,
  sway: 42,
  gazeX: 5.3,
  gazeY: 5.4,
  smile: 5,
  form: 6,
  browL: 5,
  browR: 5,
  corner: 5,
  cheek: 4,
};

// Map the score's coarse times onto each track's beat grid. Offsets are in seconds.
export function planDrops(score, tracks, offsets = []) {
  const starts = score?.starts ?? [0, score?.cross ?? Infinity];
  const result = [];
  for (const change of score?.changes ?? []) {
    if (change.lift < 20 || change.hit - change.start < 0.65) continue;
    const index = Math.max(
      0,
      starts.findLastIndex((t) => t <= change.hit),
    );
    const bpm = tracks[index]?.bpm;
    if (!(bpm >= 50 && bpm <= 220)) continue;
    const beat = 60 / bpm,
      offset = offsets[index] ?? tracks[index]?.beatOffset,
      origin = starts[index] + (offset ?? 0);
    const hit = Number.isFinite(offset)
      ? origin + Math.round((change.hit - origin) / beat) * beat
      : change.hit;
    if (result.length && hit - result.at(-1).hit < Math.max(12, beat * 20))
      continue;
    result.push({
      hit,
      beat,
      from: Math.max(change.start, hit - beat * 6),
      until: hit + beat * 8,
    });
  }
  return result;
}
export function performer({ offsets = [], drops = [], seed = 27 } = {}) {
  let state,
    torso = 0,
    lean = 0,
    lip = 0,
    lag = 0,
    tail = 0,
    reaction,
    intent,
    since = 0,
    reviewAt = 0,
    listening = 0,
    pending = false;
  let dropping = false,
    lastRequest = -Infinity;
  let then,
    energy = 0.3,
    speech = 0,
    closing = 0,
    nextBlink = 0,
    lastCue = -100,
    random = seed;
  const rand = () =>
    (random = (Math.imul(1664525, random) + 1013904223) >>> 0) / 4294967296;
  function reset() {
    lip = 0;
    pending = false;
    intent = reaction = undefined;
    reviewAt = listening = 0;
    speech = 0;
    lastCue = -100;
  }
  function react(kind, ms, manual = true) {
    const now = ms / 1000;
    if (kind === "reset") {
      reset();
      return;
    }
    if (!Object.hasOwn(duration, kind)) return;
    if (
      !manual &&
      (dropping ||
        pending ||
        now - lastCue < 1.5 ||
        now - since < (duration[reaction] ?? 0))
    )
      return;
    if (!manual && kind === "request") {
      if (now - lastRequest < 20) return;
      lastRequest = now;
    }
    if (manual) {
      pending = false;
      reviewAt = 0;
      intent = undefined;
    }
    // A sustained eyelid gesture replaces a normal blink for this phrase.
    if (kind === "laugh" || kind === "thanks")
      nextBlink = Math.max(nextBlink, now + 2.86);
    reaction = kind;
    since = lastCue = now;
  }
  // The app owns the event lifecycle. Untrusted messages never become animation commands.
  function event(s, ms) {
    if (["start", "init", "ended", "stop"].includes(s.cmd)) {
      lastRequest = -Infinity;
      dropping = false;
      drops = [];
      offsets = [];
      reset();
      return;
    }
    if (["skip", "cancel", "mute"].includes(s.cmd)) {
      reset();
      return;
    }
    if (s.cmd === "thinking") {
      if (s.automatic) return;
      pending = true;
      listening = ms / 1000;
      reaction = undefined;
      reviewAt = 0;
      intent = s.intent;
    } else if (s.cmd === "review" && pending) {
      reviewAt = (ms + Math.max(0, Number(s.delay) || 0)) / 1000;
    } else if (s.cmd === "passed" || s.cmd === "finished") {
      pending = false;
      reviewAt = 0;
      intent = undefined;
    } else if (s.cmd === "speak") {
      const how = s.intent ?? intent ?? "smile";
      pending = false;
      reviewAt = 0;
      intent = undefined;
      react(Object.hasOwn(duration, how) ? how : "smile", ms);
    }
  }
  function sample(ms, t, mouth, decks, position = decks?.position ?? t) {
    const now = ms / 1000,
      dt = clamp(now - (then ?? now - 1 / 30), 0.0001, 0.045);
    const scrub = then === undefined || now <= then || now - then > 0.25;
    if (then === undefined || now < then) {
      nextBlink = now + 2.2 + rand() * 1.7;
      closing = 0;
    }
    then = now;
    if (now >= nextBlink) {
      closing = now;
      nextBlink = now + 2.55 + rand() * 3.1;
    }
    if (pending && (now - listening > 35 || (reviewAt && now > reviewAt + 2)))
      event({ cmd: "passed" }, ms);
    const glance = pending ? now - listening : 0;
    const before = pending && reviewAt ? reviewAt - now : Infinity;
    const drop = drops.find((d) => position >= d.from && position < d.until);
    dropping = !!drop;
    if (dropping && reaction === "request" && since === lastRequest)
      reaction = undefined;
    const age = now - since,
      len = duration[reaction] ?? 0;
    if (age >= len) reaction = undefined;
    const env = reaction ? rise(age, 0, 0.2) * rise(len - age, 0, 0.37) : 0;
    const flag = (k) => (reaction === k ? env : 0);
    const alpha = (sec) => 1 - Math.exp(-dt / sec);
    speech +=
      ((mouth > 0.018 ? 1 : 0) - speech) * alpha(mouth > 0.018 ? 0.065 : 0.37);
    const live = [decks?.a, decks?.b].filter((d) => d?.playing);
    const fader = clamp(decks?.fader ?? -1, -1, 1),
      isMix = decks?.phase === "mix";
    const xf = isMix ? Math.cos((fader * Math.PI) / 2) : 0;
    const w = isMix ? rise(fader, -0.53, 0.53) : Number(fader > 0);
    const a = decks?.a?.playing ? decks.a : live[0],
      b = decks?.b?.playing ? decks.b : live[0];
    const level = lerp(a?.level ?? 0.32, b?.level ?? 0.32, w);
    const intensity =
      decks && !live.length
        ? 0
        : live.some((d) => Number.isFinite(d.level))
          ? rise(level, 0.1, 0.85)
          : 0.84;
    if (scrub) energy = intensity;
    energy += (intensity - energy) * alpha(intensity > energy ? 0.23 : 0.46);
    function beatAt(d, n) {
      if (!d || !(d.bpm > 0)) return t * 1.6;
      const offset = d.beatOffset ?? offsets[d.index ?? n];
      return (
        ((d.seconds - (Number.isFinite(offset) ? offset : 0)) * d.bpm) / 60
      );
    }
    const ba = beatAt(a, 0),
      bb = beatAt(b, 1);
    const rhythm = (beats, lead = 0) =>
      lerp(
        Math.cos((tau * (ba + lead)) / beats),
        Math.cos((tau * (bb + lead)) / beats),
        w,
      );
    // Without a measured grid, use the score time and soften the unsynchronized nod.
    const graded = (d, n) =>
      Number.isFinite(d?.beatOffset ?? offsets[d?.index ?? n])
        ? 1
        : d?.level == null
          ? 1
          : 0.5;
    const pulse = rhythm(1, 0.053) * lerp(graded(a, 0), graded(b, 1), w),
      measure = rhythm(4, 0.5),
      phrase = rhythm(16);
    const phase = drop ? (position - drop.hit) / drop.beat : -100;
    const upcoming = drop
      ? rise(position, drop.from, drop.hit - 0.5 * drop.beat) *
        (1 - rise(phase, -0.4, 0.04))
      : 0;
    const dip = drop
      ? rise(phase, -1.15, -0.38) * (1 - rise(phase, -0.38, 0.03))
      : 0;
    const hit = drop
      ? rise(phase, -0.37, 0) * (1 - rise(phase, 0.08, 0.83))
      : 0;
    const lift = drop ? rise(phase, 0, 0.52) * (1 - rise(phase, 6.7, 8)) : 0;
    const idle = 1 - Math.max(speech, env, pending ? 1 : 0, upcoming, lift);
    const read = pending
      ? rise(glance, 0, 0.32) * rise(before, 0, 0.67)
      : flag("read");
    const think =
      flag("thinking") + (pending ? rise(glance, 0.84, 1.6) * read : 0);
    const look = pending
      ? rise(glance, 1.1, 1.6) *
        rise(before, 0.08, 0.7) *
        0.35 *
        (1 + Math.cos(glance * 3))
      : 0;
    const ready = pending
      ? rise(before, 0, 0.33) * rise(0.78 - before, 0, 0.43)
      : 0;
    const playful = flag("playful"),
      laugh = flag("laugh"),
      thanks = flag("thanks");
    const request = flag("request"),
      surprise = flag("surprise");
    const smile = clamp(
      flag("smile") * 0.78 +
        playful * 0.73 +
        laugh +
        thanks * 0.83 +
        lift * 0.66 +
        ready * 0.45,
    );
    const nod = flag("nod") * Math.sin(age * tau * 1.51);
    const down = clamp(
      xf * (1 - Math.max(env, read, speech)) * (1 - lift * 0.68) + request,
    );
    const attention = 1 - Math.max(read, down, env * 0.7, speech * 0.86);
    const groove =
      (1 - upcoming * 0.94) *
      (1 - lift * 0.32) *
      (1 - read * 0.8) *
      (1 - 0.63 * speech) *
      (1 - down * 0.53);
    const forced = Math.max(
      laugh * rise(age, 0.23, 0.43) * rise(1.32 - age, 0, 0.29),
      thanks * rise(age, 0.28, 0.5) * rise(1.1 - age, 0, 0.36),
    );
    const elapsed = now - closing;
    const blink =
      closing > 0
        ? rise(elapsed, -0.012, 0.037) * (1 - rise(elapsed, 0.084, 0.168))
        : 0;
    const lid = 1 - Math.max(blink, forced);
    const playfulCorner = clamp(playful + lift * 0.85);
    const focus = think * (1 - playfulCorner);
    const interesting =
      read > 0.1
        ? "read"
        : down > 0.44
          ? "decks"
          : drop
            ? phase < 0
              ? "build"
              : "drop"
            : "idle";
    const target = {
      yaw:
        (4.7 * Math.sin(0.72 * t) + 3.4 * phrase) * attention +
        read * (14.7 - 3.6 * think) -
        9 * request +
        down * 7 * fader +
        6 * playful -
        4 * laugh -
        5.5 * lift +
        3 * think -
        5 * flag("thinking"),
      pitch:
        1.9 * Math.sin(t * 1.28) * idle -
        (0.72 + energy * 5.7) * (0.94 + 0.15 * phrase) * pulse * groove -
        14 * down -
        5.8 * upcoming -
        13 * dip +
        15 * hit +
        lift * (4 - 5.2 * pulse) +
        read * (3.8 - 2 * think) -
        3 * look +
        4 * ready -
        11 * nod +
        7 * surprise +
        3 * playful +
        laugh * (6 + 5.5 * Math.sin(age * tau * 2.45)) -
        16 * thanks * rise(age, 0.06, 0.62) * rise(1.5 - age, 0, 0.85),
      roll:
        (2.1 + 3.9 * energy) * measure * groove -
        8.2 * read +
        3 * look +
        8.9 * playful -
        6.8 * laugh -
        3.6 * down +
        lift * (5.5 + 4.3 * measure) -
        4 * thanks +
        1.9 * Math.sin(t * 0.81) -
        6.4 * flag("thinking") -
        2.7 * focus,
      sway:
        (1.35 + energy * 4.9 + lift * 2.25) *
          measure *
          (1 - upcoming * 0.86) *
          (1 - read * 0.68) +
        2 * read +
        2.4 * down,
      gazeX:
        0.36 * Math.sin(t * 0.73) * idle +
        read * (0.78 - 0.34 * think + 0.13 * Math.sin(4 * glance)) -
        0.6 * request +
        xf * down * fader * 0.67 +
        0.22 * playful -
        0.11 * lift -
        0.78 * flag("thinking"),
      gazeY:
        -0.11 * idle -
        0.73 * down -
        0.45 * upcoming +
        0.13 * hit +
        read * (0.42 - 0.44 * think) +
        0.15 * look +
        0.12 * speech +
        0.64 * flag("thinking") +
        0.18 * think,
      smile,
      form: clamp(
        0.32 +
          smile * 0.68 -
          0.63 * surprise -
          0.74 * think -
          0.27 * upcoming -
          0.21 * down -
          0.5 * playfulCorner,
        -1,
        1,
      ),
      browL:
        0.18 * read +
        0.66 * playful +
        0.27 * laugh +
        0.5 * think +
        0.35 * hit +
        0.7 * surprise +
        0.15 * thanks,
      browR:
        0.36 * read -
        0.22 * playful +
        0.22 * laugh -
        0.28 * think +
        0.36 * hit +
        0.7 * surprise +
        0.12 * thanks +
        0.4 * lift,
      corner: playfulCorner,
      cheek: smile * 0.76,
    };
    if (!state || scrub) {
      state = { ...target };
      lag = tail = state.roll;
      torso = state.yaw / 3;
      lean = 0;
      lip = mouth;
    }
    for (const k of keys) {
      const lag =
        k === "pitch"
          ? 0.033
          : k.startsWith("gaze")
            ? 0.082
            : k === "sway"
              ? 0.128
              : 0.093;
      const limit = speed[k] * dt;
      state[k] += clamp((target[k] - state[k]) * alpha(lag), -limit, limit);
    }
    // The chest follows the head late. The chin and the torso counter-rotate on the pickup.
    torso +=
      (state.yaw * 0.35 + 2.7 * measure * groove + 1.9 * lift - torso) *
      alpha(0.123);
    const dipBody =
      3.7 * dip -
      3.9 * hit -
      1.3 * lift +
      1.7 * read +
      1.65 * down -
      0.83 * playful +
      2.4 * thanks;
    lean +=
      (dipBody +
        0.51 * energy * pulse * groove -
        (0.83 + 1.12 * Math.sin(age * tau * 2.45 - 0.58)) * laugh -
        lean) *
      alpha(0.067);
    lag += (state.roll - lag) * alpha(0.13);
    tail += (lag - tail) * alpha(0.205);
    lip += (mouth - lip) * alpha(mouth > lip ? 0.038 : 0.079);
    if (lip < 0.019 && mouth === 0) lip = 0;
    const wide = surprise * (1 - 0.6 * speech);
    return {
      ...state,
      reaction: reaction ?? interesting,
      eye: lid * (1 - 0.083 * state.smile + 0.2 * wide),
      lid,
      wide,
      torso: clamp(torso, -9, 9),
      lean: clamp(lean, -4, 4),
      trail: lag - state.roll,
      tail: tail - state.roll,
      mouthX: 0.78 * focus - 0.31 * playful,
      pucker: -0.66 * focus - 0.69 * wide + 0.16 * laugh,
      brow: (state.browL + state.browR) / 2,
      mouth,
      lip,
      breath: clamp(
        0.45 + 0.32 * Math.sin(1.57 * t) + 0.23 * ready + 0.09 * lift,
      ),
    };
  }
  return {
    react,
    sample,
    event,
    setDrops(next, grid = offsets) {
      drops = next;
      offsets = grid;
    },
  };
}
export function bindLive2D(model, pose, refine) {
  const internal = model.internalModel,
    core = internal.coreModel;
  const detailed = refine?.(core, pose) === true;
  if (detailed) internal.breath = undefined;

  const set = (key, v) => core.setParameterValueById("Param" + key, v);
  function body(p) {
    set("AngleX", p.yaw);
    set("AngleY", p.pitch);
    set("AngleZ", p.roll);
    if (detailed) {
      set("BodyAngleX", p.torso ?? 0);
      set("BodyLean", p.lean ?? 0);
    }
    set("BodyAngleZ", p.sway);
    set("Breath", p.breath);
  }
  // Inputs must be available before the physics solver runs, as well as at final draw.
  if (detailed) internal.on("afterMotionUpdate", () => body(pose()));
  internal.on("beforeModelUpdate", () => {
    const p = pose(),
      lip = p.lip ?? p.mouth,
      think = p.mouthX ?? 0;
    body(p);
    for (const side of ["L", "R"]) {
      const openness = detailed ? (p.eye < lidSwap ? 0 : 1) : p.eye;
      set("Eye" + side + "Open", openness);
      set("Eye" + side + "Smile", detailed ? p.smile * 0.4 : p.smile);
      set("Brow" + side + "Y", p["brow" + side] ?? p.brow);
    }
    set("Cheek", p.cheek ?? p.smile);
    if (detailed) {
      set("MouthCornerL", p.corner ?? 0);
      set("MouthCornerR", -(p.corner ?? 0) * 0.94);
      set("MouthX", think);
      set("MouthPuckerWiden", p.pucker ?? 0);
    }
    // The generator swaps meshes very close to zero. Do not flash a sliver of teeth.
    set(
      "MouthOpenY",
      detailed ? (lip < 0.069 ? 0 : Math.min(1, 0.225 + 0.775 * lip)) : lip,
    );
    set("MouthForm", p.form);
    set("EyeBallX", p.gazeX);
    set("EyeBallY", p.gazeY);
  });
  return detailed;
}
