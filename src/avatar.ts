import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

export const selectionFile = "private/avatar.json";
export type Avatar = {
  model: string;
  label?: string;
  id?: string;
  width?: number;
  top?: number;
  // Only an explicit local configuration can opt into a trusted JS adapter.
  adapter?: string;
};

export function manifestPath(input: string) {
  const path = resolve(input);
  if (!existsSync(path))
    throw Error(
      "Model not found. Run npm run setup or npm run avatar -- <model>.",
    );
  if (statSync(path).isDirectory()) {
    const manifests = readdirSync(path).filter((file) =>
      file.endsWith(".model3.json"),
    );
    if (manifests.length !== 1)
      throw Error(
        "Select a folder with one .model3.json or pass the manifest file.",
      );
    return realpathSync(join(path, manifests[0]));
  }
  if (!path.endsWith(".model3.json"))
    throw Error("Select a .model3.json file.");
  return realpathSync(path);
}

function selected(): Avatar {
  const choice = process.env.STUDIO_MODEL?.trim();
  const sample = { model: "private/model", label: "Sample", width: 1590 };
  if (choice === "sample") return sample;
  const saved: Avatar | undefined = existsSync(selectionFile)
    ? JSON.parse(readFileSync(selectionFile, "utf8"))
    : undefined;
  if (choice && choice !== saved?.id) return { model: choice };
  return saved ?? sample;
}

export function loadAvatar(config: Avatar = selected()) {
  if (!config || typeof config.model !== "string" || !config.model.trim())
    throw Error("Set a model in private/avatar.json.");
  const path = manifestPath(config.model);
  const root = dirname(path);
  const label = config.label ?? "Custom";
  const { width = 960, top = 45 } = config;
  if (typeof label !== "string" || !label.trim() || label.length > 64)
    throw Error("Use a short avatar label.");
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(top))
    throw Error("Check avatar width and top.");
  const assets = new Map<string, [string, Buffer]>();
  const raw = readFileSync(path);
  const data = JSON.parse(raw.toString("utf8"));
  const refs = data.FileReferences;
  if (
    data.Version !== 3 ||
    !refs?.Moc ||
    !Array.isArray(refs.Textures) ||
    !refs.Textures.length
  )
    throw Error("Expected a Cubism 3 model with a moc and textures.");

  // Serve only referenced resources. A rig folder can contain unrelated private files.
  function add(file: unknown, extension: string, mime: string) {
    if (
      typeof file !== "string" ||
      !file.toLowerCase().endsWith(extension) ||
      /[:?#%\\\x00-\x1f]/.test(file) ||
      file.split("/").some((part) => !part || part === "." || part === "..")
    )
      throw Error("Check the local model resource paths.");
    const actual = realpathSync(resolve(root, file));
    if (!actual.startsWith(root + sep) || !statSync(actual).isFile())
      throw Error("Model resource must stay inside its folder.");
    const key = "/rig/" + file;
    if (!assets.has(key)) assets.set(key, [mime, readFileSync(actual)]);
  }
  add(refs.Moc, ".moc3", "application/octet-stream");
  for (const file of refs.Textures) add(file, ".png", "image/png");
  const json = (file: unknown) => add(file, ".json", "application/json");
  for (const key of ["Physics", "Pose", "DisplayInfo", "UserData"])
    if (refs[key] != null) json(refs[key]);
  for (const entry of refs.Expressions ?? []) json(entry.File);
  for (const group of Object.values(refs.Motions ?? {})) {
    if (!Array.isArray(group)) throw Error("Invalid motion group.");
    for (const entry of group) {
      json(entry.File);
      // The studio owns the audio mix. Do not load motion sound effects.
      delete entry.Sound;
    }
  }
  assets.set("/rig/model.model3.json", [
    "application/json",
    Buffer.from(JSON.stringify(data)),
  ]);
  const adapter = config.adapter
    ? readFileSync(config.adapter, "utf8")
    : "export const refine = undefined;";
  const framing =
    "export const framing = " + JSON.stringify({ width, top }) + ";";
  assets.set("/avatar.js", [
    "text/javascript",
    Buffer.from(adapter + "\n" + framing),
  ]);
  return { path, label, assets };
}
