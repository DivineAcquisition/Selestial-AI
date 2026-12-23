# Your office, as a service

**Rejected by the owner on December 23, 2026: it left the brand’s look. Don’t publish it.**

A 36-second narrated film (60 fps) in 9:16 and 4:5 that sells Selestial as a service rather than as software: "You don't need another
app. You need the work done." It is one camera move with no cuts. A job drops in as light and runs along a ribbon through every step
the agent takes, waits where the owner decides, and lands.

It looks and sounds unlike the other films on purpose: deep violet space, silk ribbons of light, dark glass, the logo as a solid
object, words that light up as they are spoken, and a pulsing electronic score.

| File | What it does |
| --- | --- |
| `cues.json` | When each voice line starts, for picture and sound, and the length |
| `film.js` | The camera's route, the panes of glass, the words and every event |
| `light.js` | The world: one camera for canvas and page elements, ribbons, sparks, dust and the solid logo |
| `voice.py`, `score.py` | The narration (Kokoro, voice `af_heart`); the music, effects and mix, on `../sound.py`. Writes `audio/mix.wav` |
| `captions.py` | `words.js`, each spoken word and its second, and `captions.vtt` |
| `stills.mjs` | Contact sheets and covers. `--feed` for 4:5, `--safe` shades what the apps cover on 9:16 |

```sh
# open index.html#play (or index.html?format=feed#play) to watch it in a browser, without sound
python voice.py kokoro.onnx voices.bin && python captions.py && python score.py    # numpy scipy soundfile faster-whisper, and ffmpeg
node ../intro/render.mjs reel.mp4 --film ../as-a-service --reel    # 1080x1920
node ../intro/render.mjs feed.mp4 --film ../as-a-service --feed    # 1080x1350
```

## Rules it follows

- "As a service" is the position, not a claim that people do the work. The film says "an AI agent" when the work starts and "AI agents
  for cleaning companies" at the end, in line with `HERO.transparency` in `src/lib/campaign/ai-team.ts`: AI software, not a staffing
  agency or an outsourced admin team. Keep both lines.
- "We set it up with you" is the setup help described in `src/lib/holiday/content.ts`.
- The jobs follow `src/lib/marketing/scenarios.ts`. Names and records are fictional and labelled on screen. No customer results.
- `voice.py` spells "Selestial" as "Celestial" so the voice says it correctly.

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music, effects and drawings are original to this folder.
