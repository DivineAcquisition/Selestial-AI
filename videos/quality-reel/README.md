# The Quality agent reel

A 49-second vertical reel: the owner explains the Quality agent to camera, and the graphics show what it does on the app's real screens.

He is in front of everything. His picture has two layers, the room and himself without it, so type and cards sit between them.

The cut is `cut.json`, every scene is `film.js`, and the music and captions are `score.py`. The layers, the captions and the tools are in
[`../speaker/`](../speaker/README.md), shared with [`../prospector-reel/`](../prospector-reel/README.md).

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
