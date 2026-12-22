# Selestial intro film

A 62-second product film at 60 fps, drawn in code, in two layouts: 16:9 (up to 3840×2160) and 9:16 for Reels. Same look as the social carousel: Inter with the
single-storey *a*, the violet gradient panel with fine grain, white cards, role cards and Example tags.

| File | What it is |
| --- | --- |
| `film.js` | Every scene and its timing. Times are seconds on a 120 BPM grid (a bar is 2 s). |
| `engine.js` | The timeline: each property is a pure function of time, so any frame can be drawn in any order. |
| `style.css`, `index.html`, `assets.js` | The stage, the components, Phosphor icons and the logo paths. |
| `voice.py` | Voiceover lines (Kokoro, voice `af_heart`), written to `audio/voice/`. |
| `score.py` | Music, sound effects and the mix, all synthesised with `../sound.py`. Writes `audio/mix.wav` at −14 LUFS. |
| `captions.py` | `captions.vtt`, and `captions.js`: the Reel’s on-screen words, timed one by one with Whisper. |
| `stills.mjs`, `render.mjs` | Contact sheets for review, and the final render. |
| `covers.mjs` | The YouTube thumbnail and the Reel cover. |
| `publish/` | The Instagram caption, and the YouTube title, description, chapters and tags. |

```bash
# open index.html with #play on the address to watch it in a browser, without sound
node stills.mjs /tmp/sheet.png 3 12.4 21.8 46.8        # look at chosen seconds
python score.py && python captions.py                  # needs numpy scipy soundfile faster-whisper, and ffmpeg
node render.mjs /tmp/film-4k.mp4 --scale 2 --crf 17     # 3840x2160; needs playwright and ffmpeg. --draft is faster
node render.mjs /tmp/reel.mp4 --reel                   # 1080x1920
node covers.mjs /tmp                                   # thumbnail and cover
```

## The Reel

`index.html?format=reel` runs the same scenes on the same clock and sound, laid out for 1080×1920. In `film.js`, `V` is true
for the Reel and `vp()` places a window in it. Words and buttons stay between 130 and 1600 px from the top, clear of
Instagram’s own controls.

## Rules it follows

- Product facts and records come from `src/lib/marketing/content.ts` and `scenarios.ts`. All names are fictional and
  windows with records carry an Example tag. No customer results are shown.
- The voice reads "Celestial" for "Selestial", as in `tutorials/voice/voice.json`.
- To use another voice, replace the files in `audio/voice/` (same names), adjust `VO` in `score.py` if a line runs
  longer, then run the two Python scripts and render again.

## Licences

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music and effects are original to this folder.
