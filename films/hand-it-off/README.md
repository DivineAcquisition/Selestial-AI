# Hand it off

A 60-second vertical ad (1080x1920, 60 fps, narrated) for Facebook and Instagram. Messages pile up on the owner of a cleaning
company; four agents each take one; at the end four are handled and one needs the owner. It closes on "What would you hand off
first?", the question the booked call answers.

The look, cards, timeline engine, icons and sound palette come from the Selestial intro film (pull request 386). The map is the
neighbourhood from `films/keep-driving`, seen from above.

## Made for the placement

- Facebook and Instagram draw their own interface over a vertical ad. Guides put it at up to the top 14%, the bottom 35% and 6% at
  each side, so everything that has to be read sits between y 268 and y 1248. Below that is picture only.
- Meta's rules bar buttons and notifications that don't work, so messages are plain speech bubbles and the call to action is text.
- The words match the ads landing page (`src/lib/campaign/ai-team.ts`): companies with 3–15 cleaners, "AI team", "map out your
  AI team".
- It works without sound: headlines and word-by-word captions carry the narration.

## Files

| File | What it does |
| --- | --- |
| `film.js` | Every scene and its timing, in seconds on a 120 BPM grid |
| `world.js` | The map, the cleaner's route and the van |
| `engine.js`, `style.css`, `index.html`, `assets.js` | The timeline, the components, and the icon and logo paths |
| `voice.py` | The narration (Kokoro, voice `af_heart`), written to `audio/voice/` |
| `score.py` | Music, effects and the mix, all synthesised, written to `audio/mix.wav` |
| `captions.py` | `captions.vtt`, and `captions.js`: the on-screen words, timed one by one |
| `stills.mjs`, `cover.mjs`, `render.mjs` | Contact sheets for review, the thumbnail, and the final render |

```sh
# open index.html with #play on the address to watch it in a browser, without sound
node stills.mjs sheet.png 4 1 6.2 19 50
python score.py && python captions.py      # numpy scipy soundfile faster-whisper, and ffmpeg
node render.mjs hand-it-off.mp4            # playwright and ffmpeg; --draft is faster
node cover.mjs thumbnail.jpg
```

## Rules it follows

- Product facts and records follow `src/lib/marketing/content.ts` and `scenarios.ts`. Agents act alone only where the owner allows
  it, a discount past the limit always waits, and hiring stays with the owner. The ad says so.
- Every name and record is fictional and labelled as an example on screen. No customer results are shown.
- `voice.py` spells "Selestial" as "Celestial" so the voice says it correctly.

## Licences

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music, effects and drawings are original to this folder.
