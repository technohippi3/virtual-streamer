# Operator guide

## Record with OBS

Start the studio and add a Browser Source using [the stage](http://127.0.0.1:4317/stage.html) at 720 × 1280 and 30 fps. Set OBS to stereo at 48 kHz and enable Control audio via OBS. Leave dashboard monitoring off and disable duplicate desktop and microphone capture. Record a private test and check levels and sync. Start and stop OBS separately.

Preview voice only plays on the dashboard. Start take runs a two-minute sync check with fixed speech, a click and a background voice. Rehearse mix uses local tracks and scripted clips. Start show can use paid providers. Skip line cancels a speech cue. Mute voice leaves the music playing. Stop ends the take. Refresh the dashboard and stage after restarting.

## Prepare music

Use operator-selected audio in `private/music/`. Keep original masters elsewhere. Two MP3, WAV or FLAC files of at least 65 seconds each are enough for a two-minute set. Files must be regular files under 120,000,000 bytes each. Run `mkdir -p private/music`, put your two files there, and save the following as `private/music/queue.json` with matching filenames.

```json
[
  { "file": "01.flac", "title": "Selection 1", "displayTitle": "Night Air" },
  { "file": "02.mp3", "title": "Selection 2", "displayTitle": "Low Orbit" }
]
```

The host can receive `title` in a connected session. The optional `displayTitle` is for the decks. Keep private details out of the host aliases. For a five-minute set, use `queue-five.json` and two tracks at least 154 seconds long. The two-track crossfade lasts eight seconds.

The Mixxx bridge uses Linux with the Mixxx Flatpak, PipeWire, PulseAudio compatibility tools, `pw-link`, `pactl`, `parec`, and an accessible ALSA sequencer. Run `npm run doctor -- --mixxx`. The bridge runs an offscreen instance with its own settings and a temporary monitor. Keep the studio in standby while changing files.

```sh
npm run mixxx
# Alternatively, after preparing queue-five.json
SET_MINUTES=5 npm run mixxx
```

Choose Hear this preview on this computer, then Rehearse mix. Allow time for initialization. The private monitor adds 4.25 seconds of delay to keep the audio, animation and voice together.

### Fifteen-minute pool

This preset expects six distinct tracks within 4.5 BPM of 90. It is a fixed arrangement. A 174 BPM library needs its own preparation and cueing. Supply at least six rows in `private/music/pool.json`. Each row needs a simple filename, a short unique title, measured BPM, and a beat offset in seconds. Here is the format of one row.

```json
{ "file": "cut-01.flac", "title": "City Lights", "bpm": 89.7, "offset": 0.32 }
```

Allow 162 seconds after the offset and tempo correction. Run `npm run pool` while stopped to create normalized stereo excerpts and a queue. Run `npm run plan` to choose another order from the prepared pool. Use `SET_MINUTES=15 npm run mixxx` for an offline rehearsal. The controller alternates six excerpts across two prepared deck files. The operator can replan in standby.

### Requests

Set `SONG_LIBRARY` to an absolute folder path before starting. Request matching uses words in local filenames and skips hidden entries and symlinks. MP3, WAV, FLAC, AIFF, M4A, OGG and Opus are searchable. The request inbox holds up to 25 distinct suggestions in memory. A match does not authorize playback. Prioritize requests only affects prepared titles when the operator replans. Requests never supply paths or download tracks.

## Connect the host

The offline rehearsal needs no provider credentials. To try generated replies, copy `.env.example` to `.env` and set `OPENROUTER_API_KEY`, `FISH_API_KEY` and a 32-character `TTS_VOICE_ID`. Keep the file private. Run `npm run connected` with optional `MIXXX=1` and `SET_MINUTES=5` or `15` as appropriate. You can instead inject variables through your secret manager.

The optional `npm run chat`, `npm run studio` and `npm run club` commands use your own linked Infisical development project. They run connected chat, connected Mixxx and a 15-minute connected set respectively. No Infisical configuration ships with the repository.

Select a model on the dashboard. Check the proposed cost and provider availability before enabling a show. Model identifiers and price assumptions are in `src/director.ts`. Local limits in `src/show.ts` reserve up to $0.01 for OpenRouter using those estimates. This is not a provider billing limit. Fish usage is separate. The current adapter uses `s3-pro-free`. The offline voice is Flite unless cached clips for the selected Fish voice exist.

A standby message can spend one paid call. A connected show can generate lines on music cues and simulated chat. The model may pass. Fish receives generated text before operator review. Cancel can prevent playback but cannot reverse provider usage. OpenRouter receives the host brief, queue aliases, cue descriptions, relevant recent exchanges and the simulated message. Do not enter sensitive data. Local audio files stay on the machine.

Set `HOST_PERSONA` to a brief of at most 320 UTF-8 bytes. Edit `src/script.ts` for scripted lines. To cache Fish clips using a configured Infisical project, run `npm run prepare:fish` for the preview and `npm run prepare:fish -- --booth` for the longer script. These commands contact Fish for missing clips. Neither runs during installation or tests.

The test chat box is a simulator. For real audience input and long sets, see [the show guide](live.md). Keep a human operator on the controls. Test delivery, cancellation and fallback behavior before adding a real chat connector.
