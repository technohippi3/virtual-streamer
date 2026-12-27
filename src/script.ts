// Only for the cached rehearsal. Connected shows use the director and may pass.
export type Kind = "open" | "quiet" | "handoff" | "break" | "close";
export type Delivery = "confident" | "excited" | "playful" | "warm";
export function deliveryFor(kind?: Kind | "last"): Delivery | undefined {
  switch (kind) {
    case "open":
      return "confident";
    case "break":
    case "last":
      return "excited";
    case "close":
      return "warm";
    // Leave room for the voice's own phrasing between big moments.
    default:
      return undefined;
  }
}
const script: [Kind | "last", string, Delivery?][] = [
  ["open", "Night Shift’s on. Your only job is to move."],
  ["quiet", "Start with the shoulders. I’ll wait.", "playful"],
  ["handoff", "I had to sneak this one in."],
  ["break", "Oh, you thought we were done?", "playful"],
  ["break", "All the way up!"],
  ["close", "That’s my shift. Get home safe."],
  ["quiet", "Who else said they’d be asleep by now?"],
  ["break", "Nobody clocks out yet.", "confident"],
  ["quiet", "I said one more. That was three records ago.", "playful"],
  ["handoff", "Okay, I need this one loud."],
  ["break", "Right here. Don’t blink.", "confident"],
  ["handoff", "I almost played this one first."],
  ["quiet", "Somebody check the time. I’m scared to look."],
  ["last", "Last one. Come closer for this.", "warm"],
];
export const boothDelivery = script.map(
  ([kind, , tone]) => tone ?? deliveryFor(kind),
);
export const boothLines = script.map(([, line]) => line);
// The two preview clips and the isolation check precede the show in the audio bank.
export function possibleClips(kind: Kind, lastTrack: boolean) {
  const clips = script.flatMap(([type], index) =>
    type === kind ? [index + 3] : [],
  );
  if (kind === "handoff" && lastTrack) {
    const last = script.findIndex(([type]) => type === "last");
    if (last >= 0) clips.unshift(last + 3);
  }
  return clips;
}
