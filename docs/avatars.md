# Avatar setup

An exported Cubism rig needs a version 3 model manifest, a compiled `.moc3`, PNG textures and any referenced motion, expression, display, user data, pose and physics files. A single illustration or layered PSD needs rigging and export first. Runtime support varies between models. Start with a front-facing model and test the eyes and mouth in the preview.

## Select a model

Keep your working art and exported model outside the studio repository. Pass the path to the exported model folder or manifest. Use the manifest if the folder contains multiple rigs.

```sh
npm run avatar -- "../my-assets/runtime/host.model3.json" "My DJ"
npm run doctor
npm start
```

Refresh any open dashboards and OBS browser sources. The label in the dashboard identifies the selected rig. To install just the renderer without downloading the sample, first select a local rig, then run `python3 scripts/sample.py --core-only` and `npm run doctor`.

## Adjust framing

The selection lives in the ignored file `private/avatar.json`. Paths are absolute or relative to the repository root. The optional width and top values are in stage pixels. The model is centered horizontally on a 720 × 1280 stage. Try a larger width for a closer crop or a smaller top value to move the face up.

```json
{
  "model": "../my-assets/runtime/host.model3.json",
  "label": "My DJ",
  "width": 960,
  "top": 45
}
```

The selection command replaces this file. Keep a copy of your settings before changing characters. For a one-off session, pass `STUDIO_MODEL=sample` or set `STUDIO_MODEL` to the path of another export. Restart to reload assets.

## Motion and audio

The default controls drive common Cubism head, eye, brow, body and mouth parameters. Mouth opening follows host speech volume. There is no phoneme alignment. Music drives the pose through deck readings. The studio ignores sound effects attached to motions. It serves only the manifest and referenced resources inside the selected export.

A developer can set an optional `adapter` path in the local selection file. It points to trusted JavaScript with an exported `refine(core, pose)` function for a specific rig. It runs inside the stage with the studio's origin. Only use code you trust. Selecting a rig never enables scripts found in its folder.

## Troubleshooting

If the model fails to load, check filename case, local relative paths and missing textures. Keep the referenced files under the manifest folder. The studio rejects external links and paths that leave that folder. Compare with `STUDIO_MODEL=sample npm start` on the same machine. If both fail, run `npm run doctor` and check WebGL support.
