import { rates, type Cue } from "./director.ts";
import { plan, type Score } from "./score.ts";

export const maxTurns = 5;
export const showBudget = 0.01;
// Reserve every attempt at full price, including failures, passes and cancellations.
// The request contains at most 1,800 UTF-8 bytes plus provider chat formatting.
export function reservePerCall(model: string) {
  const price = rates.get(model);
  if (!price) throw Error("Unknown model");
  return (4096 * price.prompt + 384 * price.completion) / 1e6;
}
export function turnLimit(model: string, seconds: number) {
  const desired =
    seconds >= 900
      ? Math.ceil((seconds / 900) * 24)
      : seconds === 300
        ? 9
        : maxTurns;
  return Math.min(desired, Math.floor(showBudget / reservePerCall(model)));
}
export function turnLimits(seconds: number) {
  return Object.fromEntries(
    Array.from(rates.keys(), (model) => [model, turnLimit(model, seconds)]),
  );
}

// Opening, breaks and chat all use the same allowance. Unlock more as the
// actual decks change over. One decision stays available for the sign-off.
export class ShowAllowance {
  used = 0;
  chat = 0;
  spent = 0;
  stopped = false;
  model: string;
  limit: number;
  reserve: number;
  constructor(model: string, seconds: number, extended: boolean) {
    this.model = model;
    this.reserve = reservePerCall(model);
    this.limit = Math.min(
      extended ? Infinity : maxTurns,
      turnLimit(model, seconds),
    );
  }
  take(cue: Cue, score: Score, position: number) {
    if (this.stopped || this.used >= this.limit) return false;
    if (this.limit > maxTurns && cue.kind !== "close") {
      const total = this.limit - 1;
      const replies = Math.ceil(total / 4);
      const count = score.starts.length || 1;
      const current = Math.max(
        1,
        score.starts.filter((t) => t <= position).length,
      );
      if (this.used >= Math.ceil((total * current) / count)) return false;
      if (
        cue.viewer
          ? this.chat >= replies
          : this.used - this.chat >= total - replies
      )
        return false;
    }
    this.used++;
    if (cue.viewer) this.chat++;
    return true;
  }
  record(result: {
    engine: string;
    cost?: number;
    input?: number;
    output?: number;
  }) {
    const { cost, input, output, engine } = result;
    if (
      engine !== this.model ||
      cost === undefined ||
      !Number.isFinite(cost) ||
      cost < 0 ||
      cost > this.reserve ||
      input === undefined ||
      !Number.isInteger(input) ||
      input < 0 ||
      input > 4096 ||
      output === undefined ||
      !Number.isInteger(output) ||
      output < 0 ||
      output > 384
    ) {
      this.stopped = true;
      throw Error("Unexpected OpenRouter usage");
    }
    this.spent += cost;
  }
}

export function context(
  tracks: string[],
  action: string,
  position: number,
  quiet: number,
  viewer?: string,
  score?: Score,
): Cue {
  const length = score?.length ?? 120;
  const index = score
    ? Math.max(
        0,
        score.starts.findLastIndex(
          (t, i) => position >= t + (i ? score.fade / 2 : 0),
        ),
      )
    : Number(tracks.length === 2 && position >= length / 2);
  const change = score?.changes.find(
    (c) => c.start <= position + 12 && c.hit > position,
  );
  return {
    action,
    viewer,
    now: tracks[index]?.match(/^Selection \d+$/i)
      ? `record ${index + 1} of ${tracks.length}`
      : (tracks[index] ?? "voice-only rehearsal, no music playing"),
    next: tracks[index + 1]?.match(/^Selection \d+$/i)
      ? undefined
      : tracks[index + 1],
    quiet: Math.max(0, Math.floor(quiet)),
    remaining: Math.max(0, Math.floor(length - position)),
    ...(change
      ? {
          music:
            (position < change.start ? "upcoming" : "current") +
            " space for a short line, leave room in about " +
            Math.round(change.hit - position) +
            "s",
        }
      : {}),
  };
}
export function fallback(tracks: string[]) {
  return plan(tracks.map(() => ({ changes: [], levels: [] })));
}
