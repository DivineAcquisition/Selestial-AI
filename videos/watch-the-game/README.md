# Watch the game

A 30-second narrated ad (60 fps) in two shapes: 9:16 for TikTok, Reels and Stories, and 4:5 for the Facebook and Instagram feed.
It sells one outcome: an applicant who went quiet gets followed up and booked while the owner is at their kid's match.

It is the hiring film in the set that started with "Keep driving" (quotes) and "Don't touch your phone" (call-outs), and it follows
the same shape: a problem, an instruction, the agent at work, the decision that stays with the owner, the payoff, one question.
What to make next, and which film goes where, is in [`docs/marketing/video-ads.md`](../../docs/marketing/video-ads.md).

| File | What it does |
| --- | --- |
| `film.js` | Every scene and its timing, in seconds on a 120 BPM grid |
| `pitch.js` | The match: pitch, players, crowd, goal and ball, drawn in perspective from code |
| `voice.py`, `score.py` | The narration (Kokoro, voice `af_heart`); the music, crowd, effects and mix, on `../sound.py`. Writes `audio/mix.wav` |
| `captions.py` | `captions.vtt`, and `captions.js`: the on-screen words, timed one by one |
| `stills.mjs` | Contact sheets and covers. `--safe` shades what the apps cover on 9:16 |
| `../intro/` | The timeline, renderer, cards, icons and logo, shared with the other films |

```sh
# open index.html#play (or index.html?format=feed#play) to watch it in a browser, without sound
node stills.mjs --safe sheet.png 4 1.5 8.2 13.1 21.3
python score.py && python captions.py                              # numpy scipy soundfile faster-whisper, and ffmpeg
node ../intro/render.mjs reel.mp4 --film ../watch-the-game --reel   # 1080x1920
node ../intro/render.mjs feed.mp4 --film ../watch-the-game --feed   # 1080x1350
```

## Two shapes, one picture

Everything that has to be read sits between y 268 and y 1248 of the 9:16 frame, clear of the top 14% and bottom 35% that Meta's
apps draw over. The 4:5 frame is a window onto the same picture, from y 206 down, so a change to a scene changes both.

## Rules it follows

- Facts and records follow the `application` scenario in `src/lib/marketing/scenarios.ts`: one reminder, the owner's published
  requirements, the owner's open interview times. Hiring is the owner's decision: `recruiter.advance_candidate` can never go past
  "propose" in `convex/lib/permissionCatalog.ts`.
- Every name and record is fictional and labelled as an example on screen. No customer results are shown.
- Meta's ad rules bar controls that don't work, so the call to action is text and nothing looks like a notification.
- `voice.py` spells "Selestial" as "Celestial" so the voice says it correctly.

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music, crowd, effects and drawings are original to this folder.
