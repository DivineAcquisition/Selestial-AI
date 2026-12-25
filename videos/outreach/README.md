# Selestial outreach film

An 86-second film to send to one cleaning company owner at a time, through Loom. Malik talks to them in his own voice, and
their name and company are in it: on the opening frame, in every app screen, and in what he says. 1920×1080, 60 fps.

| Seconds | What happens |
| --- | --- |
| 0–8 | “Hey Jordan, it's Malik.” The first frame has the name on it, so Loom's thumbnail does too. |
| 8–20 | A customer texts for a price at 2:14, while you are on a job. By 8:47 they have found somebody else. |
| 20–28 | Selestial, its eight agents, and the owner's own office: “Good morning, Jordan.” |
| 28–46 | Sales writes the quote, you approve it, they pick a time, it is on your calendar. |
| 46–60 | A cleaner calls out. Dispatch finds cover. |
| 60–70 | You set the prices, and what waits for your okay. |
| 70–86 | “Jordan, here's my ask.” Thirty minutes, one real job. |

Each version is one entry in `prospects.js`. `general` has no name in it. `harbor-pine` is a made-up company, as a sample.

## Making one for a new prospect

1. **Record the opening and closing** in Magnific: voice “DA founder (pitch)” (My Voices, `source: mine`), model `eleven_v4`,
   stability 0.5. About 80 credits. Say “Celestial” for “Selestial”. Use this voice only for Malik's own messages.

   > [warm, friendly, conversational] Hey **Jordan**, it's Malik. I'm the founder of Celestial, and I made this one for you and
   > the team at **Harbor Pine Cleaning**. [pause 2s] [warm, conversational] So **Jordan**, here's my ask. Give me thirty
   > minutes. Bring one real job that gave you a headache this week, and I'll show you how Celestial would handle it at
   > **Harbor Pine**. [pause 1s] The link to book is right with this video. Talk soon.

   Listen to it: names are where a generated voice goes wrong. A phonetic spelling in the text usually fixes one.
2. Save it as `takes/<key>.wav`.
3. Add the entry to `prospects.js`. `cuts` are the seven lines' start and end, from Magnific's word timings or
   `ffmpeg -i takes/<key>.wav -af silencedetect=n=-38dB:d=0.18 -f null -`.
4. Sound, a look, and the film:

```bash
python3 score.py <key>                                # needs numpy scipy soundfile, and ffmpeg
node stills.mjs <key> /tmp 0 6.2 26.6 40.9 71.5 84    # needs playwright
node ../intro/render.mjs ../outreach/dist/<key>.mp4 --film ../outreach --query "?to=<key>" --audio audio/<key>/mix.wav
```

The rest of the narration is one shared take, `takes/body.wav`; its lines and their places are at the top of `score.py`.

## Not in git

This repository is public, so Malik's voice (`takes/`, `audio/`), his photo (`photos/malik.png`) and the finished films
(`dist/`) are ignored. The takes and the photo (“portrait-beanie”, background removed) are in his Magnific library. The
photo is used as it is and never animated or retouched.

## What it may say

Everything after 0:20 runs on the product's real screens, from `../vsl`, with that film's rules: no customer results, no
plan prices, and “Example with sample data” on screen while they show. The prospect's name replaces the demo company's in
those screens, so the label has to stay. The film never says that Malik recorded his screen or himself for them.
