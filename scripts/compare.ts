import { decide, rates, type Cue } from "../src/director.ts";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const key = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
delete process.env.FISH_API_KEY;
if (!key || !process.argv.includes("--paid-once"))
  throw Error("Requires explicit --paid-once and OpenRouter access");
const tracks = { now: "Glass Roof", next: "Low Orbit" };
const cases: Cue[] = [
  { action: "queue changed", ...tracks, quiet: 36, remaining: 82 },
  { action: "ordinary playback update", ...tracks, quiet: 3, remaining: 75 },
  {
    action: "chat",
    ...tracks,
    quiet: 20,
    remaining: 58,
    viewer: "Which one is coming up, and does it fit my vibe from earlier?",
  },
];
const history = [
  {
    viewer: "I'm here for spacey music to draw to.",
    host: "Save me a little corner of that sketchbook.",
  },
];
const ids = [...rates.keys()];
const rows: Array<Awaited<ReturnType<typeof decide>> & { cue: string }> =
  process.argv.includes("--resume")
    ? JSON.parse(readFileSync("evidence/compare.json", "utf8"))
    : [];
let total = rows.reduce((v, r) => v + (r.cost ?? 0), 0);
mkdirSync("evidence", { recursive: true });
for (const [i, cue] of cases.entries()) {
  for (let j = 0; j < ids.length; j++) {
    const id = ids[(j + i) % ids.length];
    if (rows.some((r) => r.engine === id && r.cue === cue.action)) continue;
    const r = await decide(
      key,
      id,
      cue,
      history,
      AbortSignal.timeout(18000),
    ).catch((err) => {
      console.log(id, err.message);
      return null;
    });
    if (!r) continue;
    rows.push({ cue: cue.action, ...r });
    writeFileSync("evidence/compare.json", JSON.stringify(rows, null, 2));
    console.log(id, cue.action, r.decision, r.ms, r.cost);
    if (
      typeof r.cost !== "number" ||
      r.cost > 0.0011 ||
      r.input === undefined ||
      r.input > 2000 ||
      !r.engine.startsWith(id)
    )
      throw Error("Unexpected usage or model. Comparison stopped.");
    total += r.cost;
  }
}
console.log("Total reported USD", total.toFixed(10));
