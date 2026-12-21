# Presenter guide

A short guide for presenting Selestial with the private demo at `demo.selestial.io`.

## Before a call or a recording (2 minutes)

1. Sign in with your presenter account. If the page says **This is a private demo**, your confirmed email is
   not on the demo's presenter list (`DEMO_PRESENTERS`, see `04-hosting.md`).
2. Open **Content Studio** (bottom of the screen; only you see it) › **Reset** › **Reset demo** › **Yes, reset the
   demo**. Wait for the fresh workspace to open (up to a minute). Reset every morning you present: the demo's
   "today" is the day it was built.
3. Studio › **Readiness**: every line should be ✓. Each ✕ says what to do.
4. For a recording: Studio › **Recording** to choose what shows, then **Record**. The studio hides; the small **Demo
   workspace** strip stays unless you hide it. Click **Show Content Studio** in the strip (or press Shift+Alt+P) to
   bring the studio back. See `05-content-studio.md`.
5. Mind the clock (Juniper's, Central time): Recruiter's emails wait outside 8 AM–9 PM (quiet hours), and the
   Quality scenario needs a visit that has not started yet, so it runs Mon–Sat 8:00–19:00 and Sun 10:00–15:00.

## What the audience sees

The real product: the sidebar, departments, agent pages, records, approvals. The company is Juniper Cleaning
Co., a fictional Austin cleaning business with 30 clients, 8 cleaners and 12 applicants, four weeks of history
and two weeks of booked visits. Every message goes to the **Outbox** tab instead of a phone or a mailbox;
payments are example records ("Demo data: simulated payment"); agents use prepared responses (the studio header says **AI: prepared responses, not a live model**). Say so if asked:
"this is our demo workspace with a fictional company; nothing here texts a real person".

## Running a scenario

Studio › **Scenes** › pick one › **Prepare**. Then for each step:

- **Outside event** (blue): press **Advance**. It makes the event happen through the same door the real world
  uses: a client's text arrives, a cleaner taps a link, a customer accepts a quote.
- **Agent** (purple): the agent is working. Show the page (**Open where this happens**), then press **Advance**;
  if the agent is not finished it says **Still working** and nothing moves.
- **You** (amber): an Owner decision, such as approving an offer. Do it in the product, as an Owner would
  (Approvals, or the page linked). Advance never does it for you; it says **Your turn** until you have.

**Restart** makes the scenario's starting records afresh, so it can be shown again in the same run.
The **Outbox** tab shows every simulated text and email, with clickable links; **Open the newest cleaner page**
shows what the cleaner sees on their phone.

## The scenarios

| Scenario | What it shows | Click order |
| --- | --- | --- |
| Sales | A new inquiry by text, an instant quote, acceptance and booking | `scenarios-sales-retention.md` |
| Recruiter | Application, interview, an Owner-approved offer, onboarding | `scenarios-recruiter-marketing.md` |
| Dispatch | A cleaner cancels the evening before; Dispatch finds cover | below |
| Care | A client asks to move a visit; it is coordinated and confirmed | `scenarios-care-quality.md` |
| Quality | Missing photos; the cleaner sends them; the review updates | `scenarios-care-quality.md` |
| Retention | A permitted follow-up after a first service; the reply leads to a next step | `scenarios-sales-retention.md` |
| Marketing | Business context to a campaign package; Owner review; manual launch | `scenarios-recruiter-marketing.md` |

### Dispatch

1. **Start scenario**: a deep clean for Olivia Hart is made for tomorrow at 1:00 PM.
2. Agent: open **Dispatch › Offers & coverage**. Dispatch offered it to the best-fit cleaner. **Advance**.
3. Outside event: the cleaner accepts from her text. **Advance**. Show the Outbox: the offer text and its link.
4. Outside event: the evening before, she says she can't come (car trouble). **Advance**.
5. Agent: Dispatch opens a coverage request with the reason and texts a backup offer with a short answer
   window. Show it in Offers & coverage. **Advance**.
6. Outside event: the backup cleaner accepts. **Advance**.
7. Agent: the visit is fully staffed again; the coverage request shows as filled. **Advance** completes it.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| **Still working** for more than a few seconds | Wait, then Advance again. Agents run in the background. |
| **Your turn** | Make the decision in the product (usually Approvals), then Advance. |
| An error on Advance | Restart the scenario. If it repeats, reset the demo. |
| A page shows an old visit or a stale "today" | Reset the demo. |
| **This demo is closed** | The backend's demo settings are inconsistent; nothing works until they are fixed (`04-hosting.md`). |
| Readiness: earlier runs still being emptied | Nothing to do: closed runs cannot act; cleanup finishes on its own. |
