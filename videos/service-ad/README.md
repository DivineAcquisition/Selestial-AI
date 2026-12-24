# Service ad: "You need the work done"

A 60-second vertical ad for the whole platform, sold as a service: you don't need another app, you need the work done. It uses the
product film's language turned upright: light paper, one violet panel that takes a new place for every scene, the app's real screens
tilted in space, and single components that break out of the panel.

| File | What it is |
| --- | --- |
| `film.js` | Every scene and its timing. Times are seconds on a 120 BPM grid. |
| `style.css` | The ads' type system over the product film's styles: Geist, as in `films/fonts/README.md`. The app's screens keep their own font. |
| `voice.py`, `score.py` | The voiceover script, and the music, effects, mix and captions (`captions.vtt`, `captions.srt`). |
| `stills.mjs`, `cover.mjs` | Contact sheets for review, and the covers. |
| `../vsl/stage.js`, `../vsl/screens/`, `../recruiter/parts.js`, `../band.py`, `../intro/render.mjs` | The camera, phones and pointer, the copies of the app, the moving violet, the music and the renderer, shared with the other films. |

```bash
python voice.py <models dir> && python score.py
node stills.mjs sheet.png 6 1 8 15 27 33 38 44 51 57
node ../intro/render.mjs reel.mp4 --film ../service-ad --reel --scale 1.33333333      # 1440x2560
ffmpeg -i reel.mp4 -vf crop=1440:1800:0:320 -c:a copy -use_editlist 0 -bf 0 feed.mp4  # the 4:5 feed cut
```

## Rules it follows

- The screens are the product film's copies of the app on its fictional demo company. "Example company, sample data" stays on screen
  with them. The six opening cards and the planning checklist are drawn for this ad, not screens.
- Claims follow `src/lib/campaign/ai-team.ts`: `COMPARE` for the opening, `CONTROL` for "You're always in charge", and `BOOKING` and
  `SETUP` for the call. It gives no prices, customer results or setup time.
- It says plainly that the team is AI, and that anything a customer or cleaner would see starts by waiting for the owner.
- Words sit inside Meta's Reels margins (14% top, 35% bottom, 6% sides), and inside the 4:5 cut. "Book a call" is text, not a button.
