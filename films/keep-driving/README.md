# Keep driving

A 30-second vertical film (1080x1920, 60 fps, narrated) for Reels, TikTok and Shorts. It sells one outcome: a price request
that gets answered and booked while the owner is on the road.

A message arrives mid-drive: "How much for a three-bedroom home?" Sales, Selestial's AI agent for quotes, replies with a
price built from the company's own price list, and Erin picks a time. A custom job waits for the owner. When the van parks, one
notification says Friday is booked. It ends on "What's the first thing you'd hand off?"

The look, cards, timeline engine, icons and sound palette come from the Selestial intro film (pull request 386). The road is
new: `world.js` draws it in perspective from code.

## Files

| File | What it does |
| --- | --- |
| `film.js` | Every scene and its timing, in seconds on a 120 BPM grid |
| `world.js` | The neighbourhood, the route and the van |
| `engine.js`, `style.css`, `index.html`, `assets.js` | The timeline, the components, and the icon and logo paths |
| `voice.py` | The narration (Kokoro, voice `af_heart`), written to `audio/voice/` |
| `score.py` | Music, effects and the mix, all synthesised, written to `audio/mix.wav` |
| `captions.py` | `captions.vtt`, and `captions.js`: the on-screen words, timed one by one |
| `stills.mjs`, `cover.mjs`, `render.mjs` | Contact sheets for review, the cover, and the final render |

```sh
# open index.html with #play on the address to watch it in a browser, without sound
node stills.mjs sheet.png 4 1 4.8 9.9 21.7
python score.py && python captions.py      # numpy scipy soundfile faster-whisper, and ffmpeg
node render.mjs keep-driving.mp4           # playwright and ffmpeg; --draft is faster
node cover.mjs cover.jpg
```

## Rules it follows

- Product facts and records follow `src/lib/marketing/content.ts` and `scenarios.ts`: Sales quotes from published prices, and
  custom or commercial prices always wait for the owner. Replying without approval is a setting the owner chooses.
- Every name and record is fictional and labelled as an example on screen. No customer results are shown.
- `voice.py` spells "Selestial" as "Celestial" so the voice says it correctly.

## Licences

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music, effects and drawings are original to this folder.
