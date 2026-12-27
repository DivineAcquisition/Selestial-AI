# AI help with a walkthrough

Two optional steps on a commercial or office walkthrough, on Operate and Expand (`commercial_estimating`). Typing the notes
and counts by hand works on every plan and is free.

| Step | What it does | Price |
| --- | --- | --- |
| Find counts | Reads the notes and up to 6 photos and suggests answers to the bid's questions | 8 credits (`walkthrough_reading`, set for the Owner's 65–70% margin, December 26, 2026) |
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

1. **Deploy first.** The live backend must already have the new card. A card it doesn't know leaves every AI task without a price, and all paid AI
   work stops.
2. Set `BILLING_RATE_CARD=2026-12y` on the live backend. It is 2026-12p with this one price added.
3. Check that Chat still answers, and that a walkthrough shows "Find counts … · 8 credits".

The Owner approved turning it on (December 26, 2026). Until step 2 the button says the price isn't approved, and nothing can be charged.
The backend's existing Anthropic and ElevenLabs keys are used.

To turn it off, set the card back to `2026-12p`.

**The microphone.** The site's `Permissions-Policy` now allows it on `/app` pages, for this site only (`next.config.ts`). The browser still
asks each person. Every other page keeps it blocked.

## The price and the margin (simulated, not measured)

The Owner asked for a 65–70% margin. The cost is $0.098 a reading: the higher of the average and the 75th percentile, as the platform prices every
task (`convex/lib/billing/creditEconomics.ts`), assuming 9,000 tokens in and 2,000 out. A typical one is $0.070 and one in ten is over $0.132.
Card fees are taken off.

| Credits for a reading | Early Operate | $100 pack | Operate |
| --- | --- | --- | --- |
| 1 | −149% | −107% | −43% |
| 5 | 48% | 56% | 69% |
| 7 | 62% | 68% | 77% |
| **8** | **66%** | **71%** | **80%** |

One whole-credit price can't land in 65–70% for every kind of credit, because they sell for different amounts. 8 is the least that never falls below 65%. A test
fails if the cost assumptions, plan prices or packs change so that it does.

Starting on the balanced model (routing policy `walkthrough_reading`) is estimated to cost $0.058, and 5 credits would then give early Operate 67%.
Compare its suggestions with the advanced model's on real walkthroughs before doing that.

**Spoken notes** keep the shared transcription price of 1 credit for each 10 minutes. A full 10 minutes costs about $0.033, which leaves 13% on early Operate and
49% on Operate. Shorter notes leave more. The same price covers Company Knowledge recordings, so it isn't changed here.

Neither provider has been called live from this work: tests use stand-ins.
