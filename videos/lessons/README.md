# Getting-started lessons

Tutorials for owners, in the look of the films (`../intro-9pm`, `../vsl`): the real app, a camera that goes to what
matters, and a voice that explains the choice. Each lesson is one file, `lesson-<n>.mjs`: what is said, what is done
in the app, and its cards. Nothing on the screen is drawn or typed in by hand; only the pointer, the rings and the
cards are added.

| Step | Command | What it makes (in `build/<n>/`, never committed) |
|---|---|---|
| 1. Record | `node capture.mjs 01` | sharp stills of the running app after each click, key and scroll, and `ops.json` |
| 2. Speak | `node timeline.mjs 01 --say`, then `python voice.py <kokoro models> 01` | one voice file for each sentence |
| 3. Time | `node timeline.mjs 01` | the timeline, `captions.vtt`, `transcript.txt` |
| 4. Sound | `python score.py 01` | `mix.wav`: voice, quiet music, click sounds, at -16 LUFS |
| 5. Look | `node render.mjs 01 /tmp/stills --stills 5,20,60` | single frames to check |
| 6. Render | `node render.mjs 01 /tmp/01.mp4 --crf 23` | the film, 1920x1080 at 60 frames a second |
| 7. Export | `node export.mjs 01 /tmp/01.mp4 2` | `public/tutorials/<guide>/v2/` and the numbered transcript |

A new voice or one changed sentence needs steps 2 to 7, not a new recording: a sentence waits for the action it
describes, and the picture holds until the sentence is over.

**What the recorder needs.** The app on `APP` (default `http://localhost:3100`) with the local tutorial backend
(`tutorials/SETUP-SERIES.md`), and a page on `AUTH` (`/run?id=<run>`) that signs in a new fictional owner for each run.
`RUN` names the run: lesson 1 creates the company and the later ones carry on with it, so record them in order with one name.
`AFTER_CREATE` is a command run off camera once the company exists; it sets the company's plan, because billing is not
connected locally. `PLAYWRIGHT` and `CHROMIUM` point at an installed browser if the project has none.

Record with nothing else running. The local backend stops any query at one second, so a busy machine shows "This page
couldn't load" in the middle of a take. Keep a copy of the backend's data after each lesson: the next one starts there.

**Rules for a lesson**
- Start with the owner's question. End with one task in their own account.
- Say the label exactly as the screen shows it. If the label changes, record again.
- Waiting for the app takes no film time (the picture cuts), but nothing is sped up or faked.
- `hide` names what is left out of the picture: floating shortcuts (`css:` a selector) and setup-only notes (`line:` words in it). Anything else that is hidden belongs in the review notes.
- A price, count or status that is spoken must be on the screen or worked out from it.
