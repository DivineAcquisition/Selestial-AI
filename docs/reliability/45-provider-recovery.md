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

## What is still open

- If the *first* job that ends access dies, nothing asks again: the token was deleted with the connection.
- When a company is deleted, the asking stops once the connection's own record is gone.
- No live provider has been made to end a grant. That needs a test account at each.
- Writing help in Inbox and a test question in Knowledge can still say they are working after a lost job. Asking again works, and
  the credit they held is given back.
