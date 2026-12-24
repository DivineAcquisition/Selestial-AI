# The Selestial intro film

A 64-second launch film, 1920×1080 at 60 fps, with a voiceover and an original score. The finished file is
`dist/selestial-intro.mp4`; `dist/poster.jpg` is its closing frame. `dist/selestial-intro-vertical.mp4` is the same film
laid out for Reels and TikTok, 1080×1920. `dist/covers` has four
thumbnails for YouTube and the same four for Shorts, Reels and TikTok, made from the film's scenes; `dist/thumbnail.jpg` is
a fifth, the star alone (`node videos/intro-9pm/covers.mjs` draws them all). Nothing on the site uses them yet.

This is a separate film from the one in `videos/intro`; the two share no code.

| Seconds | What happens |
|---|---|
| 0–10 | It's 9 PM. Every message is waiting on the owner. |
| 10–15 | It all falls into one star, which opens into Selestial. |
| 15–21 | Eight agents, one shared system. |
| 21–30 | Sales prices Erin's request from the owner's list ($120 + $40 + $25 = $185) and books it. |
| 30–40 | Jo calls out of Oak Street. Dispatch offers it to Priya, and she accepts. |
| 40–48 | The owner sets the permission, then decides on a discount past the limit. |
| 48–54 | The Monday summary, then everything on one wall. |
| 54–64 | "You set the standards. Selestial carries the work forward." Logo, Book a call, selestial.io. |

## What it may say

The examples and most of the lines come from `src/lib/marketing` (`content.ts`, `scenarios.ts`); keep them in step.
Records are fictional; the chat and the weekly summary carry an "Example" tag. It states no price for Selestial, no customer
result and no time saved, for the reasons in `docs/website/00-refresh-audit.md`.

## Making it again

```bash
npm install
node videos/intro-9pm/render.mjs --cues            # the film's sound cues, into build/
pip install numpy kokoro-onnx
python3 videos/intro-9pm/voice.py                  # the voiceover (downloads a 350 MB voice model once)
python3 videos/intro-9pm/score.py                  # the score, with the voiceover mixed in if there is one
node videos/intro-9pm/render.mjs                   # about 7 minutes on 4 cores
node videos/intro-9pm/render.mjs --sound           # or only new sound on the finished film
node videos/intro-9pm/render.mjs --stills 24.6,38  # single frames, to check a change
```

Add `--tall` to any `render.mjs` command for the vertical cut (`?tall` in the browser). Both share the timeline and the sound; in
`film.js`, `v(wide, tall)` picks a position for each. Keep what matters in the tall frame between y 250 and 1520 and left
of x 980, clear of the apps' own buttons and captions.

Needs ffmpeg and Playwright's Chromium (or set `CHROMIUM_PATH` to another one). To watch it without rendering, serve the repository (`npx serve .`) and open
`/videos/intro-9pm/film.html?play` (add `&t=30` to start later). There is no sound in that view.

- `film.js` is the timeline: scenes, then every move with its time. Cuts fall on the beat (0.5s).
- `parts.js` draws the cards and phones; `film.css` styles them with the app's colours.
- `engine.js` sets every property from the time alone, so any frame can be drawn on its own.
- `sky.js` is the background; `score.py` is the music and effects, synthesized with no samples to license.
- `voice.py` holds the voiceover's words and times. The voice is Kokoro's `af_heart`, an open model (Apache 2.0) that runs
  on your own computer. For a different reader, put a 48 kHz mono recording at `build/voice.wav` instead.
