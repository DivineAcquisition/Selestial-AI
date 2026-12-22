# Selestial product film

An 86-second film for the landing page: one day at a cleaning company, on the product's real screens. 60 fps, drawn in code,
up to 3840×2160, in the same look as `../intro`.

| File | What it is |
| --- | --- |
| `screens/` | Still copies of the running app: its own markup, styles, fonts and pictures. Not drawings of it. |
| `stage.js` | Loads the screens, cuts single components out of them, and gives the film its camera, phone, pointer and moves. |
| `film.js` | Every scene and its timing. Times are seconds on a 120 BPM grid (a bar is 2 s). |
| `voice.py`, `score.py` | The voiceover script (Kokoro, voice `af_heart`), and the music, effects and mix. Writes `audio/mix.wav` at −14 LUFS. |
| `captions.py` | `captions.vtt`, for the player. |
| `capture/snap.mjs` | Makes a screen from a page of the running app. |
| `thumbnail.mjs` | The thumbnail. The page serves it as `public/videos/selestial-product-film.webp`, 1600 px wide. |
| `../intro/engine.js`, `../intro/render.mjs`, `../sound.py` | The timeline, the renderer and the instruments, shared with the intro film. |

```bash
# allow file access between files, then open index.html#play to watch it in a browser, without sound
node stills.mjs /tmp 14.3 20.5 41 62                                   # one PNG for each second given
python score.py && python captions.py                                  # needs numpy scipy soundfile, and ffmpeg
node ../intro/render.mjs /tmp/film-4k.mp4 --film ../vsl --scale 2       # needs playwright and ffmpeg. --draft is faster
```

`CHROMIUM=/path/to/chrome` picks the browser, if Playwright's own is not installed.

## What is real in it

- The screens come from the app running on the presenter's demo company, Juniper Cleaning Co. (`convex/lib/presenter`), with
  every message, quote, offer and visit made by the product's own functions. All people and numbers are fictional, and
  “Example company, sample data” stays on screen while they show.
- The film shortens waits and moves things around. It adds no screens and no claims. `tidy()` in `stage.js` and the
  `prep` steps in `film.js` list everything that is hidden or shortened. The one label added on top of a screen is “Interview booked”.
- Claims follow `src/lib/marketing/content.ts`. No plan prices and no customer results are shown.

## Changing it

- **A screen changed in the app:** make a new copy with `capture/snap.mjs` under the same name. Components are found by their
  text, so most changes need nothing else; if a text is gone, the film stops with its name.
- **A new voice:** replace the files in `audio/voice/` (same names), adjust `VO` in `score.py` if a line runs longer, then run
  the two Python scripts and render again. The voice reads “Celestial” for “Selestial”, as in `tutorials/voice/voice.json`.
