# The Recruiter films

Two films about Recruiter for cleaning companies, told on the app's own screens with one made-up applicant.

- `recruiter/`: 90 seconds, 16:9, for a page or YouTube.
- `recruiter-ad/`: 60 seconds, 9:16, for Facebook and Instagram. Every spoken line is also a headline, so it works with the sound off. Everything that matters sits between y 240 and 1590, so the 4:5 feed cut is a plain crop.

## Files

| File | What it is |
| --- | --- |
| `recruiter/parts.js` | The applicant's story (apply, screen, book, offer, onboard) and the look. Both films use it. |
| `*/film.js` | The scenes and their times, on a 120 BPM grid. |
| `*/voice.py`, `../speech.py` | The script, and the voice that reads it. |
| `*/score.py`, `../band.py` | Music, effects and mix. Also writes `captions.vtt` and `captions.srt`. |
| `recruiter/thumbnail.mjs` | The 90-second film's thumbnail, for the player. |
| `recruiter/screens/` | Copies of the app's screens on demo data. Both films use them. |

`../vsl/stage.js` puts the screens on stage and `../intro/engine.js` moves them. The team line-up at the end of the 90-second film comes from `../vsl/screens`.

## Make them

```sh
cd videos/recruiter            # or videos/recruiter-ad
python voice.py <kokoro models folder>
python score.py
cd ../intro
node render.mjs recruiter.mp4 --film ../recruiter --scale 2      # 4K; add --draft for a quick look
node render.mjs ad.mp4 --film ../recruiter-ad --reel             # 1080x1920
ffmpeg -i ad.mp4 -vf crop=1080:1350:0:240 -c:v libx264 -crf 16 -preset slow -pix_fmt yuv420p -c:a copy ad-4x5.mp4
```

## What the films may say

They follow the Recruiter page (`src/lib/recruiter-offer/content.ts`): the monthly price, with messages and extra usage billed separately. Recruiter does not find applicants or post jobs, and people make every hiring decision. If the price or the page changes, the films need a new ending.

**They need one now:** Recruiter is $69 a month from December 30, 2026, and both films (and their captions) still say $49.
