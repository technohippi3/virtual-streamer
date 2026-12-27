import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAvatar } from "../src/avatar.ts";

function rig() {
  const folder = mkdtempSync(join(tmpdir(), "booth-model-"));
  const root = join(folder, "model");
  mkdirSync(join(root, "textures"), { recursive: true });
  const save = (moc: string) =>
    writeFileSync(
      join(root, "rig.model3.json"),
      JSON.stringify({
        Version: 3,
        FileReferences: {
          Moc: moc,
          Textures: ["textures/face 1.png"],
          Physics: "rig.physics3.json",
          Motions: {
            Idle: [{ File: "idle.motion3.json", Sound: "extra.wav" }],
          },
        },
      }),
    );
  for (const file of [
    "textures/face 1.png",
    "rig.moc3",
    "rig.physics3.json",
    "idle.motion3.json",
    "other.json",
    "extra.wav",
    "adapter.js",
  ])
    writeFileSync(join(root, file), file);
  save("rig.moc3");
  return {
    root,
    folder,
    save,
    cleanup: () => rmSync(folder, { recursive: true, force: true }),
  };
}

test("serve only selected model resources and use standard controls by default", (t) => {
  const { root, cleanup } = rig();
  t.after(cleanup);
  const model = loadAvatar({ model: root, label: "Stage", width: 1100 });
  assert.equal(model.label, "Stage");
  assert.deepEqual([...model.assets.keys()].sort(), [
    "/avatar.js",
    "/rig/idle.motion3.json",
    "/rig/model.model3.json",
    "/rig/rig.moc3",
    "/rig/rig.physics3.json",
    "/rig/textures/face 1.png",
  ]);
  assert.match(
    model.assets.get("/avatar.js")![1].toString(),
    /refine = undefined/,
  );
  assert(
    !model.assets
      .get("/rig/model.model3.json")![1]
      .toString()
      .includes("extra.wav"),
  );
});
test("do not follow model paths outside the selected folder", (t) => {
  const { root, folder, save, cleanup } = rig();
  t.after(cleanup);
  writeFileSync(join(folder, "other.moc3"), "outside");
  symlinkSync(join(folder, "other.moc3"), join(root, "link.moc3"));
  for (const ref of [
    "../other.moc3",
    "link.moc3",
    "https://example.org/file.moc3",
    "missing.moc3",
    "other.json",
  ]) {
    save(ref);
    assert.throws(() => loadAvatar({ model: root }));
  }
});
test("ambiguous folders require a manifest and framing is checked", (t) => {
  const { root, cleanup } = rig();
  t.after(cleanup);
  writeFileSync(join(root, "wrong.model3.json"), "invalid");
  assert.throws(() => loadAvatar({ model: root }), /one .model3/);
  const model = join(root, "rig.model3.json");
  assert.throws(() => loadAvatar({ model, width: 0 }), /width/);
  assert.equal(loadAvatar({ model }).label, "Custom");
});
