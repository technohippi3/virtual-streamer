// Mixxx reports at 5 Hz. Interpolate between reports on the monitor's audio clock.
// If updates stall, hold the last confirmed position instead of spinning indefinitely.
export function monitorTimeline() {
  const readings = [];
  return {
    push(at, decks) {
      readings.push({ at, decks });
      if (readings.length > 48) readings.shift();
    },
    sample(now) {
      while (readings.length > 1 && readings[1].at <= now) readings.shift();
      const [here, next] = readings;
      if (!here || here.at > now) return;
      if (!next || next.at - here.at > 0.6) return here.decks;
      const k = (now - here.at) / (next.at - here.at);
      function deck(key) {
        const a = here.decks[key],
          b = next.decks[key];
        if (
          a.index !== b.index ||
          !a.playing ||
          !b.playing ||
          Math.abs(b.seconds - a.seconds) > 1
        )
          return a;
        const level =
          Number.isFinite(a.level) && Number.isFinite(b.level)
            ? a.level + k * (b.level - a.level)
            : undefined;
        return {
          ...a,
          level,
          seconds: a.seconds + k * (b.seconds - a.seconds),
        };
      }
      return {
        ...here.decks,
        ...(here.decks.position != null && next.decks.position != null
          ? {
              position:
                here.decks.position +
                (next.decks.position - here.decks.position) * k,
            }
          : {}),
        a: deck("a"),
        b: deck("b"),
        fader: here.decks.fader + (next.decks.fader - here.decks.fader) * k,
      };
    },
  };
}

export function browserDecks(t, tracks, length = 120) {
  const two = tracks.length === 2,
    cross = length / 2 - 4;
  function deck(i, offset, end) {
    if (!tracks[i]) return;
    const length = Math.min(end - offset, tracks[i].duration);
    return {
      loaded: true,
      playing: t >= offset && t < offset + length,
      length,
      seconds: Math.max(0, Math.min(length, t - offset)),
    };
  }
  return {
    a: deck(0, 0, two ? cross + 8 : length),
    b: deck(1, cross, length),
    fader: two ? Math.max(-1, Math.min(1, (t - cross - 4) / 4)) : -1,
  };
}

export function showTime(decks, score) {
  if (Number.isFinite(decks.position)) return decks.position;
  return decks.phase === "first"
    ? decks.a.seconds
    : score.cross + decks.b.seconds;
}
export function maySpeak(score, at, duration) {
  const end = at + duration + 0.4;
  return (
    end <= score.length - 1 &&
    !score.protected.some(([lo, hi]) => at < hi && end > lo)
  );
}
