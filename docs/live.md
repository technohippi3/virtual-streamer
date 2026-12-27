# Long sets and community chat

A prepared show plays one continuous music file. The host can still decide when to talk, respond to chat and move with the music. The two decks follow the rendered timeline. The queue stays fixed during playback. Use the separate [Mixxx workflow](operator.md#prepare-music) for live deck control.

## Render once

Install FFmpeg with libmp3lame and Python 3 with NumPy. After [studio setup](../README.md#first-run), create `private/sets` and save your own list as `private/sets/plan.json`. Example for two source files at least four minutes long:

```json
{
  "bpm": 174,
  "fadeBars": 16,
  "tracks": [
    {"file":"first.flac","title":"Record 01","offset":5.2,"bpm":174,"bars":144},
    {"file":"second.mp3","title":"Record 02","offset":2.3,"bpm":172,"bars":150}
  ]
}
```

Paths are absolute or relative to the list. Use short public labels. The connected host can send them to OpenRouter. Entry offsets are source seconds. Supply the source BPM and the total number of bars in 4/4, including the overlap. [Check the entrances](djbooth.md) and listen before using a set.

```sh
python3 scripts/render-set.py private/sets/plan.json private/sets/mix
STUDIO_SET=private/sets/mix npm start
```

The output directory must be new. The renderer changes speed and pitch together to match tempo. It writes a stereo 256 kbps MP3 and a JSON timeline with deck envelopes and candidate bass returns. Keep them together. For three hours at 174 BPM, use 60 tracks of 144 bars and a final track of 150 bars with 16-bar overlaps. Allow roughly 330 MiB for that output.

In the dashboard turn on local monitoring, then choose Play prepared set. Try the scrubber and Next transition. The preview is silent unless monitoring is enabled. The [OBS stage](http://127.0.0.1:4317/stage.html) has its own audio. Turn off duplicate audio sources before recording. A stage opened mid-set joins near the current position. Do not run Mixxx mode and a prepared set together.

## Add an interactive host

```sh
STUDIO_SET=private/sets/mix npm run connected
```

Configure [the two providers](operator.md#connect-the-host) first. Select the model, check the displayed allowance and choose Start show. Seeking is disabled during a connected show. The default four-second speech review can be set from 1000 to 10000 milliseconds with `STUDIO_REVIEW_MS`. This is a minimum. The director can wait for a musical opening or pass. Every show has one allowance, including passes and drafts. Starting a new show starts a new allowance. At the current price assumptions the one-cent OpenRouter limit permits at most 83 DeepSeek Flash decisions or 24 GLM Flash decisions over three hours. Fish usage is separate. This is a sparse rehearsal setting. It cannot sustain a conversation every minute.

## Connect public chat

Use this only on a community where you may process audience messages. Announce the use of AI and external providers before enabling replies. Set `LIVE_CHAT_URL` on the studio server to the full public metadata endpoint of one live post, ending in `/api/public/live/0x` followed by 64 lowercase hexadecimal digits. Use HTTPS except for local testing. The community must support the optional live-chat response. The host polls with the `x-live-chat` cursor about every two seconds, without account credentials. A server without chat support will show as unavailable.

1. Open Live chat and choose Connect chat. Check for Listening. Existing messages are skipped. New messages are held for up to 45 seconds. Requests beginning with `!request` go to the local review list.
2. For operator selection, leave automatic replies off. During a connected show choose On air for speech or Draft text for a private suggestion. A draft uses one model call and skips synthesis. Copy a draft only after review. The studio never posts a reply to the community.
3. For hands-off selection, opt in before starting that show. At most one fresh message per poll is considered. The usual filters, musical gaps, cooldown, model allowance and operator cancellation apply. Disconnect chat to stop intake. Music keeps playing.

The server retains a bounded record of completed speech in memory until the show ends. A viewer can follow up after intervening music cues. Only that viewer's recent exchanges are included for their follow-up. The music director can make a callback to the latest heard exchange. Profile labels, author IDs and source paths are omitted from provider prompts. Message text can itself contain private information. The filters cannot guarantee moderation. Disconnecting or resetting a chat clears its threads. Drafts and canceled lines are excluded.

`LIVE_CHAT_DELAY_SECONDS` estimates the viewer's playback lag. It defaults to 15 seconds and accepts 0 to 120. When the estimated audience track differs from the current track, the model receives both. The feed lacks viewer playback timestamps. Treat this as a hint. No public broadcast, chat write, login or Swarm transaction is initiated by the studio.
