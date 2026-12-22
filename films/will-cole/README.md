# Will Cole

A 30-second vertical retargeting ad (1080x1920, 60 fps) for people who have seen Selestial but haven't booked a call. It shows
one still from Will Cole's approved video and plays Will's own recording over it. The look and the timeline engine follow
`films/hand-it-off`.

## Two cuts, one timeline

| Cut | Opens with | Render |
| --- | --- | --- |
| Result | "$16K in new monthly recurring revenue in 42 days, using Selestial" | `node render.mjs out.mp4` |
| Own words | "Don't take our word for it. Take Will's." No number anywhere | `node render.mjs out.mp4 --words` |

## Rules it follows

- Facts come from `CASE_STUDY` in `src/lib/campaign/ai-team.ts`. No other figure may be added without the owner's confirmation. If
  `approved` is ever set to false there, stop running this ad too.
- Will says in the video that they are a client of Malik's agency and started a business with Malik. The ad discloses that for as
  long as Will is speaking. Keep it.
- Will's words are never rewritten or synthesised. The quote starts mid-sentence, so it opens with an ellipsis. The narrator is a
  separate voice.
- The still is the frame at 11.8 s, enlarged and lightly sharpened. Nothing about Will is changed.
- The $16K is right from the first frame, because that frame can become the thumbnail.
- Everything that has to be read sits between y 268 and y 1248, clear of Facebook's own interface.

## Files

| File | What it does |
| --- | --- |
| `film.js`, `engine.js`, `style.css`, `index.html`, `assets.js` | The scenes, the timeline and the components |
| `will.jpg`, `audio/will/` | The still, and the two excerpts from Will's video (Wistia `6p65esjllh`: 0.94–4.0 s and 12.635–18.72 s) |
| `voice.py` | The narrator (Kokoro, voice `af_heart`), written to `audio/voice/` |
| `score.py` | Music, effects and the mix; `python score.py words` for the second cut |
| `captions.py` | `captions.js` (on-screen words and the waveform), `captions.vtt`, `captions-words.vtt` |
| `stills.mjs`, `cover.mjs`, `render.mjs` | Contact sheets (`CUT=words` for the second cut), covers and the final render |

Kokoro is Apache-2.0, Inter is OFL and Phosphor is MIT. The music and effects are original to this folder.
