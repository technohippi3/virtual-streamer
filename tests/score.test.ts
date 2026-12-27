import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { analyze, plan, fits, rehearsalCues } from "../src/score.ts";
import { Requests } from "../src/requests.ts";
import { context } from "../src/show.ts";
import { promptFor } from "../src/director.ts";
import { elapsed } from "../src/mixxx.ts";

const empty = { levels: [], changes: [] };
const second = {
  levels: [],
  changes: [
    { start: 47.5, hit: 57.75, lift: 30 },
    { start: 131.5, hit: 141, lift: 30 },
  ],
};
test("detect a sustained energy return and ignore silence and single spikes", () => {
  const data = Buffer.alloc(44 + 14 * 192000);
  data.write("data", 36);
  assert.deepEqual(analyze(data).changes, []);
  data.fill(30, 44 + 10 * 192000, 44 + 10 * 192000 + 8000);
  assert.deepEqual(analyze(data).changes, []);
  data.fill(30, 44 + 10 * 192000);
  const [change] = analyze(data).changes;
  assert(Math.abs(change.hit - 10) < 0.4);
  assert(change.lift > 10);
});
test("pre-cue before the low section but protect the mix, the return and the last beat", () => {
  const score = plan([empty, second], 300);
  const cue = score.windows.find((w) => w.kind === "break")!;
  assert.equal(cue.at, 185.5);
  assert.equal(cue.from, 193.5);
  assert(fits(score, 194, 3, cue));
  assert(!fits(score, 190, 3, cue));
  assert(!fits(score, 200, 3, cue));
  assert(!fits(score, 204, 1));
  assert(!fits(score, 140, 6));
  assert(!fits(score, 154, 2));
  assert(!fits(score, 297, 2));
  const clips = rehearsalCues(score, [0, 0, 0, 4, 4, 3, 2, 2, 3]);
  assert(clips.some((c) => c.clip === 6));
  assert(!rehearsalCues(score, Array(9).fill(20)).length);
  assert(
    !plan([empty, empty], 300).windows.some(
      (w) => w.kind === "break" || w.kind === "quiet",
    ),
  );
  assert(
    !plan([empty, empty], 300).windows.some((w) => [32, 65, 99].includes(w.at)),
  );
  const message = context(["A", "B"], cue.action, cue.at, 25, undefined, score);
  assert.equal(message.now, "B");
  assert.match(message.music!, /room in about/);
  assert.equal(message.remaining, 114);
  assert(promptFor(message, []).length === 2);
});
test("long deck B uses the actual crossfade offset", () => {
  const deck = {
    loaded: true,
    playing: true,
    seconds: 10,
    bpm: 0,
    length: 156,
  };
  assert.equal(elapsed({ phase: "second", a: deck, b: deck, fader: 1 }), 156);
});
test("requests match only local tokens and leave no paths in the response", async () => {
  const root = mkdtempSync(join(tmpdir(), "booth-"));
  try {
    writeFileSync(join(root, "04 Night Air.mp3"), "");
    symlinkSync(join(root, "04 Night Air.mp3"), join(root, "Link.wav"));
    writeFileSync(join(root, "Secret.txt"), "");
    writeFileSync(join(root, "Rain.FLAC"), "");
    writeFileSync(join(root, ".incomplete.flac"), "");
    const inbox = new Requests(["First Light"]);
    await inbox.scan(root);
    assert.equal(inbox.snapshot().indexed, 2);
    assert.match(inbox.submit("First Light"), /Already in/);
    assert.match(inbox.submit("Night air"), /review needed/);
    assert.match(inbox.submit("night! AIR"), /Already requested/);
    assert.match(inbox.submit("Link"), /Pending/);
    assert.match(
      inbox.submit("https://invalid.test/file.mp3"),
      /without links/,
    );
    assert.match(inbox.submit("../track.wav"), /without links/);
    assert.equal(inbox.snapshot().items.length, 3);
    assert(!JSON.stringify(inbox.snapshot()).includes(root));
    inbox.clear();
    assert.equal(inbox.snapshot().items.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

import { selectSet, orderFor } from "../src/crate.ts";
test("prepared requests get priority without loading anything from the inbox", () => {
  const pool = Array.from({ length: 8 }, (_, i) => ({
    title: "Cut " + i,
    file: "prepared-" + i + ".wav",
    energy: i / 8,
    bpm: i === 7 ? 110 : 90,
  }));
  const inbox = new Requests(
    [],
    pool.map((t) => t.title),
  );
  assert.equal(inbox.submit("cut 6"), "Ready for the next set");
  const original = JSON.stringify(pool);
  const set = selectSet(pool, ["CUT 6", "Cut 7", "unlisted"], () => 0);
  assert.equal(set[0].title, "Cut 6");
  assert.equal(new Set(set.map((t) => t.file)).size, 6);
  assert(!set.some((t) => t.bpm > 94.5));
  assert.equal(JSON.stringify(pool), original);
  const order = orderFor(pool, ["Cut 6"]);
  assert.equal(order[0].title, "Selection 1");
  assert.equal(order[0].displayTitle, "Cut 6");
  inbox.updateQueue(order.map((t) => t.displayTitle));
  assert.equal(inbox.snapshot().items[0].status, "Already in this set");
  assert.throws(() => selectSet([...pool.slice(0, 5), pool[0], pool[7]]));
});
test("six tracks protect each handoff and leave space for all returns and the close", () => {
  const profiles = Array.from({ length: 6 }, () => ({
    levels: [],
    changes: [{ start: 50, hit: 62, lift: 12 }],
  }));
  const labels = profiles.map((_, i) => "Selection " + (i + 1));
  const score = plan(profiles, 900, () => 0);
  assert.equal(score.changes.length, 6);
  assert.equal(score.windows.filter((w) => w.kind === "handoff").length, 5);
  for (const [i, t] of score.starts.entries()) {
    if (i) {
      assert(!fits(score, t - 2, 3));
      assert(!fits(score, t + score.fade - 0.5, 3));
    }
    const cue = context(labels, "test", t + 30, 22, undefined, score);
    assert.equal(cue.now, `record ${i + 1} of 6`);
    assert.equal(cue.next, undefined);
    assert(!fits(score, t + 59, 3));
  }
  const cues = rehearsalCues(score, Array(23).fill(2));
  assert.equal(cues.at(-1)?.clip, 8);
  assert.equal(new Set(cues.map((c) => c.clip)).size, cues.length);
  for (const [i, c] of cues.entries()) {
    assert(fits(score, c.at, 2));
    if (i) assert(c.at - cues[i - 1].at >= 22);
  }
});
