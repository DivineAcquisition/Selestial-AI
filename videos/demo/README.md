# Selestial demo film

3 minutes 44 seconds, 1920×1080 at 60 fps: what the whole platform does for an owner, told as leverage. The owner narrates. Same engine as
[`../vsl/`](../vsl/README.md), on the product's own screens.

| File | What it is |
| --- | --- |
| `act1.js` – `act4.js` | The scenes. The owner is the whole office, and leverage; a lead, a call-out, the clean, the customer; growth and hiring; the office, control, the way in. |
| `kit.js`, `style.css` | The sky, words that land on his voice, an agent's line drawn across the frame, the lever, small cards. |
| `vo.js`, `place.py` | Where each section starts and when each word is said. `w("sales", "quote")` is the second he says it, so a new voice moves the picture. |
| `score.py`, `captions.py` | The music, the effects and the mix; `captions.vtt` and `.srt`. |
| `cut2.js`, `plans.js`, `vo2.js`, `score2.py`, `captions2.*` | The second cut, 5 minutes (`?cut=2`): the same scenes told the way the Sales texting playbook talks ([`docs/agents/message-voice.md`](../../docs/agents/message-voice.md)). `cut2.js` maps each second of the first cut to this one, so `act1.js` – `act4.js` keep their times, and adds the scenes and words that are new. `plans.js` is its ending: the trial, Launch and Operate, what one job covers, and the choice. Its prices are at the top of the file and are also spoken, so a price change needs a new voice line. |
| `screens/` | Still copies of the app and of selestial.io, made with `../vsl/capture/snap.mjs` from the visual harness. |
| `thumb.html`, `stills.mjs`, `render.sh` | The thumbnail, contact sheets, and the render. |

```bash
python place.py <voice folder> <words.json> && python score.py && python captions.py
ACT=2 node stills.mjs sheet.jpg 4 53 57 61 64       # look at chosen seconds of one act
bash render.sh /tmp/demo out.mp4                    # each act with only its own screens loaded; run it again to go on after a stop
python place.py <voice folder> <words.json> 2 && python score2.py && python captions.py 2 && CUT=2 bash render.sh /tmp/demo2 out2.mp4   # the second cut
```

- The voice is an AI copy of the owner's own, made at the owner's request from the reels. `audio/` and `footage/` hold a person's voice and face, so
  they are not in the repository.
- Every screen, name and number is the product's fictional company, and the film says "Example company, sample data" while they show.
- Prospector's scene says that email sending switches on as provider approvals complete. Take that line out when it is no longer true.
- No result is claimed for a customer. The first cut says no price: only the 7-day trial, with what it needs in small print. The second says Launch at $149 and Operate at its early-user price: $249 a month for the first 12 months. Its card adds "then $349" and "First 25 companies". These must be the live prices while the film is published (`src/lib/demo/tracked-video.test.ts` checks them), and its math is the film's own $330 quote, labelled as an example before cleaner pay and supplies.
