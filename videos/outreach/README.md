# Selestial outreach film

An 84-second film to send to one cleaning company owner at a time, through Loom. Malik talks to them in his own voice, and
their name and company are in it: on the opening frame, in the example, and in what he says. 1920×1080, 60 fps.

**What it says** (Malik's direction, December 25, 2026): Selestial is not another platform to manage. It takes the work and
finishes it, and that is leverage. So the film compares who does the work, and does not tour the product's screens.

| Seconds | What happens |
| --- | --- |
| 0–10 | “Hey Jordan, it's Malik.” Everyone else's software piles up. “This isn't that.” The first frame has the name on it, so Loom's thumbnail does too. |
| 10–22 | A cleaner calls out. A typical platform sends an alert, and four things are left. Done by you: 4. |
| 22–32 | The same four things, done by Selestial. Done by you: 0. One message: covered. |
| 32–40 | “We take the work. And we finish it.” |
| 40–56 | One morning on a job, with the phone face down. Four things done, none of them by you. |
| 56–62 | A lever: the owner on one end, the office's work on the other. |
| 62–70 | Your prices, your limits. Only the real calls reach you. |
| 70–84 | “Bring me one thing you're tired of doing yourself.” Thirty minutes. |

Each version is one entry in `prospects.js`. `general` has no name in it. `harbor-pine` is a made-up company, as a sample.

## Making one for a new prospect

1. **Record the opening and closing** in Magnific: voice “DA founder (natural)” (My Voices, `source: mine`), model `eleven_v4`,
   stability 0.55, similarity 0.9. About 100 credits. Say “Celestial” for “Selestial”. Use this voice only for Malik's own messages.

   > [relaxed, natural, low steady voice, brisk conversational pace, talking to one person] Hey **Jordan**, it's Malik, founder of Celestial. You've probably been pitched plenty of
   > software for **Harbor Pine Cleaning**. [pause 1s] This isn't that. [pause 2s] [relaxed, natural, low steady voice, talking to one person] So **Jordan**, bring me
   > one thing you're tired of doing yourself at **Harbor Pine**. Give me thirty minutes, and I'll show you what it looks like
   > when it's just done. [pause 1s] The link is right with this video.

   Listen to it: names are where a generated voice goes wrong. A phonetic spelling in the text usually fixes one.
2. Save it as `takes/<key>.wav`.
3. Add the entry to `prospects.js`. `cuts` are the seven lines' start and end, from Magnific's word timings or
   `ffmpeg -i takes/<key>.wav -af silencedetect=n=-38dB:d=0.18 -f null -`.
4. Sound, a look, and the film:

```bash
python3 score.py <key>                                # needs numpy scipy soundfile, and ffmpeg
node stills.mjs <key> /tmp 0 4.6 29 31.4 58.5 82    # needs playwright
node ../intro/render.mjs ../outreach/dist/<key>.mp4 --film ../outreach --query "?to=<key>" --audio audio/<key>/mix.wav
```

The rest of the narration is one shared take, `takes/body.wav`; its lines and their places are at the top of `score.py`.

## Not in git

This repository is public, so Malik's voice (`takes/`, `audio/`), his photo (`photos/malik.png`) and the finished films
(`dist/`) are ignored. The takes and the photo (“portrait-beanie”, background removed) are in his Magnific library. The
photo is used as it is and never animated or retouched.

## What it may say

- No customer results, no plan prices, no time saved. “Example with sample data” stays on screen through the examples.
- The other side is “a typical platform”: grey, unnamed, and never a real product. Some of them automate parts of this too, so
  do not say that none of them can.
- A new company starts on “Ask me first” for anything a customer or cleaner would see (`convex/lib/permissionCatalog.ts`).
  The film shows it after the owner has turned these actions on, and says so on screen at 0:43. Keep that line.
- Hiring decisions stay with a person: the applicant is “screened”, never hired or booked for an interview.
- The staff board at 0:30, the permission card and the price are the product's own screens, from `../vsl`.
- It never says that Malik recorded his screen or himself for them.
