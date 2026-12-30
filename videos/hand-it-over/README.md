# Hand it over

A 30-second narrated film (60 fps) that sells Selestial as a service: "Don't manage it. Hand it over." One card stays on screen from
start to finish. It arrives as a cleaner's message, grows while Dispatch works on it, sits on the product's calendar, and ends as the
first finished row in a list. The owner approved its look from still frames on December 23, 2026.

| Shape | Pixels | For |
| --- | --- | --- |
| 9:16 | 1080 x 1920 | Instagram Reels, and Reels and Stories ads |
| 4:5 | 1080 x 1350 | Facebook and Instagram feed ads |

| File | What it does |
| --- | --- |
| `film.js` | Every scene and its timing, in seconds on a 120 BPM grid |
| `style.css` | The site's light canvas and the product's cards and chips, on top of `../intro/style.css` |
| `voice.py`, `score.py` | The narration (Kokoro, voice `af_heart`); the music, effects and mix, on `../sound.py`. Writes `audio/mix.wav` |
| `stills.mjs` | Contact sheets. `--feed` for 4:5, `--safe` shades what the apps cover on 9:16 |
| `../vsl/screens/` | The calendar: still copies of the running app on its demo company |

```sh
python score.py                                                    # numpy scipy soundfile, and ffmpeg
node ../intro/render.mjs reel.mp4 --film ../hand-it-over --reel     # 1080x1920
node ../intro/render.mjs ad.mp4 --film ../hand-it-over --feed       # 1080x1350
```

## Rules it follows

- "As a service" always comes with "AI agents for cleaning companies": Selestial is software, not a staffing agency.
- Every spoken line is also on screen, so it works without sound and needs no captions.
- `tidy()` hides parts of the calendar that aren't in this story. Nothing is added to the product's screen.
- Names and records are fictional and labelled on screen. No customer results. Nothing looks like a working button.
- `voice.py` spells "Selestial" as "Celestial" so the voice says it correctly.

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music and effects are original to this folder.
