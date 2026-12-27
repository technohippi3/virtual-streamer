import { duration as gestureSeconds } from "./performer.js";
import { monitorTimeline } from "./deck-state.js";

// Drive the same rig from the recorded monitor and its deck log. No show connection.
export function replay(recording, name) {
  const video = name === "connected";
  const player = document.createElement(video ? "video" : "audio");
  if (video) player.playsInline = true;
  player.setAttribute("aria-label", "Recorded rehearsal");
  player.controls = true;
  player.src = "/" + name + (video ? ".webm" : ".m4a");
  player.onloadedmetadata = () => {
    const seconds = Number(new URLSearchParams(location.search).get("at"));
    if (seconds > 0 && seconds < player.duration) player.currentTime = seconds;
  };
  document.body.append(player);
  document.body.classList.add("review");
  let index = 0;
  const { frames, voice } = recording;
  const jumps = document.createElement("nav");
  jumps.setAttribute("aria-label", "Rehearsal highlights");
  function jump(label, times, lead) {
    if (!times.length) return;
    const button = document.createElement("button");
    button.textContent = label;
    button.onclick = () => {
      const at =
        times.find((t) => t > player.currentTime + lead + 0.2) ?? times[0];
      player.currentTime = Math.max(0, at - lead);
      player.play().catch(() => {});
    };
    jumps.append(button);
  }
  jump(
    "Next DJ call",
    voice.map((c) => c.at),
    1.5,
  );
  const mixes =
    recording.mixes ??
    frames
      .filter(
        ([, r], i) => r.phase === "mix" && frames[i - 1]?.[1].phase !== "mix",
      )
      .map(([at]) => at);
  jump("Next mix", mixes, 2);
  if (recording.chat?.length) {
    jump(
      "Chat",
      recording.chat.map((c) => c.at),
      0.3,
    );
    const message = document.createElement("aside");
    message.setAttribute("aria-live", "polite");
    document.body.append(message);
    const update = () => {
      const current = recording.chat.findLast(
        (c) => c.at <= player.currentTime,
      );
      const visible =
        !!current &&
        player.currentTime <
          (current.until ?? current.at + (current.skipped ? 6 : 15));
      message.hidden = !visible;
      const line = visible
        ? (current.skipped ? "Test chat · no reply · " : "Test chat · ") +
          current.message
        : "";
      if (message.textContent !== line) message.textContent = line;
    };
    player.addEventListener("timeupdate", update);
    player.addEventListener("seeked", update);
    update();
  }
  document.body.append(jumps);
  if (video) return { player };
  // Older recordings have chat and speech times but no saved expression events.
  const gestures = [
    ...(recording.chat ?? []).map(({ at }) => ({ at, kind: "read" })),
    ...voice.map(({ at }) => ({ at, kind: "smile" })),
  ].sort((a, b) => a.at - b.at);
  return {
    player,
    gesture(t) {
      if (player.paused) return;
      const cue = gestures.findLast((c) => c.at <= t);
      return cue && t - cue.at < gestureSeconds[cue.kind] ? cue : undefined;
    },
    mouth(t) {
      if (player.paused) return 0;
      const c = voice.findLast((v) => v.at <= t);
      return c ? (c.levels[Math.floor(50 * (t - c.at))] ?? 0) / 100 : 0;
    },
    sample(t) {
      while (index > 0 && frames[index][0] > t) index--;
      while (index + 1 < frames.length && frames[index + 1][0] <= t) index++;
      const segment = monitorTimeline();
      segment.push(...frames[index]);
      if (frames[index + 1]) segment.push(...frames[index + 1]);
      return segment.sample(t) ?? frames[0][1];
    },
  };
}
