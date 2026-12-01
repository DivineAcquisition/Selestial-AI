# Controlled Novara pilot checklist

Novara (`novaracleaningui`) is the reference operation. This pilot runs Novara's real business workflows **in a
separate Selestial company**, against copies and controlled recipients, and never writes to, deletes from or
reconfigures the original Novara system. Nothing in this checklist was executed in this repair pass; it is the plan
for a separate, controlled release.

## Ground rules

- **Read-only toward Novara.** Data leaves Novara only as exports (CSV) or read-only connections. No Novara
  database, Stripe account, phone number, domain, Google account or inbox is reconfigured, disconnected or
  deleted. If a step would need write access to Novara, stop and get the Owner's decision.
- **Separate Selestial company** named "Novara (pilot)", on the **test backend** first, then once on production.
  Never import into an existing company.
- **Controlled recipients only.** On the test backend, `TEST_RECIPIENTS` lists only staff phones and inboxes.
  On production, the pilot company's customer contact fields are replaced with controlled addresses before any
  agent is allowed to send, or agents stay at **Ask me first** with sending paused.
- **No real money.** Stripe/Square in test mode on the test backend. On production, card payments stay off for the
  pilot company until the Owner approves a single controlled charge and refund.
- **Every step recorded** with date, commit, who ran it, and the evidence (screenshot, record id, provider
  dashboard id) in `docs/platform-review/README.md` under the phase it proves.
- **Stop conditions:** any message to a non-controlled recipient, any charge, any cross-company record, any
  placeholder (`{pay}`, `{link}`) in a sent message, or any Novara-side change. Stop, pause all agents for the pilot
  company, and record what happened.

## Before the pilot

1. Merge the repair branch after review; deploy to the **test backend** only.
2. Connect QuickBooks only through the new confirm step (P4-002), and only to a QuickBooks sandbox company.
3. Test backend has: Autumn **sandbox** key, Stripe test keys, `TEST_RECIPIENTS`, Clerk **development** instance,
   `MESSAGING_PROVIDER`/`EMAIL_PROVIDER` pointed at the sandbox or mock as decided.
4. Run `tests/e2e/auth.mjs`, `applicant-pages.mjs`, `cleaner-pages.mjs`, `trust.mjs` against the test backend; all
   pass.
5. Export from Novara (read-only): customers, properties, recurring schedules, upcoming visits, services and prices,
   cleaners. Store the files outside both repositories; they contain personal data.

## Pilot steps (test backend, then production with controlled recipients)

| # | Workflow | Steps | Pass when |
| --- | --- | --- | --- |
| 1 | Sign-up and plan | Create the pilot company; buy **Recruiter** with a test card; then **Upgrade to Operate** from Plan & Usage | One subscription in Autumn; dialog amounts equal Autumn's preview; Operate agents unlock only after Autumn reports it; any "Not on your plan" first work shows **Start this work** |
| 2 | Abandoned upgrade | Start an upgrade with no card; close the payment page | Still Recruiter; nothing charged; Recruiter keeps working |
| 3 | Migration | Guided migration (docs/migration/00-migration.md) with Novara's CSVs; review mapping, duplicates and corrections; import; **do not release** the schedule yet | Counts match the exports; imported visits are held; Dispatch does nothing with held visits; opt-outs became suppressions; no consent invented |
| 4 | Services and pricing | Compare four Novara price sources with Selestial's engine for 20 real properties | Every difference explained; the Owner approves each proposed property price |
| 5 | Release the schedule | Release one week only | Visits appear once in Schedule and Calendar; recurring series and single-visit exceptions correct across the next DST change |
| 6 | Booking | Book one visit with a deposit for a controlled customer; press **Send again** before and after paying | One reminder with a working pay link and the amount; after payment, Send again refuses with the reason; no `{pay}` anywhere |
| 7 | Agreement-only booking | Book with an agreement and no payment; send the agreement; press Send again | Refused with "Use Remind signers"; the signed document stays on the right customer, property and version |
| 8 | Care | From a controlled phone: "Please skip Tuesday's cleaning" while a Sales inquiry is open for that client | Care works it (approval first); the Sales inquiry is untouched |
| 9 | Sales | Text an inquiry from a controlled phone; pause Sales; reply; resume | Quote prepared once; the reply sent during the pause is answered once after resume |
| 10 | Recruiter | Connect a **dedicated test** hiring inbox (never Novara's); send an Indeed-style test application, a reply "I'm not interested in weekends", and a supplier "Credit application" | Applicant filed once; reply goes to a person, not a withdrawal; supplier mail not read |
| 11 | Hire to readiness | Interview → offer (Owner approves) → accept → onboarding link → required steps → Owner approves readiness | Onboarding link opens only that hire's journey; payment-only steps don't block readiness; Dispatch can consider the worker |
| 12 | Dispatch | Offer one released visit to a controlled cleaner phone; accept, check in, photos, submit, send back, resubmit, close | One offer per cleaner; states match on every screen |
| 13 | Finance | Invoice the visit; record a test payment; refund part; dispute in Stripe test mode (won) and replay an older dispute event | Amounts agree across booking, invoice, payments and reports; the dispute stays "won" |
| 14 | Texting | Production only, with Owner approval of fees: registration, one number, one text to a controlled phone, reply, STOP, HELP, START | STOP always honored; "accepted" never shown as "delivered" |
| 15 | Notifications | Set one Care action to **Act and notify me** | The Owner's email says what Care did and links to the record |
| 16 | Cancel | Cancel the pilot plan; after the period ends, text a request from a controlled phone | Access until period end; afterwards Care only records requests; agents send nothing; records exportable |
| 17 | Export and deletion | Export the pilot company's records; then staff-run deletion on the **test backend** only | Export complete; deletion honors the retention rules; Novara untouched |

## After the pilot

- Compare every pilot record with the Novara export it came from; list differences.
- Restore rehearsal: restore the test backend's backup into a **new** deployment and verify (docs/operations/05-recovery-runbook.md).
- Record the go / no-go decision, with open items, in `docs/launch/readiness.md`.
