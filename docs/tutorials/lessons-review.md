# Getting-started lessons: review notes

For Selestial staff. The customer-facing index and transcripts are in `lessons/`; how the videos are made is in
`videos/lessons/README.md`. Lessons 1 and 2 of 10, recorded December 24, 2026. **Drafts: nothing is published.**

## Where to watch them

- `/staff/tutorials`, on "Set up your company" and "Build your services and pricing": **New video to review**, then
  **Watch the draft**. Only staff see this. Owners still get version 1 of both videos, with the same words.
- Files: `public/tutorials/setup-company/v2/` and `public/tutorials/setup-services/v2/`. They are not linked for
  owners, but once this branch is deployed anyone who has a file's address can open it.
- To put one live: move its title, steps, transcript and media from `convex/lib/tutorials/lessons.ts` into the guide's
  own entry in `catalog.ts`, and remove it from the list. Don't use "Replace media version" for this: it would show the new video
  beside the old transcript and steps.

## How they were recorded

- **In the isolated local environment, not the sandbox.** sandbox.selestial.io is invitation-only and this session had no
  account there, so the company, role and plan in it could not be checked. The recording is the real application
  from this repository, on a throwaway local backend. No message, invitation or charge was made.
- One fictional company, Juniper Cleaning Co. (Austin, Central Time), created on camera in lesson 1. Lesson 2 carries on
  with the same company and its real drafts. Every price, count and status on screen came from the app.
- Pictures are taken after each real click, key and scroll. Waiting for the app is cut out: the build in lesson 1
  takes longer than the film shows, and the narration says "in a few moments".
- **Done off camera:** the company was put on the Operate plan right after it was created, because billing is not
  connected locally. An owner without a plan that includes an agent sees "Needs Operate" where the film shows "On your plan". The
  narration tells them to check.
- **Left out of the picture:** the floating shortcuts ("Your team", "Ask Selestial") and the reminder card "1 thing
  left on this draft". They sit over the price being taught.
- The time zone card's second clock (8:00) is an illustration, not a screen from the app.

## Checked in the app

| Claim | How it was checked |
|---|---|
| Setup ends with 7 drafts and 2 decisions, and Home lists the same 9 | Seen on both screens in the same run |
| The area field doesn't limit who can book; ZIP codes do | The field's own help text; ZIP codes are in Company profile |
| 3 bedrooms, 2 bathrooms: $120 + 2 × $20 + 1 × $25 = $185 | Preview and "How it adds up" |
| Base price $130 gives $195; inside the oven makes it $230 | Preview, with one line added and the first unchanged |
| Publishing the service doesn't open online booking | The publish dialog; afterwards the service card says "On a booking form that isn't published" |

For lessons 7 to 10: the Standard clean is now $195 for the example home. "First visit" adds 25% ($243.75), and every two
weeks takes 10% off. Any quote, booking or plan shown later has to agree with these.

## For you to decide

1. **Voice.** These use Kokoro, the voice of the films in `videos/`. The Owner chose ElevenLabs' Eric for tutorials
   on November 20, but that service was blocked from the session that made these. Switching needs only a new voice track and render.
2. **Music.** There is quiet music under the voice, as in the films. `tutorials/README.md` says tutorials have none. It is one
   track in `score.py` and easy to take out.
3. **Length.** These run about three and a half minutes, because each one covers a whole job and its decision. The older
   rule was 60 to 120 seconds. Owners can skip around in the player.

## Product points noticed while recording

- In one of the recording runs, the page failed with "This page couldn't load" while setup moved from preparing work to results. It
  worked after a reload and did not happen again. No error was captured, so the cause is unknown.
- The service preview says "Firm price: the customer can book this online" while the service is still a draft. The publish
  dialog says they can't book it online yet. An owner may read these as a contradiction.
