# Virtual Streamer

Run a Live2D host in a portrait DJ booth on your computer. A local dashboard controls the avatar, speech and decks. OBS can capture the separate stage at 720 × 1280. Start with a two-minute voice rehearsal, then add your own character, tracks and optional providers.

Start with simulated chat or connect a compatible community feed in read-only mode. The optional Linux Mixxx controller handles 2, 5 and 15 minute sets. Long shows use a prepared audio file with live host controls. OBS handles recording and broadcasting. Keep an operator present.

## First run

Use Linux, Node.js 24.2 or newer with npm, Python 3.10 or newer, and FFmpeg with the Flite filter. Use a browser with WebGL. Check for Flite with `ffmpeg -hide_banner -filters | grep flite`.

```sh
git clone https://github.com/technohippi3/virtual-streamer.git
cd virtual-streamer
npm ci --ignore-scripts
npm run setup
npm start
```

Open the [dashboard](http://127.0.0.1:4317/) and choose Preview voice. You should see the sample avatar speak. Try Nod or Smile. Enable Hear this preview on this computer and choose Start take for the sound check. A background voice tests isolation. Only the host's voice should move the mouth.

Setup downloads a pinned sample and rendering runtime, checks their hashes and installs them under `private/`. After setup the basic rehearsal runs offline. No keys, music, OBS installation or Mixxx installation are required for this first check.

## Bring your own character

Keep the exported rig outside the checkout, with the textures, motions and physics files beside its manifest. Stop the service and run the following from the studio folder.

```sh
npm run avatar -- "/path/to/your/rig" "My DJ"
npm start
```

You can also give the exact `.model3.json` file. The command validates the files before saving the selection in `private/avatar.json`. Run `npm run avatar` to see the active path. Use `STUDIO_MODEL=sample npm start` to try the sample without changing your saved choice. See [avatar setup](docs/avatars.md) for framing and compatibility.

## Choose what to add

| Goal | Start here |
| --- | --- |
| Record the stage | [OBS and monitoring](docs/operator.md#record-with-obs) |
| Rehearse a DJ set | [Music and Mixxx](docs/operator.md#prepare-music) |
| Run a long set and receive community chat | [Prepared shows and live chat](docs/live.md) |
| Check tempos, keys and cue options | [Optional djbooth analyzer](docs/djbooth.md) |
| Speak to simulated chat | [OpenRouter and Fish](docs/operator.md#connect-the-host) |
| Check an installation | Run `npm run doctor` or `npm run doctor -- --mixxx`. |
| Change the code | [Development and tests](docs/development.md) |

The service binds to `127.0.0.1`. Keep it local. The dashboard can start playback and approve billable requests. OBS controls recording and streaming. A studio button cannot publish a broadcast.

## License and assets

The studio code is licensed under [GNU AGPL version 3 only](LICENSE). The installer fetches the [CC0 sample rig](https://github.com/Speykious/arch-chan/tree/ed43dcf7e88d56f79d2e42fecb084bf6923f44e0) and [Purism Core web runtime](https://github.com/SakuraMotion/PurismCore/releases/tag/v1.1.0) separately. Their license files are saved in `private/model/LICENSE.md` and `private/core-license.txt`. Dependencies and external assets keep their own terms. Bring music, artwork and voices cleared for your intended use.
