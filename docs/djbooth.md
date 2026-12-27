# Check tracks with djbooth

Use this optional tool to check a proposed running order before rehearsing. It reads local files on the operator's computer. It leaves playback, Mixxx settings and the studio's queues alone. No service, account or provider key is required.

## Install the analyzer

Use the native `djbooth-rs` binary. The studio tests the constant-tempo mode of [this source revision](https://github.com/gakonst/djbooth/tree/a642a71e600ca0d6a9e26009e359884adb8d112d/rust). The full desktop app and the JavaScript CLI are unnecessary.

If you already have the binary, set `DJBOOTH_BIN` to its absolute path. Otherwise, from the studio root on Linux with Git, Rust via rustup, a C toolchain, pkg-config, ALSA and SQLite development headers installed, run the following once. Building needs network access.

```sh
git clone --filter=blob:none --sparse https://github.com/gakonst/djbooth.git ../djbooth
git -C ../djbooth sparse-checkout set rust
git -C ../djbooth checkout --detach a642a71e600ca0d6a9e26009e359884adb8d112d
(cd ../djbooth/rust && CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo +stable build --release --locked --bin djbooth-rs -j 4)
mkdir -p private/bin
install -m 700 ../djbooth/rust/target/release/djbooth-rs private/bin/
private/bin/djbooth-rs analyzer doctor
```

## Analyze a list

Save a JSON array in `private/music/tracks.json`. Each file is relative to that JSON file or an absolute local path. Only use a list you prepared. Keep it private.

```json
[
  { "file": "01.flac", "bpm": 174, "offset": 22.1, "bars": 144 },
  { "file": "02.mp3", "bpm": 174, "bars": 144 }
]
```

Only `file` is required. Supply your best estimate of the source tempo as `bpm` to check for half-time or double-time readings. Supply an existing entry cue in seconds as `offset` for timing comparisons. Use `bars` for the total excerpt length in 4/4, including the overlap. It defaults to 17 bars. For a 128-bar interval between decks and a 16-bar overlap, use 144.

```sh
npm run analyze -- private/music/tracks.json
```

The command saves `private/djbooth/report.json` in list order. Each run replaces that report. Track numbers start at one. A failed track keeps its place and the command exits with an error. Rerun to reuse the local cache. Replacing a track or the analyzer invalidates the relevant entries.

## Interpret the report

`grid` gives the native BPM, estimated musical key, first beat and downbeat, last beat, and up to 12 opening phrase starts in seconds. `mixBpm` folds the tempo only when doubling or halving falls within 3% of your estimate. `bpmDelta` is the difference from your estimate. A tempo change never moves the source timestamps. If the difference still exceeds 3%, `tempoConflict` is true and the report withholds cue options and corrections.

`beatCorrectionMs` and `downbeatCorrectionMs` are signed shifts from your supplied cue to the nearest estimated beat or bar. A positive shift is later. Check the bar by ear, especially after a half-time conversion.

`cueOptions` lists possible entry times 16 bars before a phrase with enough remaining grid for the requested excerpt. An empty list means no such cue was found among the available phrases. A change could be a breakdown or an outro. Audition the incoming bass against the outgoing track before using a suggestion. The tool cannot judge a transition or locate every drop.
