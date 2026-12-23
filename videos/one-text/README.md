# One text

A 60-second narrated film (60 fps) in 9:16 (1080 x 1920) and 4:5 (1080 x 1350). One customer, Nora, goes from her first text to a
regular booking, and each scene is one thing Selestial does: it sends your price, follows up, books the job, lines up a cleaner,
answers her question, checks the work and offers a regular plan. The owner's limits close it. A tracker in the corner follows Nora.

The look is the one the owner approved for `../hand-it-over`. By the owner's request it says what Selestial does and never uses the
word "service", spoken or on screen.

| File | What it does |
| --- | --- |
| `film.js` | Every scene and its timing, in seconds on a 120 BPM grid. `AT` holds where each scene starts |
| `product.js` | The app's own screens, components cut out of them, and the phone. Taken from `../vsl/stage.js` |
| `style.css` | The light canvas and the product's cards, chips and messages |
| `voice.py`, `score.py` | The narration (Kokoro, voice `af_heart`); the music, effects and mix, on `../sound.py`. Writes `audio/mix.wav` |
| `stills.mjs` | Contact sheets. `--feed` for 4:5, `--safe` shades what the apps cover on 9:16 |

```sh
python score.py                                               # numpy scipy soundfile, and ffmpeg
node ../intro/render.mjs reel.mp4 --film ../one-text --reel    # 1080x1920
node ../intro/render.mjs ad.mp4 --film ../one-text --feed      # 1080x1350
```

## What is real in it

- The inbox, the price, the quote page, the calendar and Nora's record are still copies of the app (`../vsl/screens`), on its own
  fictional demo company. The other cards are drawn for the film in the product's style.
- Every step is an action in `convex/lib/permissionCatalog.ts`: `sales.reply_and_quote`, `sales.follow_up`, `sales.confirm_booking`,
  Dispatch's offers, `care.answer_question`, `quality.review_completion`, `quality.request_cleaner_evidence`,
  `retention.request_feedback` and `retention.offer_recurring_plan`. A discount past the limit always asks the owner.
- "Ready for your OK" stays: Quality recommends and a manager closes the visit.
- Hidden from the screens: the payment and cancellation notes, one heading and one label, and the calendar's unrelated warning.
  Lena's name shows on the visit only once she accepts.
- Names and records are fictional and labelled on screen. It is an example, not a customer result.

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music, effects and drawings are original to this folder.
