import { Effect } from "effect";
import type { decide } from "./director.ts";

type Decision = Awaited<ReturnType<typeof decide>>;
export type Providers = {
  think(signal: AbortSignal): Promise<Decision>;
  speak(text: string, signal: AbortSignal): Promise<Buffer>;
};

function call<A>(
  provider: "OpenRouter" | "Fish",
  run: (signal: AbortSignal) => Promise<A>,
) {
  return Effect.tryPromise({
    try: run,
    catch: (err) => ({
      _tag: "ProviderError" as const,
      provider,
      // Avoid returning raw provider responses or credentials to the browser.
      status:
        err instanceof Error
          ? err.message.match(/HTTP (\d{3})$/)?.[1]
          : undefined,
    }),
  });
}

// Stop and timeout both interrupt the in-flight fetch. A pass never enters TTS.
export function hostTurn(
  ports: Providers,
  deadlineMs: number,
  textOnly = false,
) {
  return Effect.gen(function* () {
    const decision = yield* call("OpenRouter", ports.think);
    if (textOnly || !decision.reply)
      return { ...decision, wav: undefined, voiceMs: 0 };
    const line = decision.reply;
    const start = Date.now();
    const wav = yield* call("Fish", (signal) => ports.speak(line, signal));
    return { ...decision, wav, voiceMs: Date.now() - start };
  }).pipe(
    Effect.timeout(deadlineMs),
    Effect.match({
      onSuccess: (line) => ({ ok: true as const, line }),
      onFailure: (err) => ({
        ok: false as const,
        reason:
          err._tag === "TimeoutError"
            ? "Reply timed out"
            : err.provider +
              (err.status ? " HTTP " + err.status : " unavailable"),
      }),
    }),
  );
}
