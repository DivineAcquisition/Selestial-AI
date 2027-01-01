# Feed ads (December 26, 2026)

Two 60-second Facebook and Instagram ads and three four-slide carousels in one look: near-white page, violet to lavender
gradient, eight lines (one per agent), white cards with the agents' own portraits. The ad text, links and campaign settings are in
`docs/marketing/feed-ads-setup.md`.

| Folder | Ad |
|---|---|
| `callout` | "Your cleaner called out at 5:52." Ends on "Stop being the backup cleaner." |
| `missed-text` | "You missed a $4,810 text." Ends on "Be the one who replied." |
| `carousels` | a: the call-out, b: the missed text, c: the office |

**Rules:** no Selestial plan price anywhere (the Owner's decision). No drawn people: only the eight agents have faces; customers and
cleaners are names. Figures are examples and say so. What an agent does alone says it was set that way.

```bash
cd videos/feed-ads/callout && python3 voice.py <folder with the Kokoro model> && python3 score.py   # voice, then audio/mix.wav
CHROMIUM=/path/to/chrome node videos/intro/render.mjs out.mp4 --film ../feed-ads/callout --size 1080x1350   # main feed, 4:5
CHROMIUM=/path/to/chrome node videos/intro/render.mjs out.mp4 --film ../feed-ads/callout --reel             # Reels, 9:16
cd videos/feed-ads/carousels && python3 gradients.py && node render.mjs && python3 finish.py                 # 12 slides, in k/
```

`kit.js` holds the gradient, the lines, the type and the cards; each `film.js` is a timeline in seconds, set to the voice in `score.py`.
The finished videos are not in the repository (about 170 MB).
