# Will Cole

A vertical Reels ad (1440x2560, 60 fps) for people who have seen Selestial but haven't booked a call. It opens on one frame of Will
Cole's approved video, then the video plays: he introduces himself and says what he thinks of Selestial. The look and the timeline engine follow
`films/hand-it-off`.

## Two cuts, one timeline

| Cut | Length | Opens with |
| --- | --- | --- |
| Result | 30 s | "$16K in new monthly recurring revenue in 42 days, using Selestial" |
| Own words | 27 s | "Don't take our word for it. Take Will's." No number anywhere |

`node render.mjs result.mp4 words.mp4` makes both. They are the same from the moment his video starts, so that part is drawn once.

## The Facebook Feed variation

`feed.html` and `feed.js` are a 20.6-second version for the feed: 4:5 at 1440x1800, as
[Meta's feed guide](https://www.facebook.com/business/ads-guide/update/video/facebook-feed) recommends. It opens on Will already talking
about Selestial, has no number, and says its point in words from the first frame. `node render.mjs feed feed.mp4` makes it, without the
edit lists the guide asks to leave out; run `python score.py feed` first.

## Rules it follows

- Facts come from `CASE_STUDY` in `src/lib/campaign/ai-team.ts`. No other figure may be added without the owner's confirmation. If
  `approved` is ever set to false there, stop running this ad too.
- Will says in the video that he has worked with Malik's agency for years and started a business with Malik. The ad discloses that for as
  long as he is speaking. Keep it.
- His words are never rewritten or synthesised, and picture and sound stay in sync. The captions add "[Malik]" after "he", because
  the ad starts after the sentence that names Malik. The narrator is a separate voice.
- The footage is enlarged and lightly sharpened. Nothing about Will is changed.
- The $16K is right from the first frame, because that frame can become the thumbnail.
- It follows [Meta's Reels ad guide](https://www.facebook.com/business/ads-guide/update/video/instagram-reels): 9:16, 1440x2560, and
  14% at the top, 35% at the bottom and 6% at each side free of text and logos. `node ../safe.mjs will-cole` measures it, and adding `words`
  measures the second cut.

## Files

| File | What it does |
| --- | --- |
| `film.js`, `engine.js`, `style.css`, `index.html`, `assets.js` | The scenes, the timeline and the components |
| `footage.sh`, `audio/will/` | Cuts Will's video (Wistia `6p65esjllh`) into the frames the ad plays, which are not committed, and his two sound excerpts. Run it first |
| `times.py` | When every line is spoken, shared by the mix and the captions |
| `voice.py` | The narrator (Kokoro, voice `af_heart`), written to `audio/voice/` |
| `score.py` | Music, effects and the mix; `python score.py words` for the second cut |
| `captions.py` | `captions.js` (on-screen words), `captions.vtt`, `captions-words.vtt` |
| `stills.mjs`, `cover.mjs`, `render.mjs` | Contact sheets (`CUT=words` for the second cut), covers and the final render |

Kokoro is Apache-2.0, Geist is OFL and Phosphor is MIT. The music and effects are original to this folder.
