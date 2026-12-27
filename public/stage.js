import { refine, framing } from "./avatar.js";
import { replay } from "./replay.js";
import {
  monitorTimeline,
  browserDecks,
  preparedDecks,
  showTime,
  maySpeak,
} from "./deck-state.js";
import { streamDecks } from "./decks.js";
import { paint } from "./booth.js";
import { performer, voiceLevel, bindLive2D, planDrops } from "./performer.js";
const actor = performer();
let pose = actor.sample(0, 0, 0);
const page = new URLSearchParams(location.search),
  preview = page.has("preview"),
  review = page.has("replay");
const stage = document.querySelector("#stage"),
  ctx = stage.getContext("2d");
const errorBox = document.querySelector("#problem");
const audio = new AudioContext({ sampleRate: 48000 });
const master = audio.createGain(),
  monitor = audio.createGain(),
  voice = audio.createGain();
voice.connect(master);
master.connect(monitor);
monitor.connect(audio.destination);
monitor.gain.value = preview ? 0 : 1;
window.monitorPreview = async (enabled) => {
  monitor.gain.value = enabled ? 1 : 0;
  await audio.resume();
};
const issue = (e) => {
  errorBox.textContent = String(e?.message ?? e);
  console.error(e);
};
const command = (cmd) =>
  fetch("/" + cmd, { method: "POST", headers: { "X-Rehearsal": "local" } });
let silenced = false,
  latest = 0;
let take,
  model,
  app,
  clips,
  level = 0,
  clock = 0;
const events = review ? new EventTarget() : new EventSource("/events");
function stop() {
  if (take?.player) {
    const p = take.player;
    p.onended = p.onerror = null;
    p.pause();
    p.removeAttribute("src");
    p.load();
    take.mediaNode.disconnect();
  }
  take?.live?.abort();
  delete stage.dataset.deck;
  if (take) for (const item of take.sources) item.source.stop();
  if (take?.finish) take.finish();
  take = null;
  level = 0;
}
events.onerror = () => {
  if (take?.player) {
    stopReply();
    return;
  }
  latest = 0;
  replyToken++;
  stop();
};
const load = async () => {
  app = new PIXI.Application({
    width: 720,
    height: 1280,
    backgroundAlpha: 0,
    autoStart: false,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  clips = await Promise.all(
    Array.from({ length: (await program).clipCount }, (_, i) => i).map(
      async (i) =>
        audio.decodeAudioData(await (await fetch("/clip/" + i)).arrayBuffer()),
    ),
  );
  model = await PIXI.live2d.Live2DModel.from("/rig/model.model3.json", {
    autoInteract: false,
    autoUpdate: false,
  });
  console.log("Rig", model.width, model.height);
  // Purism exposes the render order on Model. The v4 display reads it on Drawables.
  const raw = model.internalModel.coreModel._model;
  raw.drawables.renderOrders ??= raw.renderOrders;
  // Refresh the mask buffer every frame, even when only the iris moved.
  model.internalModel.coreModel.getDrawableDynamicFlagVertexPositionsDidChange =
    () => true;
  model.anchor.set(0.5, 0);
  model.scale.set(framing.width / model.width);
  model.position.set(360, framing.top);
  app.stage.addChild(model);
  stage.dataset.rig = bindLive2D(model, () => pose, refine)
    ? "detailed"
    : "standard";
  frame(performance.now());
  document.body.dataset.ready = "yes";
};
let displays = [],
  showTitles = true;
let music = [];
const recording = ["glm", "deepseek", "club", "hype"].includes(
  page.get("replay"),
)
  ? page.get("replay")
  : "five-minute";
const program = fetch(review ? "/" + recording + ".json" : "/chat")
  .then((res) => res.json())
  .then(async (info) => {
    displays = info.displays ?? [];
    if (review) {
      const timeline = replay(info, recording);
      take = { show: true, live: true, score: info.score, hit: 0, timeline };
      timeline.player.onseeking = () => {
        take.hit = info.score.changes.filter(
          (c) => c.hit < timeline.player.currentTime,
        ).length;
        take.lastCue = undefined;
        actor.react("reset", performance.now());
      };
      return { clipCount: 0 };
    }
    if (info.mixxx || info.prepared) return info;
    music = await Promise.all(
      info.tracks.map(async (_, i) =>
        audio.decodeAudioData(await (await fetch("/track/" + i)).arrayBuffer()),
      ),
    );
    return info;
  })
  .catch(() => {
    issue("Could not load music. Check the local queue.");
    return false;
  });
let last = -100;
function frame(now) {
  requestAnimationFrame(frame);
  if (now - last < 29) return;
  const elapsed = Math.max(0, Math.min(now - last, 90));
  last = now;
  const t = take?.player
    ? take.player.currentTime
    : review
      ? take.timeline.player.currentTime
      : take
        ? audio.currentTime - take.start
        : -1;
  clock = t >= 0 ? t : now / 1000;
  level = review
    ? take.timeline.mouth(t)
    : take && !silenced
      ? voiceLevel(
          take.sources,
          take.player ? audio.currentTime - take.start : t,
        )
      : 0;
  const reading = take?.player
    ? preparedDecks(t, displays, take.score)
    : take?.live
      ? take.timeline.sample(review ? t : audio.currentTime)
      : take?.show
        ? browserDecks(t, displays, take.score.length)
        : undefined;

  if (take?.show && reading) {
    const pos = take.live ? showTime(reading, take.score) : t;
    take.audible = pos;
    // Learn each loaded track's tempo. Replan on deck changes, never on every frame.
    take.danceTracks ??= displays.map(({ bpm, beatOffset }) => ({
      bpm,
      beatOffset,
    }));
    let refresh = !take.drops;
    for (const [i, deck] of [reading.a, reading.b].entries()) {
      if (!deck || !(deck.bpm >= 50 && deck.bpm <= 220)) continue;
      const track = (take.danceTracks[deck.index ?? i] ??= {});
      if (
        Math.abs((track.bpm ?? 0) - deck.bpm) > 0.25 ||
        track.beatOffset !== (deck.beatOffset ?? track.beatOffset)
      ) {
        track.bpm = deck.bpm;
        track.beatOffset = deck.beatOffset ?? track.beatOffset;
        refresh = true;
      }
    }
    if (refresh) {
      const offsets = take.danceTracks.map((track) => track?.beatOffset);
      take.drops = planDrops(take.score, take.danceTracks, offsets);
      actor.setDrops(take.drops, offsets);
    }
    const change = take.score.changes[take.hit];
    if (change && pos >= change.hit) {
      take.hit++;
      if (
        pos - change.hit < 0.55 &&
        level < 0.05 &&
        change.lift >= 9 &&
        !take.drops.some((d) => Math.abs(d.hit - change.hit) < 0.65)
      )
        actor.react("nod", now, false);
    }
  }
  if (review) {
    const cue = take.timeline.gesture(t);
    // A late frame or a seek can land partway through a gesture.
    if (cue && cue !== take.lastCue)
      actor.react(cue.kind, now - (t - cue.at) * 1000);
    take.lastCue = cue;
  }
  pose = actor.sample(now, clock, level, reading, take?.audible ?? -1);
  stage.dataset.lip = pose.lip.toFixed(3);
  stage.dataset.reaction = pose.reaction;
  model.update(elapsed);
  app.renderer.render(app.stage);
  const demo = take && !take.finish && !take.show;
  paint(
    ctx,
    app.view,
    clock,
    level,
    !take?.show && !take?.finish && t >= 1 && t < 1.045,
    reading,
    demo ? [] : displays,
    showTitles,
  );
  if (take?.show) {
    if (t >= take.score.length / 4) {
      ctx.fillStyle =
        t < take.score.length / 2 + 5
          ? "rgba(116,44,245,0.18)"
          : "rgba(255,152,37,0.18)";
      ctx.globalCompositeOperation = "screen";
      ctx.fillRect(0, 0, 720, 1280);
      ctx.globalCompositeOperation = "source-over";
    }
    if (
      !take.live &&
      !take.rehearsal &&
      t >= take.score.windows[take.next]?.at
    ) {
      const i = take.next++;
      command("cue?id=" + take.id + "&i=" + i).catch(() => {});
    }
  }
  stage.dataset.mouth = level.toFixed(3);
  stage.dataset.position = t.toFixed(3);
  if (take && !take.player && t >= (take.score?.length ?? 120) && !take.live) {
    const id = take.id;
    stop();
    command("ended?id=" + id);
  }
}
function play(id, show, mixxx, rehearsal, score, cues, monitorDelay, prepared) {
  stop();
  const start = audio.currentTime + 0.2,
    sources = [];
  take = { id, start, sources, show, score, cues, hit: 0, next: 0 };
  function add(buffer, at, target, speech = false) {
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(target);
    source.start(start + at);
    sources.push({ source, at, speech });
  }
  if (show) {
    const bed = audio.createGain();
    bed.connect(master);
    bed.gain.value = 0.46;
    take.bed = bed.gain;
    if (prepared) {
      const player = new Audio("/bed.mp3");
      take.player = player;
      take.mediaNode = audio.createMediaElementSource(player);
      take.mediaNode.connect(bed);
      take.rehearsal = rehearsal;
      take.next = score.windows.filter(
        (w) => w.at < prepared.position - 2,
      ).length;
      take.hit = score.changes.filter((c) => c.hit < prepared.position).length;
      if (prepared.position > 0) player.currentTime = prepared.position;
      player.onended = () => command("ended?id=" + id);
      player.onerror = () =>
        issue("Prepared audio unavailable. Check the source.");
      player.play().catch(() => {
        if (take?.player === player)
          issue("Enable browser audio and reopen the stage.");
      });
      return;
    }
    if (mixxx) {
      const live = new AbortController();
      take.live = live;
      take.timeline = monitorTimeline();
      take.monitorDelay = monitorDelay;
      take.rehearsal = rehearsal;
      stage.dataset.missing = "0";
      delete stage.dataset.buffered;
      streamDecks(
        audio,
        bed,
        id,
        live.signal,
        monitorDelay,
        ({ missing, buffered }) => {
          stage.dataset.missing = String(missing);
          stage.dataset.buffered = buffered.toFixed(4);
        },
      ).catch((e) => {
        if (!live.signal.aborted) {
          issue(e);
          command("ended?id=" + id);
        }
      });
      take.cue = (clip) => {
        const at = audio.currentTime + monitorDelay;
        add(clips[clip], at - start, voice, true);
        bed.gain.setTargetAtTime(0.12, at - 0.12, 0.04);
        bed.gain.setTargetAtTime(0.62, at + clips[clip].duration, 0.18);
      };
      bed.gain.value = 0.62;
      return;
    }
    music.forEach((buffer, i) => {
      const channel = audio.createGain();
      channel.connect(bed);
      const fade = channel.gain,
        from = i ? score.cross : 0,
        end = music.length === 2 && !i ? score.cross + 8 : score.length;
      fade.setValueAtTime(0, start + from);
      fade.linearRampToValueAtTime(1, start + from + (i ? 8 : 1));
      fade.setValueAtTime(1, start + end - (end < score.length ? 8 : 3));
      fade.linearRampToValueAtTime(0, start + end);
      add(buffer, from, channel);
    });
    return;
  }
  add(clips[0], 5, voice, true);
  add(clips[1], 58, voice, true);
  // Off-mic speech stresses isolation without using any tracks from the library.
  const bed = audio.createGain();
  bed.connect(master);
  bed.gain.value = 0.34;
  for (const at of [23, 31, 39]) add(clips[2], at, bed);
  const click = audio.createBuffer(2, 2400, 48000);
  for (let ch = 0; ch < 2; ch++)
    for (let i = 0; i < 2400; i++)
      click.getChannelData(ch)[i] =
        0.19 * Math.sin(i * 0.12) * Math.exp(-i / 380);
  add(click, 1, master);
  for (let k = 0; k < 2; k++) {
    const noise = audio.createBuffer(2, 48000 * 4, 48000);
    let seed = 987 + k;
    for (let ch = 0; ch < 2; ch++) {
      const a = noise.getChannelData(ch);
      let y = 0;
      for (let i = 0; i < a.length; i++) {
        seed = (1664525 * seed + 1013904223) >>> 0;
        y = 0.966 * y + (seed / 2147483648 - 1) * 0.011;
        a[i] = y * (ch === k ? 1 : 0.47);
      }
    }
    const gain = audio.createGain();
    gain.connect(master);
    const source = audio.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    source.connect(gain);
    const mix = gain.gain;
    mix.setValueAtTime(0, start);
    mix.linearRampToValueAtTime(k ? 0 : 0.64, start + 2);
    mix.setValueAtTime(k ? 0 : 0.64, start + 56);
    mix.linearRampToValueAtTime(k ? 0.64 : 0, start + 64);
    mix.setValueAtTime(k ? 0.64 : 0, start + 117);
    mix.linearRampToValueAtTime(0, start + 120);
    source.start(start);
    source.stop(start + 120);
    sources.push({ source });
  }
}
// Auditions live only in the dashboard iframe. No command goes to the OBS scene.
if (preview) {
  window.cancelAudition = () => {
    if (take?.finish) stop();
  };
  window.auditionHost = async (buffer = clips[0]) => {
    await Promise.all([audio.resume(), ready]);
    if (take || latest || silenced) return;
    const previous = monitor.gain.value;
    monitor.gain.value = 1;
    await new Promise((resolve) => {
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(voice);
      const audition = {
        start: audio.currentTime + 0.05,
        sources: [{ source, speech: true, at: 0 }],
        finish() {
          monitor.gain.value = previous;
          resolve(true);
        },
      };
      take = audition;
      source.onended = () => {
        if (take === audition) stop();
      };
      source.start(audition.start);
    });
  };
}
let replyToken = 0;
function restoreBed() {
  if (!take?.bed) return;
  const t = audio.currentTime;
  take.bed.cancelScheduledValues(t);
  take.bed.setTargetAtTime(take.live ? 0.62 : 0.46, t, 0.1);
}
function stopReply() {
  restoreBed();
  replyToken++;
  if (take?.finish) {
    stop();
    return;
  }
  for (const item of take?.sources ?? []) {
    if (item.chat && !item.skipped) {
      item.skipped = true;
      item.source.stop();
    }
  }
}
async function playReply(event) {
  const token = ++replyToken;
  if (!event.playing && !preview) return;
  const res = await fetch(event.clip);
  if (!res.ok) throw Error("Reply unavailable");
  const buffer = await audio.decodeAudioData(await res.arrayBuffer());
  if (token !== replyToken || silenced) return;
  const confirm = () => {
    if (token === replyToken && !silenced)
      command("heard?id=" + event.clip.split("/").pop()).catch(() => {});
  };
  if (!event.playing) {
    actor.event(event, performance.now());
    if (await window.auditionHost(buffer)) confirm();
    return;
  }
  if (!take || take.id !== event.generation) return;
  const at = audio.currentTime - take.start + 0.08;
  // Scripted cues win. Already stale messages never build up in a queue.
  if (
    (take.score
      ? !maySpeak(take.score, take.audible ?? at, buffer.duration)
      : at + buffer.duration > 119) ||
    take.sources.some(
      (s) =>
        s.speech &&
        !s.skipped &&
        at < s.at + s.source.buffer.duration + 0.3 &&
        s.at < at + buffer.duration + 0.3,
    )
  ) {
    actor.event({ cmd: "passed" }, performance.now());
    if (preview) window.parent.postMessage("cue-conflict", location.origin);
    return;
  }
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(voice);
  if (take.bed) {
    const gain = take.bed;
    gain.cancelScheduledValues(audio.currentTime);
    gain.setTargetAtTime(0.11, audio.currentTime, 0.025);
    gain.setTargetAtTime(
      take.live ? 0.62 : 0.46,
      take.start + at + buffer.duration,
      0.18,
    );
  }
  actor.event(event, performance.now());
  const current = take;
  source.onended = () => {
    current.sources = current.sources.filter((item) => item.source !== source);
    source.disconnect();
    confirm();
  };
  source.start(take.start + at);
  take.sources.push({ source, at, speech: true, chat: true });
}
const ready = load();
ready.catch(issue);
events.onmessage = async (e) => {
  const s = JSON.parse(e.data);
  if (s.cmd === "init" || s.cmd === "titles") showTitles = s.showTitles;
  if (s.cmd === "titles") return;
  if (s.cmd === "seek" && take?.player && take.id === s.generation) {
    take.player.currentTime = s.position;
    take.hit = take.score.changes.filter((c) => c.hit < s.position).length;
    actor.react("reset", performance.now());
    return;
  }
  if (s.cmd === "init" && s.prepared && s.playing) {
    if (take?.player && take.id === s.generation) {
      silenced = s.muted;
      voice.gain.value = s.muted ? 0 : 1;
      return;
    }
    s.cmd = "start";
  }
  if (s.cmd === "program") {
    displays = s.displays;
    return;
  }
  if (s.cmd === "decks") {
    if (!take?.live || take.id !== s.generation) return;
    const r = s.decks;
    take.timeline.push(audio.currentTime + take.monitorDelay, r);
    stage.dataset.deck = r.phase;
    if (
      r.phase === "second" &&
      showTime(r, take.score) >= take.score.length - 3 &&
      !take.faded
    ) {
      take.faded = true;
      const now = audio.currentTime;
      take.bed.setTargetAtTime(0, now + take.monitorDelay - 0.16, 0.62);
    }
    if (take.rehearsal && take.cues) {
      const pos = showTime(r, take.score);
      const c = take.cues[take.next];
      if (c && pos >= c.at) {
        take.next++;
        if (
          !silenced &&
          pos - c.at < 0.6 &&
          pos + clips[c.clip].duration + 0.4 < c.until &&
          maySpeak(take.score, pos, clips[c.clip].duration)
        )
          take.cue(c.clip);
      }
    } else if (take.rehearsal) {
      if (r.phase === "first" && r.a.seconds >= 3 && !take.welcomed) {
        take.welcomed = true;
        if (!silenced) take.cue(0);
      }
      if (r.phase === "second" && !take.crossed) {
        take.crossed = true;
        if (!silenced) take.cue(1);
      }
    }
    return;
  }
  if (s.cmd === "react") {
    if ((preview || s.playing) && (!s.automatic || level < 0.05))
      actor.react(s.kind, performance.now(), !s.automatic);
    return;
  }
  if (
    ["stop", "mute", "skip", "cancel", "ended", "start", "init"].includes(s.cmd)
  )
    actor.event(s, performance.now());
  if (
    ["thinking", "review", "finished", "passed"].includes(s.cmd) &&
    (preview || s.playing)
  )
    actor.event(s, performance.now());
  silenced = s.muted;
  voice.gain.setValueAtTime(silenced ? 0 : 1, audio.currentTime);
  stage.dataset.muted = String(silenced);
  if (s.cmd === "speak") {
    const playingReply = playReply(s);
    const token = replyToken;
    playingReply.catch(() => {
      if (replyToken === token)
        actor.event({ cmd: "passed" }, performance.now());
      console.warn("Reply unavailable");
    });
    return;
  }
  if (["review", "thinking", "finished", "passed"].includes(s.cmd)) return;
  if (["cancel", "mute", "stop", "init", "ended", "start"].includes(s.cmd))
    stopReply();
  if (s.cmd === "cancel") return;
  if (!s.playing || s.cmd === "init") {
    latest = 0;
    stop();
  }
  if (s.cmd === "skip" && take) {
    restoreBed();
    replyToken++;
    const next =
      take.sources.find(
        (x) =>
          x.chat &&
          !x.skipped &&
          take.start + x.at + x.source.buffer.duration > audio.currentTime,
      ) ??
      take.sources.find(
        (x) =>
          x.speech &&
          !x.skipped &&
          take.start + x.at + x.source.buffer.duration > audio.currentTime,
      );
    if (next) {
      next.source.stop();
      next.skipped = true;
    }
  }
  if (s.cmd === "start") {
    if (take?.finish) stop();
    latest = s.generation;
    await ready;
    await audio.resume();
    if (s.hostModel && (await program) === false) return;
    if (latest === s.generation)
      play(
        s.generation,
        !!s.hostModel || s.mixxx || s.prepared,
        s.mixxx,
        s.rehearsal,
        s.score,
        s.cues,
        s.monitorDelay,
        s.prepared ? s : null,
      );
  }
};
