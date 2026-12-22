# Selestial intro film

A 62-second product film, 1920×1080 at 60 fps, drawn in code. Same look as the social carousel: Inter with the
single-storey *a*, the violet gradient panel with fine grain, white cards, role cards and Example tags.

| File | What it is |
| --- | --- |
| `film.js` | Every scene and its timing. Times are seconds on a 120 BPM grid (a bar is 2 s). |
| `engine.js` | The timeline: each property is a pure function of time, so any frame can be drawn in any order. |
| `style.css`, `index.html`, `assets.js` | The stage, the components, Phosphor icons and the logo paths. |
| `voice.py` | Voiceover lines (Kokoro, voice `af_heart`), written to `audio/voice/`. |
| `score.py` | Music, sound effects and the mix, all synthesised. Writes `audio/mix.wav` at −14 LUFS. |
| `captions.py` | `captions.vtt` from the same lines and times. |
| `stills.mjs`, `render.mjs` | Contact sheets for review, and the final render. |

```bash
# open index.html with #play on the address to watch it in a browser, without sound
node stills.mjs /tmp/sheet.png 3 12.4 21.8 46.8        # look at chosen seconds
python score.py && python captions.py                  # needs numpy scipy soundfile, and ffmpeg
node render.mjs /tmp/film.mp4                          # needs playwright and ffmpeg; --draft is faster, --scale 2 is 4K
```

## Rules it follows

- Product facts and records come from `src/lib/marketing/content.ts` and `scenarios.ts`. All names are fictional and
  windows with records carry an Example tag. No customer results are shown.
- The voice reads "Celestial" for "Selestial", as in `tutorials/voice/voice.json`.
- To use another voice, replace the files in `audio/voice/` (same names), adjust `VO` in `score.py` if a line runs
  longer, then run the two Python scripts and render again.

## Licences

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music and effects are original to this folder.
