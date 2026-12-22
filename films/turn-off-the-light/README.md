# Turn off the light

Selestial's brand film. 78 seconds, 60 fps, narrated. It comes in two frames: 16:9, and 9:16 for
Instagram and TikTok.

At 8:52 PM one window on the street is still lit: the owner of a cleaning business is answering
texts. A cleaner can't make Thursday, a new customer wants a price, a regular wants a discount.
Selestial arrives and the street turns to day. Dispatch covers Thursday, Sales quotes and books
Friday, and at the owner's discount limit Selestial stops and asks. The next night, at 8:52 PM,
nothing is waiting, so the owner turns off the light.

Every person, price and record in it is made up, and the film says so on screen ("Example with
fictional records"). It makes no claim about customers or results.

## Files

| File | What it does |
| --- | --- |
| `cues.json` | Timing for picture and sound. Narration starts, on-screen events, length, tempo |
| `index.html`, `film.js`, `street.js`, `logo.js` | The picture. `seek(t)` draws any moment on its own |
| `cover.html` | The YouTube thumbnail and, with `?tall`, the Reel cover |
| `render.mjs` | Renders stills or the whole film with headless Chromium and ffmpeg |
| `voice.py` | The narration |
| `sound.py` | The score, effects and final mix |
| `captions.vtt` | Captions, also drawn into the 9:16 version |

To preview the picture without sound, serve this folder (`npx serve .`) and open `/?play`, or
`/?t=31.9` for one moment. Add `&tall` for the 9:16 version.

## The 9:16 version

It is laid out for a phone, not cropped: one script draws both, and `fit(wide, tall)` in `film.js` picks
the value for each. Timing and sound are the same. Words stay between y 220 and 1550 and, in the lower half,
left of x 960, because the apps put their own buttons and text outside that area. Captions are part of the
picture, so turn off the app's automatic ones. A line that is already on screen as a headline gets no caption.

## Render it again

Needs Playwright with Chromium, ffmpeg, FluidSynth with the MuseScore General SoundFont, and Python
with `numpy`, `scipy`, `mido`, `soundfile` and `kokoro-onnx`. The Kokoro model and voices come from the
[kokoro-onnx releases](https://github.com/thewh1teagle/kokoro-onnx/releases).

```sh
python voice.py kokoro.onnx voices.bin narration/
python sound.py piano-samples/ narration/ mix.wav      # see the top of sound.py for the samples
node render.mjs video frames.mkv 2 4                   # 2 = 3840x2160, 4 browsers at once
ffmpeg -i frames.mkv -i mix.wav \
  -vf "scale=1920:1080:flags=lanczos:in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv,noise=alls=2:allf=t,format=yuv420p" \
  -c:v libx264 -preset medium -crf 18 -color_primaries bt709 -color_trc bt709 -colorspace bt709 -c:a aac -b:a 320k -movflags +faststart turn-off-the-light.mp4
```

For 9:16, add `--tall` to the `render.mjs` command and use `scale=1080:1920` in the ffmpeg one.

The covers: `node render.mjs cover youtube.jpg 1.5` and `node render.mjs cover reel.jpg --tall`.

The rendered videos are not in the repository because of their size (about 42 MB at 1080p).

To change the timing, edit `cues.json` and rebuild both picture and sound. Events sit on a 96 BPM grid (one
beat is 0.625 s), so move them by whole or half beats.

## Credits

- Voice: Kokoro (Apache-2.0), a synthetic voice. No real person is being imitated.
- Piano: Salamander Grand Piano by Alexander Holm, through the `@audio-samples` packages.
- Other instruments: MuseScore General SoundFont (MIT). Percussion, effects and ambience are synthesized in `sound.py`.
- Type: Inter (SIL Open Font License, `assets/OFL.txt`).
- Agent portraits and logo: from this repository.
