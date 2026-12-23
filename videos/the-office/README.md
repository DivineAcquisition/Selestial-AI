# The office (sample)

A 17.5-second sample of an explainer, 9:16 (1080 x 1920). **Not approved yet: the owner is looking at the sample first.** The line is
"You run the company. Selestial runs the office."

A tall townhouse opens like a doll's house. Inside is a cleaning company's office, one floor for each agent. A customer's text drops
down a glass tube and the camera follows it from floor to floor.

| File | What it does |
| --- | --- |
| `house.js` | The drawn parts: rooms, desks, the tube, the front |
| `film.js` | The evening, the house, the screens on the walls, the capsules and the camera |
| `voice.py`, `score.py` | The narration (Kokoro, voice `af_heart`); the music, effects and mix, on `../sound.py` |

```sh
python score.py
node ../intro/render.mjs sample.mp4 --film ../the-office --reel
```

Names and records are fictional and follow the `inquiry` scenario in `src/lib/marketing/scenarios.ts`. The full film needs an
on-screen "example" label, the words "AI agents", and the 4:5 frame.
