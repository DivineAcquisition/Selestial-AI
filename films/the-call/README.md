# What happens on the call

A 25-second vertical retargeting ad (1080x1920, 60 fps, narrated) for people who looked at the calendar and didn't book. One
agenda card stays on screen while the call unfolds: what takes your time, what you'd hand off first and its rules, and what it
takes to get started. The look and the timeline engine follow `films/hand-it-off`.

## Rules it follows

- It promises only what the booking page promises: `BOOKING.session` and `BOOK_PAGE` in `src/lib/campaign/ai-team.ts`, and the
  30-minute event in `CAL_COM`. If the call's length, host or topics change, change the ad.
- It never says "you opened the calendar". That would make people feel watched, which is a poor way to ask for a call.
- Nothing looks like a working control: the card has no buttons, dates or time slots to press.
- Agents act alone only where the owner allows it, and a discount past the limit always asks first.
- Everything that has to be read sits between y 268 and y 1248, clear of Facebook's own interface.

## Files

`film.js` holds the scenes, `voice.py` the narration (Kokoro, voice `af_heart`), `score.py` the music, effects and mix, and
`captions.py` the on-screen words and `captions.vtt`. `engine.js`, `style.css` and `assets.js` are shared parts.

```sh
node stills.mjs sheet.png 4 0 8 12 17
python score.py && python captions.py
node render.mjs the-call.mp4
node cover.mjs thumbnail.jpg
```

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music and effects are original to this folder.
