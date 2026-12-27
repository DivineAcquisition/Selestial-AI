# The Quality agent reel

A 49-second vertical reel: the owner explains the Quality agent to camera, and the graphics show what it does on the app's real screens.

He is in front of everything. His picture has two layers, the room and himself without it, so type and cards sit between them.

| File | What it is |
| --- | --- |
| `edit.py` | The cut. The same frame ranges for sound and picture; only silences between sentences go. Writes `words.js`, `audio/voice/` and `footage/`. |
| `film.js`, `style.css` | Every scene. Most moves start on a word: `word("chargebacks")` is the second he says it. |
| `score.py` | Music and effects under his voice at −14 LUFS, and `captions.srt`. See `../band.py`. |
| `render.mjs`, `cover.mjs`, `stills.mjs` | The reel, its cover, and contact sheets for review. |
| `screens/`, `photos/`, `capture/` | The app's screens, drawings for the photos, and how the screens were made. |

`footage/` and `audio/` are the owner's face and voice, so they are not in the repository.

```bash
python edit.py recording.mp4 matte.mkv voice.wav words.json   # matte: Robust Video Matting; voice: cleaned; words: faster-whisper
python score.py && node render.mjs reel.mp4
```

## The screens

They are the app's own components over answers from its own backend, run on a made-up visit in a test. `capture/reelCase.test.ts.txt`
goes to `convex/` and `capture/reel.test.tsx.txt` to `src/components/app/screens/quality/` (without `.txt`) in a scratch copy; then
`capture/wrap.py` adds the stylesheet, the font and the drawings. Three tabs of the case are drawn by letting the scratch copy choose the first tab.

The visit: the crew leaves out one of three after photos, Quality asks for it, the cleaner adds it, and the next day the client says the
shower was not cleaned and wants to dispute the charge. Quality opens a case with the texts, the photos and the checklist.

## Rules it follows

- "Example company, sample data" stays on screen with the app's screens. The payments, chargebacks and empty job sites are marked "Illustration".
- It never shows a dispute being won. The case keeps the product's words: a report is not a finding, and a person decides.
- The trial's terms are the pricing page's: 7 days, for new companies, card required.
