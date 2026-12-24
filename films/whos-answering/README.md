# Who's answering?

The Facebook Feed variation of `films/hand-it-off`: 26 seconds, 4:5 at 1440x1800, 60 fps, narrated. It tells the same story with a
different opening line and as one continuous shot. Four messages arrive, four agents take them, each becomes a result, and the list
closes up to leave the one decision that is the owner's.

## Rules it follows

- [Meta's feed guide](https://www.facebook.com/business/ads-guide/update/video/facebook-feed): 4:5, 1440x1800, no edit lists.
- The point is on screen in words from the first frame, because the feed starts videos without sound.
- Every person and record is fictional and labelled as an example for as long as one is on screen.
- Agents act within the owner's rules, a discount past the limit asks first, and the hire stays with the owner.
- Nothing looks like a working button or a phone notification.
- Type follows `films/fonts/README.md`.

## Making it

```sh
node stills.mjs sheet.png 6 0 5.4 9.5 13 15.3 17.5 21
python score.py && python captions.py      # numpy scipy soundfile faster-whisper, and ffmpeg
node render.mjs whos-answering.mp4
node cover.mjs thumbnail.jpg
```

`voice.py` makes the narration (Kokoro, voice `af_heart`). Kokoro is Apache-2.0, Geist is OFL and Phosphor is MIT. The music and
effects are original to this folder.
