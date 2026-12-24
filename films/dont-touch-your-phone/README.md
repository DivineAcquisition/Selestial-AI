# Don't touch your phone

A 30-second vertical film (1080x1920, 60 fps, narrated) for Reels, TikTok and Shorts. It sells one outcome, a covered
call-out, rather than the product.

At dinner a phone buzzes: Jo can't make Thursday's 9 AM. A hand goes for the phone and is told not to. Inside, Dispatch
checks who's free and cleared, texts Luis, who declines, then Priya, who accepts. The owner gets one message and never
leaves the table. It ends on "What's the first thing you'd hand off?"

Every person and record in it is made up, and the film says so on screen ("Example with fictional records"). It shows one
job being covered and promises nothing about others: cleaners decide, and an uncovered job goes back to the owner.

## Files

| File | What it does |
| --- | --- |
| `cues.json` | Timing for picture and sound. Narration starts, on-screen events, length, tempo |
| `index.html`, `film.js` | The picture. `seek(t)` draws any moment on its own |
| `table.js`, `town.js` | The artwork: the dinner table and hands, and the neighbourhood |
| `voice.py`, `sound.py` | The narration; the score, effects and final mix |
| `captions.vtt` | Captions, drawn into the picture except where the words are already the headline |

The type, logo, agent portraits and renderer come from `../turn-off-the-light`, whose README lists what to install and
the credits, which apply here too. To preview without sound, serve the `films` folder and open
`/dont-touch-your-phone/?play`, or `?t=15` for one moment.

## Render it again

From `films/`:

```sh
python dont-touch-your-phone/voice.py kokoro.onnx voices.bin narration/
python dont-touch-your-phone/sound.py piano-samples/ narration/ mix.wav
node turn-off-the-light/render.mjs video frames.mkv 1 4 --tall --film=dont-touch-your-phone
ffmpeg -i frames.mkv -i mix.wav \
  -vf "scale=1080:1920:flags=lanczos:in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv,noise=alls=2:allf=t,format=yuv420p" \
  -c:v libx264 -preset medium -crf 18 -color_primaries bt709 -color_trc bt709 -colorspace bt709 -c:a aac -b:a 320k -movflags +faststart dont-touch-your-phone.mp4
```

The cover is the frame at 3.5 seconds: `node turn-off-the-light/render.mjs still covers/ 3.5 --tall --film=dont-touch-your-phone`.

Events sit on a 120 BPM grid (one beat is half a second), so move them by whole or half beats.
