# The office

A 60-second narrated explainer (60 fps) in 9:16 (1080 x 1920) and 4:5 (1080 x 1350): "You run the company. Selestial runs the office."

The owner is at the kitchen table after a day of cleaning, and messages bury them. The messages freeze, spiral into one point, and the
point draws the logo. The logo dives into the ground and an office rises where it landed, one floor for each agent. The camera follows
a glass tube from floor to floor while the work gets done. A discount past the owner's limit travels to the owner's home, and waits for
an answer. It ends inside the logo, on brand violet.

The owner chose this direction from a 17.5-second sample on December 23, 2026, and asked for a white and brand-coloured background and
a distinctive animation for the moment Selestial appears. The sample's night version is in this folder's history.

| File | What it does |
| --- | --- |
| `house.js` | The drawn parts: rooms, desks, the tube, trees, clouds and people |
| `film.js` | Every scene, the camera and all timing, in seconds on a 120 BPM grid. `f(reel, feed)` picks a value for each shape |
| `style.css` | Screens, chips, messages and type |
| `voice.py`, `score.py` | The narration (Kokoro, voice `af_heart`); the music, effects and mix, on `../sound.py`. Writes `audio/mix.wav` |
| `stills.mjs` | Contact sheets. `--feed` for 4:5, `--safe` shades what the apps cover on 9:16 |

```sh
python score.py                                                 # numpy scipy soundfile, and ffmpeg
node ../intro/render.mjs reel.mp4 --film ../the-office --reel    # 1080x1920
node ../intro/render.mjs ad.mp4 --film ../the-office --feed      # 1080x1350
# fine grain, or the pale sky shows rings; do the same for ad.mp4
ffmpeg -i reel.mp4 -vf "gradfun=1.6:18,noise=c0s=4:c0f=t+u" -c:v libx264 -crf 18 -pix_fmt yuv420p -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a copy -movflags +faststart reel-final.mp4
```

## Rules it follows

- The film says "AI agents" out loud and at the end, in line with `HERO.transparency` in `src/lib/campaign/ai-team.ts`: Selestial is
  AI software, not a staffing agency.
- Records follow `src/lib/marketing/scenarios.ts`, and every step is an action in `convex/lib/permissionCatalog.ts`. A discount past
  the limit always asks the owner. The screens on the walls are drawn for the film; they are not copies of the app.
- Names and records are fictional and labelled on screen. No customer results are shown.
- `voice.py` spells "Selestial" as "Celestial" so the voice says it correctly.

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music, effects and drawings are original to this folder.
