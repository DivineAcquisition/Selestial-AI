# Lost jobs and lost connections: a second look

December 31, 2026. `44-stress-pass.md` read every scheduled action and found 26 places where a job that died left something stuck.
This pass read the scheduled actions no sweep starts, looking for a record left saying it is under way, and what happens when a
company's own provider account stops accepting Selestial. Everything here was tested with stand-ins. No provider was called, and
nothing ran against production.

## Four more kinds of stuck work

`convex/stuckWork.ts` looks for these every ten minutes. Tests: `convex/lostJobs.test.ts`.

| What was stuck | What people saw | Now | After that |
| --- | --- | --- | --- |
| The email inviting someone to the team | "Queued" for good; the Owner thought it went | Sent again for 12 hours, same key | Failed: "Send it again" |
| A file brought into an import | "Reading the file…" for good. **It couldn't be removed either**, so the import was stuck | Read again for an hour; no row is added twice | Failed, its half-read rows gone, and it can be removed |
| The website read during setup | Asking again answered "already being read" | Ends within half an hour | "Try again, or enter your details yourself" |
| An approved sending domain | "Creating" for good, which also blocked asking for another | Asked for once more after two hours | Failed after a day, and can be asked for again |

`convex/scheduledActions.test.ts` lists every action that is scheduled. A new one fails until someone has answered who finds it if
it dies.

## A company's own accounts

The breaker for Telnyx and Resend leaves a company's own accounts alone on purpose: one company's account says nothing about another's.
So nothing told **staff** when one stopped. The Owner had a notice for HighLevel and Quo; the runbook said there was an incident, and
there wasn't.

`company_accounts` now looks every ten minutes at HighLevel, Quo and Square. One incident for each company and account, a card on that
company's Home with the way back, and it closes by itself. Tests: `convex/companyAccounts.test.ts`.

## Ending access at Google and Intuit

Disconnecting asked the provider once to end Selestial's access, and nothing recorded a failure for Google's tools or QuickBooks. It
is now asked again after 10 minutes, 1, 6 and 24 hours while the provider isn't answering, then recorded as a security event
(`google.revoke_failed`, `mailbox.revoke_failed`, `quickbooks.revoke_failed`). Google ends access for the whole account, so nothing more
is asked once that account is connected here again.

## Fifteen more, and a paid reading that was lost (January 1, 2027)

A third pass went through every record that can say it is under way, whoever starts it. Tests: `convex/lostJobs.test.ts`,
`convex/lostChecks.test.ts`, `convex/googleSheets.test.ts`, `convex/billingCardUpdate.test.ts`, `convex/ownStripePay.test.ts`,
`convex/highlevel.test.ts`.

| What was stuck | What people saw | Now (pass in `stuckWork.ts`) |
| --- | --- | --- |
| Writing help in Inbox | "Writing…" after its credit had been given back | Ends with the credit it held: "nothing was charged. Ask again." (`writing`) |
| A test question in Knowledge | "Answering…", and a late answer could say it cost a credit | The same (`questions`) |
| An uploaded agreement | "Reading" for good | Read again for an hour, then asks for the file again (`agreements`) |
| The card form | "Preparing" or "Saving" for good | Opened again, or Stripe is read for what was saved (`cardForms`) |
| Another system's key | "Checking" for good | Asks for the key again (`connections`) |
| A read of clients | "Reading" for good | Ends and can be started again (`clientReads`) |
| A company's own Stripe | "Checking", **and contractor pay stayed blocked** | Checked again, then asks for the key (`ownStripe`) |
| A Google Sheet | "Reading now" for good | Read again, then offers Read again (`sheets`) |
| HighLevel | "Checking", **and customers' later texts were not read** | Checked again, and goes on reading (`highlevel`) |
| Quality's call reading | The same | The same (`callReading`) |
| A file for support | "Checking" for good | Checked again for an hour, then asks for it again (`attachments`) |
| A search for a number | "Searching" for good | Ends: "Search again" (`numbers`) |
| A file added to Knowledge | "Reading…" for up to about 30 hours | Read within the hour, or released with its credits (`sources`) |
| A push to a phone | Nothing: its record said "queued" for good | Ends after an hour. The notice is in the app (`phones`) |
| Ending an inbox's access at Google | "Being ended at Google" for good, also when no authorization was left to end | After two days, or at once when there was none: how to remove Selestial in the Google Account (`mailboxes`) |

**A paid reading that was lost.** Care, Sales, Recruiter, Retention and Quality pay for one reading of one thing, once. When the
job died in between, the key that stops a second charge also stopped the reading: Retention and Quality said "already read",
Care said billing was the problem, and Sales answered without the message. `openRetry` (`lib/billing/executions.ts`) opens a
numbered new one when the last ended with nothing charged, so it is read, and paid for, once. It first ends a hold that ran out
and one that was never answered, so the retry doesn't wait for the billing sweep. Test: `convex/lostReadings.test.ts`.

**Two readers at once.** A job is taken over when its claim runs out. Recruiter's and Care's ran out before Convex stops a job (ten
minutes, and Care's own five), so a slow reading could be done twice. Both now outlast the work.

**Found by the second look at this work.** A pass that reads the oldest waiting rows is only as good as what stands in front:
200 Drive files waiting their normal turn hid a stuck upload, and an uploaded agreement whose stored file was gone failed its own
ending, so fifty of them hid everyone else's. Files are now looked for by kind, and a missing stored file no longer stops the
ending. A spreadsheet that was already stuck when this is released is found too.

**The sweep itself, on a real backend.** All 47 passes were started in the same moment. On a busy backend most ran out of the one second
each has and looked for nothing until the next sweep, ten minutes later; the test runner has no such limit, so only the real one showed it
(`tests/backend/collaboration.mjs rush`). They now start a quarter of a second apart and are all done in about twelve seconds. Staff's
health checks (`convex/operations.ts` `tick`) were started the same way and are spaced too.

**A worker that stops on its own.** An agent's run goes on trying for 24 seconds when the database is busy (`agents/runtime/steady.ts`),
and then its worker stops. The run still said it was running until the 15-minute sweep. The worker now leaves word as it stops: 30
seconds later the run is over (`runtime/loop.ts` `gone`). Work an event started goes on by itself five minutes after that, as after any
interruption, and a person who asked can ask again at once. A worker that was
killed can leave no word, so that one still waits for the sweep. Test: `convex/agents/runtimeRecovery.test.ts`.

## What is still open

- If the *first* job that ends access dies, nothing asks again: the token was deleted with the connection. An inbox's card then
  says what to do at Google (above). For Google's tools and QuickBooks nobody is told.
- When a company is deleted, the asking stops once the connection's own record is gone.
- No live provider has been made to end a grant. That needs a test account at each.
- A provider that keeps a thing half done and never says so (a grant, a hosted check) is only as good as what we can ask it.
