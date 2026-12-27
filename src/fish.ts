import { model, voiceId, decodeSpeech } from "./voice.ts";
import type { Delivery } from "./script.ts";
const direction: Record<Delivery, string> = {
  excited: "[excited]",
  playful: "[playful]",
  confident: "[confident]",
  warm: "[warm]",
};
export function fishText(text: string, delivery?: Delivery) {
  if (/[<>\[\]]/.test(text)) throw Error("Expected plain speech");
  return delivery && Object.hasOwn(direction, delivery)
    ? direction[delivery] + " " + text
    : text;
}

export async function synthesize(
  key: string,
  text: string,
  signal: AbortSignal,
  delivery?: Delivery,
) {
  if (model !== "s3-pro-free")
    throw Error("Only s3-pro-free is enabled for this rehearsal.");
  if (!/^[a-f0-9]{32}$/i.test(voiceId)) throw Error("Check TTS_VOICE_ID.");
  const response = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      model,
    },
    body: JSON.stringify({
      text: fishText(text, delivery),
      reference_id: voiceId,
      format: "mp3",
    }),
  }).catch(() => {
    throw Error("Fish connection failed. No retry was attempted.");
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error("Fish TTS returned HTTP " + response.status);
  }
  const audio = Buffer.from(await response.arrayBuffer());

  try {
    return await decodeSpeech(audio, signal);
  } catch {
    throw Error("Fish returned an unusable audio clip.");
  }
}
