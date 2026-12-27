# Development

Run commands from the repository root. Node runs the TypeScript files directly. The server reads static stage resources at startup, so restart it after changing code or assets.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

The checks use fixture responses and temporary audio. They need FFmpeg and no credentials. For a browser rehearsal, run `npm run setup` and point `CHROMIUM` at a local Chromium executable. Run `npm run test:browser`. This starts a separate service on port 4318 and saves local checks under `evidence/`. Override that port with `CHECK_PORT`. Keep the studio bound to loopback.

## Layout

| Location | Responsibility |
| --- | --- |
| `service.ts` | HTTP endpoints, event stream, local media and show lifecycle |
| `src/avatar.ts` | Model selection, file validation and framing |
| `src/host.ts`, `src/chat.ts` | Effect program, provider calls and cancellation |
| `src/director.ts`, `src/fish.ts` | OpenRouter prompts, model rates and speech delivery |
| `src/room.ts`, `src/show.ts` | Conversation state, review window, model budget and timing |
| `src/music.ts`, `src/crate.ts`, `src/program.ts`, `src/score.ts` | Prepared audio, beat analysis and cue planning |
| `public/` | Operator dashboard, Live2D renderer, Web Audio and OBS stage |
| `mixxx/`, `src/mixxx.ts` | Isolated Linux deck process and audio monitor |
| `scripts/`, `tests/` | Setup, diagnostics, manual rehearsal tools and automated tests |

The default test suite never runs provider comparisons. The separate `scripts/compare.ts`, `scripts/chat-proof.mjs` and `scripts/show-proof.mjs` tools require an explicit `--paid-once` flag and can make multiple billable calls. Read the scripts and use an isolated port before testing a connected host.

## Local data

Keep `private/`, `evidence/`, `.env` and secret-manager links out of commits. Only commit placeholder settings in `.env.example`. The local profile can point to an external model. No provider credentials belong in it. Browser-facing code should receive display labels and rendered resources, never the local path or the provider keys.

To clear the setup, stop the service and move your private folder to a backup location. Run setup again for a fresh sample. That folder may contain your only copies of prepared audio, recordings, the voice cache and model selection.
