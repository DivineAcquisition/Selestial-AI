# Reels with the owner to camera

He is in front of everything. His picture has two layers, the room and himself without it, so type and cards sit between them.

| File | What it is |
| --- | --- |
| `smooth.py` | Takes pauses, fillers and restarts out of a take, from a film's `plan.json`. It cuts where his pose matches best and morphs the picture across each join. |
| `edit.py` | The cut. The same frame ranges for sound and picture, from the film's `cut.json`. Writes `words.js`, `audio/voice/` and `footage/`. |
| `voice.py` | The studio finish on his voice: one level, a close-microphone tone, quiet between phrases, compressor, de-esser, limiter. |
| `speaker.js`, `style.css` | His layers, his moves, titles and captions. Most moves start on a word: `word("chargebacks")` is the second he says it. |
| `captions.py` | `captions.srt`, called by each film's `score.py`. |
| `render.mjs`, `cover.mjs`, `stills.mjs` | The reel, its cover, and contact sheets for review. |

`footage/` and `audio/` are the owner's face and voice, so they are not in the repository.

```bash
python speaker/voice.py cleaned.wav voice.wav
python speaker/smooth.py coverage-reel/plan.json recording.mp4 matte.mkv voice.wav words.json take/   # optional; edit.py then keeps all of take/
python speaker/edit.py quality-reel recording.mp4 matte.mkv voice.wav words.json   # matte: Robust Video Matting; voice: cleaned; words: faster-whisper
(cd quality-reel && python score.py) && node speaker/render.mjs quality-reel reel.mp4
```
