# Service ad: "You need the work done"

A 60-second ad for the whole platform, sold as a service: you don't need another app, you need the work done.

It comes in two layouts from one file, each with its own positions and sizes, not one cropped from the other: the 9:16 Reel
(1080x1920) and the 4:5 feed ad (1080x1350, `?format=feed`). Every scene is staged differently, and there is no panel with a headline over it:

| Seconds | Staging |
| --- | --- |
| 0–5 | A wall of apps falls away and leaves one line. |
| 5–12 | The eight agents circle the logo in depth, then line up as one list. |
| 12–17 | A split screen: the customer's side and Sales's side, with messages crossing the line. |
| 17–21 | The customer's phone spins in, with her three taps around it. |
| 21–29 | A radar narrows the cleaners down to the one who can cover, and the offer opens on that phone. |
| 29–35 | A carousel of the visit's photos on a band. The missing one drops into its place. |
| 35–40 | A hiring board in space, with applicants hopping between columns. |
| 40–47 | A deck of real decisions, approved or skipped, then a dial of the four permission levels. |
| 47–53 | A call that shrinks into a grid of tiles: your prices, your rules, your clients. |
| 53–60 | The team circles the ask. |

| File | What it is |
| --- | --- |
| `film.js` | Every scene, its timing, and both layouts: `R(reel, feed)` picks a value per format. |
| `style.css` | The ads' type system: Geist, as in `films/fonts/README.md`. The app's own pieces keep their own font. |
| `voice.py`, `score.py` | The voiceover script, and the music, effects, mix and captions. |
| `fit.mjs` | Checks at 36 moments, in both formats, that every component is whole and the Reel's words are inside Meta's margins. |
| `stills.mjs`, `cover.mjs` | Contact sheets for review, and the covers. |

```bash
python voice.py <models dir> && python score.py
node fit.mjs && node stills.mjs feed sheet.png 6 1 8 15 24 33 39
node ../intro/render.mjs reel.mp4 --film ../service-ad --reel --scale 1.33333333   # 1440x2560
node ../intro/render.mjs feed.mp4 --film ../service-ad --feed --scale 1.33333333   # 1440x1800
```

## Rules it follows

- The app's pieces (messages, price, quote, phones, photo rule, interview, decisions, permission menu, client) are cut from the product
  film's copies of the app on its fictional demo company, and "Example company, sample data" stays on screen with them. The apps, orbit,
  radar, hiring board, dial and tiles around them are drawn for this ad.
- Claims follow `src/lib/campaign/ai-team.ts`: `COMPARE`, `CONTROL`, `BOOKING` and `SETUP`. It gives no prices of ours, customer
  results or setup time. It says plainly that the team is AI, and that work waits for the owner's OK until they say otherwise.
- "Book a call" is text, not a button.
