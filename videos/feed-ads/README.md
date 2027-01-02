# Feed ads (December 26, 2026)

Two 60-second Facebook and Instagram ads and three four-slide carousels in one look: near-white page, violet to lavender
gradient, eight lines (one per agent), white cards with the agents' own portraits. The ad text, links and campaign settings are in
`docs/marketing/feed-ads-setup.md`.

| Folder | Ad |
|---|---|
| `callout` | "Your cleaner called out at 5:52." Ends on "Stop being the backup cleaner." |
| `missed-text` | "You missed a $4,810 text." Ends on "Be the one who replied." |
| `only-two` | January 2, 2027, 40 seconds, for people who don't know Selestial. "14 things need you today. Only two really do." Ends on "Keep the two. Hand off the rest." |
| `you-looked` | January 2, 2027, 55 seconds, for people who visited and didn't start. Five objections, each one answered. Ends on "You looked. Now try it." |
| `carousels` | a: the call-out, b: the missed text, c: the office |

`only-two` is one wall of 14 cards and one camera: `DAY` in its `film.js` holds each card, the agent that takes it and the second it is done.
Twelve are actions in `convex/lib/permissionCatalog.ts`. The two left, a discount past the limit and a hiring offer, always wait for the owner.

**Rules:** no Selestial plan price anywhere (the Owner's decision, and again on January 2, 2027: the offer is the 7-day free trial).
`you-looked` says out loud that the trial is free and that our team connects the tools, so a change to either needs a new voice line.
No drawn people: only the eight agents have faces; customers and
cleaners are names. Figures are examples and say so. What an agent does alone says it was set that way.

```bash
cd videos/feed-ads/callout && python3 voice.py <folder with the Kokoro model> && python3 score.py   # voice, then audio/mix.wav
CHROMIUM=/path/to/chrome node videos/intro/render.mjs out.mp4 --film ../feed-ads/callout --size 1080x1350   # main feed, 4:5
CHROMIUM=/path/to/chrome node videos/intro/render.mjs out.mp4 --film ../feed-ads/callout --reel             # Reels, 9:16
cd videos/feed-ads/carousels && python3 gradients.py && node render.mjs && python3 finish.py                 # 12 slides, in k/
```

`kit.js` holds the gradient, the lines, the type and the cards; each `film.js` is a timeline in seconds, set to the voice in `score.py`.
The finished videos are not in the repository (about 170 MB).
