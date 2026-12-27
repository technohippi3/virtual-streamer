// Runs in Mixxx's controller engine. The set follows deck position, even after a stall.
var NightShift = { phase: "idle", ticks: 0 };
NightShift.reset = function () {
  NightShift.phase = "idle";
  NightShift.current = 0;
  NightShift.slots = [0, 1];
  for (var i = 1; i <= 2; i++) {
    var group = "[Channel" + i + "]";
    engine.setValue(group, "quantize", 0);
    engine.setValue(group, "play", 0);
    engine.setValue(group, "playposition", 0);
    engine.setValue(group, "volume", 1);
  }
  engine.setValue("[Master]", "crossfader", -1);
};
NightShift.command = function (channel, note, value) {
  if (!value) return;
  NightShift.reset();
  if (note === 60) {
    NightShift.phase = "first";
    engine.setValue("[Channel1]", "play", 1);
  }
};
NightShift.read = function (n) {
  var group = "[Channel" + n + "]",
    length = engine.getValue(group, "duration");
  return {
    loaded: engine.getValue(group, "track_loaded") > 0,
    seconds:
      Math.round(engine.getValue(group, "playposition") * length * 100) / 100,
    playing: engine.getValue(group, "play") > 0,
    level: Math.round(1000 * engine.getValue(group, "vu_meter")) / 1000,
    bpm: Math.round(engine.getValue(group, "bpm") * 10) / 10,
    length: Math.round(length * 10) / 10,
  };
};
// Long sets are cued from two prepared files. Positions sent to the host
// are relative to the current song, and the handoff uses the incoming deck.
NightShift.rotate = function (a, b) {
  var ns = NightShift,
    pair = [a, b],
    current = ns.current,
    side = current % 2;
  var live = pair[side],
    next = pair[1 - side],
    prev = ns.phase;
  var nextAt = next.seconds - 164 * Math.floor(ns.slots[1 - side] / 2);
  var step = (224 * 60) / 90,
    fade = (16 * 60) / 90;
  for (var d = 0; d < 2; d++) {
    var part = pair[d];
    part.index = ns.slots[d];
    part.bpm = 90;
    part.length = part.index === 5 ? 900 - step * 5 : 160;
    part.seconds = Math.max(0, part.seconds - 164 * Math.floor(part.index / 2));
  }
  var t = current * step + live.seconds;
  var outGroup = side === 0 ? "[Channel1]" : "[Channel2]";
  var inGroup = side === 0 ? "[Channel2]" : "[Channel1]";
  if (prev === "mix") {
    t = (current + 1) * step + next.seconds;
    var f = Math.min(1, next.seconds / fade);
    engine.setValue(
      "[Master]",
      "crossfader",
      (side === 0 ? 1 : -1) * (2 * f - 1),
    );
    if (next.seconds >= fade) {
      engine.setValue(outGroup, "play", 0);
      ns.current++;
      ns.phase = side === 0 ? "second" : "first";
      if (current + 2 < 6) {
        ns.slots[side] = current + 2;
        engine.setValue(
          outGroup,
          "playposition",
          Math.floor((current + 2) / 2) / 3,
        );
      }
    }
  } else if (prev === "first" || prev === "second") {
    if (current === 5 && t >= 900) {
      engine.setValue(outGroup, "play", 0);
      ns.phase = "done";
    } else if (current < 5 && live.seconds >= step) {
      if (
        next.index !== current + 1 ||
        next.playing ||
        Math.abs(nextAt) > 0.15
      ) {
        ns.reset();
        print('NS_DECK {"phase":"failed"}');
        return 0;
      }
      engine.setValue(inGroup, "play", 1);
      ns.phase = "mix";
    }
  }
  return Math.round(t * 100) / 100;
};
NightShift.poll = function () {
  var a = NightShift.read(1),
    b = NightShift.read(2),
    prev = NightShift.phase,
    end = a.length >= 153.95 && b.length >= 153.95 ? 154 : 64;
  var position;
  if (a.length === 492 && b.length === 492) {
    position = NightShift.rotate(a, b);
  } else {
    if (prev === "first" && a.seconds >= end - 8) {
      engine.setValue("[Channel2]", "play", 1);
      NightShift.phase = "mix";
    }
    if (prev === "mix") {
      engine.setValue("[Master]", "crossfader", Math.min(1, b.seconds / 4 - 1));
      if (b.seconds >= 8) {
        engine.setValue("[Channel1]", "play", 0);
        NightShift.phase = "second";
      }
    }
    if (
      prev === "second" &&
      (b.seconds >= end || (!b.playing && b.seconds >= end - 0.1))
    ) {
      engine.setValue("[Channel2]", "play", 0);
      NightShift.phase = "done";
    }
  }
  if (++NightShift.ticks % 5 === 0 || prev !== NightShift.phase) {
    print(
      "NS_DECK " +
        JSON.stringify({
          position: position,
          a: a,
          b: b,
          phase: NightShift.phase,
          fader:
            Math.round(100 * engine.getValue("[Master]", "crossfader")) / 100,
        }),
    );
  }
};
NightShift.init = function () {
  NightShift.reset();
  NightShift.timer = engine.beginTimer(40, NightShift.poll);
};
NightShift.shutdown = function () {
  engine.stopTimer(NightShift.timer);
};
