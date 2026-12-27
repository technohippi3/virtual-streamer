import { deliveryFor } from "./script.ts";
import { Effect } from "effect";
import { hostTurn } from "./host.ts";
import { decide, rates, type Exchange, type Cue } from "./director.ts";
import { synthesize } from "./fish.ts";
import { model, voiceId } from "./voice.ts";

const routerKey = process.env.OPENROUTER_API_KEY?.trim();
const fishKey = process.env.FISH_API_KEY?.trim();
delete process.env.OPENROUTER_API_KEY;
delete process.env.FISH_API_KEY;
const enabled = process.env.ENABLE_CHAT === "1";
export function chatInfo() {
  const reason = !enabled
    ? "Offline mode. Use Preview voice or Start take. Run npm run connected to enable replies."
    : !routerKey
      ? "Set OPENROUTER_API_KEY to enable replies."
      : !fishKey
        ? "Set FISH_API_KEY to enable replies."
        : !/^[a-f0-9]{32}$/i.test(voiceId)
          ? "Set TTS_VOICE_ID to a Fish voice ID."
          : model !== "s3-pro-free"
            ? "Use the Fish S3 Pro development tier."
            : "";
  return { reason, showModels: [...rates.keys()] };
}

export function answer(
  cue: Cue,
  history: Exchange[],
  selected: string,
  signal: AbortSignal,
  deadlineMs: number,
  check?: (result: Awaited<ReturnType<typeof decide>>) => void,
  textOnly = false,
) {
  if (!rates.has(selected) || !routerKey || !fishKey || !enabled)
    throw Error("Chat unavailable");
  const program = hostTurn(
    {
      think: async (signal) => {
        const decision = await decide(
          routerKey,
          selected,
          cue,
          history,
          signal,
        );
        check?.(decision);
        console.log(
          "Host decision",
          decision.engine,
          decision.decision,
          decision.ms,
          "ms USD",
          decision.cost,
        );
        return decision;
      },
      speak: (line, signal) =>
        synthesize(fishKey, line, signal, deliveryFor(cue.kind)),
    },
    deadlineMs,
    textOnly,
  );
  return Effect.runPromise(program, { signal });
}
