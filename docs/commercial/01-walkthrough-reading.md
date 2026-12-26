# AI help with a walkthrough

Two optional steps on a commercial or office walkthrough, on Operate and Expand (`commercial_estimating`). Typing the notes
and counts by hand works on every plan and is free.

| Step | What it does | Price |
| --- | --- | --- |
| Find counts | Reads the notes and up to 6 photos and suggests answers to the bid's questions | 1 credit (`walkthrough_reading`, approved by the Owner on December 26, 2026) |
| Speak your notes | Turns a recording of up to 10 minutes into words | 1 credit (`knowledge_transcription`, the existing rate) |

## What protects the bid

- **Nothing is recorded by AI.** Each suggestion shows its quote or photo and waits for someone to use, correct or set it aside.
- **Checked by code, not by the model** (`lib/commercial/walkthrough.ts`): the quote must be in the notes, with the number in it. Sizes
  come from notes only. Photos may only give counts of workstations, fixtures and bins.
- **Two answers are both shown** when the notes disagree.
- **It can't suggest** wages, prices, cleaning speeds or contract terms: they aren't among the questions.
- **Door and alarm codes** are removed from notes before they are sent, and from a transcript before it is kept. This is a pattern
  match, so the screens also ask people to leave codes out. A spoken code is still in the recording sent for transcription.

## Charging and failures

- The price is on the button before anything starts.
- The same notes and photos are read once. Asking again shows that reading, free.
- A failed, refused or stopped reading charges nothing. A sweep closes one whose worker stopped, after 15 minutes.
- A recording that doesn't upload stays on the phone to send again. It is deleted from Selestial once it is transcribed or fails.

## Turning it on

1. Set `BILLING_RATE_CARD=2026-12x` on the live backend. It is 2026-12p with this one price added. Until then the button
   says the price isn't approved, and nothing can be charged.
2. The backend's existing Anthropic and ElevenLabs keys are used. No new provider.

To turn it off, set the card back to `2026-12p`.

**The microphone.** The site's `Permissions-Policy` now allows it on `/app` pages, for this site only (`next.config.ts`). The browser still
asks each person. Every other page keeps it blocked.

## What it costs Selestial (simulated, not measured)

From the platform's cost simulator (`docs/economics/06-plan-margin-simulation.md`), with assumed use of 9,000 tokens in and 2,000 out for notes
and four photos:

| | Typical reading | Expensive reading (1 in 10) | Credits it would need for a 75% margin |
| --- | --- | --- | --- |
| As it runs today | $0.070 | $0.132 | 10 |
| With every cost-saving setting on | $0.047 | $0.079 | 6 |

At 1 credit it is a feature Selestial pays part of, like reading an applicant's file (also 1 credit, and 15 needed). A credit brings in about
$0.070 on Operate and $0.040 on early Operate. Readings are few, one or two for each bid. Measure real ones before changing the price.

Neither provider has been called live from this work: tests use stand-ins.
