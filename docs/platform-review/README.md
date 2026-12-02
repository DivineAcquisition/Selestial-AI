# Selestial platform review

Started November 30, 2026 from `main` at `858b803`. Continued December 1, 2026 on
`claude/selestial-audit-repair-nnmz80`, which carries PR #178 (`36edbb0`) and PR #177 (`f20ed41`) reconciled with
`main` and every repair below.

This is a phased repair program, not a production-readiness certificate. A file, route, passing unit test or
historical launch checklist does not prove a live journey works. Nothing here was run against a real provider, a
real company or production.

## Evidence labels

- **Fixed (reproduced)**: a regression test failed on the code before the repair and passes after it. Every
  "Fixed" row below was checked this way by restoring the old source file and running the new test.
- **Mock verified**: automated tests with fake providers; no claim about the live provider.
- **Inspected**: source traced; behavior not exercised.
- **Confirmed, not fixed**: the defect was traced end to end in the source; the repair is outstanding.
- **Suspected**: plausible from the source; not confirmed.
- **Unreleased**: deliberately unavailable. Not a defect.
- **Needs a decision**: the code is consistent; what it should do is a product or commercial choice.
- **Blocked externally**: needs an account, key, provider sandbox or person this work could not reach.

## Phases

| Phase | Status | What closes it |
| --- | --- | --- |
| 1 — Entry and first value | **Repairs done; live checks outstanding.** Recruiter-only and Operate paths traced and fixed in code with tests. | Autumn sandbox: Recruiter purchase, upgrade proration, abandoned upgrade, cancel. Clerk dev instance: signup, verification, recovery, expired session (`tests/e2e/auth.mjs`). |
| 2 — Agents | **All confirmed defects fixed, including focused audits of Dispatch, Quality, Retention, Sales, Care, Recruiter and Calendar (P2-014…P2-061). Cleaner onboarding and records (P2-046…P2-051); interviews and cleaner follow-ups (P2-052…P2-057); the quote page and contact portal (P2-058…P2-061). Chat's tool permissions reviewed: no defect.** | Signed-in runs on a test backend. |
| 3 — Business operations | **Audited: plans, bookings, money, pricing, agreements, finance, online booking, the services catalog, expenses, subcontractors, signing and client documents (P3-002…P3-046) fixed.** | A linked customer → booking → agreement → job → invoice run on a test backend; real Stripe test cards. |
| 4 — Integrations, pay, links, data, messaging, access, client records and billing | **Sixty-seven fixes, including the QuickBooks confirmation gap, three cleaner-link security fixes (P4-009…P4-011), data-rights erasure gaps, messaging compliance (P4-019…P4-029), access control (P4-030…P4-035), conversion consent (P4-036), client records and migration (P4-037…P4-043), message billing (P4-044…P4-049), texting, Gmail and Google (P4-050…P4-055) the staff console and Chat uploads (P4-056…P4-062), and Stripe and Square payments, refunds and sweeps, and erasure of quote links (P4-063…P4-067).** P4-007 is low and left as is. QuickBooks syncs nothing yet (it only connects), so there is no sync to audit. | Sandbox runs per provider (docs/launch/release-checks.md); QuickBooks sandbox connect with the new confirm step. |
| 5 — Release | **Build and isolated smoke run; no signed-in visual review.** | Test backend + Clerk dev instance for signed-in screens at desktop and mobile; restore rehearsal; Novara pilot (novara-pilot.md). |

## Baseline (December 1, 2026)

- Branch was identical to `origin/main` (`858b803`, which already contains `17da717`). PRs #177 and #178 were
  **open and unmerged**, so neither fix was on the branch.
- PR #178 applied cleanly. Its two fixes (P1-001, P1-002) were re-checked: both regressions pass on the branch.
  Its blocker comparison used `JSON.stringify`, which depends on stored field order; replaced with a field-by-field
  comparison (`convex/activation.ts` `sameBlocker`).
- PR #177 applied cleanly beside `17da717`. The one conflict was behavioral: `17da717`'s front-to-end test expected
  `acceptOffer` to return exactly `{ status: "accepted" }`, and #177 adds the hire's onboarding link. The test now
  checks that link opens the hire's own onboarding journey (`cb1090f`).
- **Test isolation.** `tests/networkGuard.ts` replaces `fetch` in every test and fails any test that reaches the
  network, naming the code that tried. On the full suite it found exactly three tests that reached
  `POST https://oauth2.googleapis.com/token` (the call that stopped the earlier audit): background Google jobs that
  ran after the test removed its fake. They now drain first (`tests/harness.ts` `drainScheduled`). Note: this
  container's proxy authenticates `api.telnyx.com`, so an unguarded test could have made a real, authenticated
  Telnyx call; the guard prevents it.

## Findings and repairs

### Phase 1 — entry, plans and first value

| ID | Journey | Problem (owner impact) | Root cause / files | Status and evidence |
| --- | --- | --- | --- | --- |
| P1-001 | Recruiter setup → enable hiring on an existing inbox | Task kept saying "connect your inbox" | `mailbox.updated` not a wake event (`convex/lib/activation/wake.ts`) | Fixed in PR #178; regression passes |
| P1-002 | Waiting task, inbox expires | Old instruction stayed visible | Same-state blockers never rewritten (`convex/activation.ts` reevaluate) | Fixed in PR #178; regression passes |
| P1-003 | Recruiter-only first work → upgrade to Operate | The Sales/Retention/Dispatch work the Owner asked for stayed "Not on your plan… isn't part of the Recruiter plan" after a verified upgrade; Start returned the same batch, so it was stranded | `unavailable` is final; nothing re-read it; context version ignores plan (`convex/activation.ts`, `convex/lib/activation/wake.ts`) | **Fixed (reproduced).** Words follow the plan; each task shows **Start this work** and runs only when the Owner starts it (never automatically). Plan ends again → words revert, start refused. `convex/recruiterUpgrade.test.ts` |
| P1-004 | Recruiter subscriber, Plan & Usage | Listed Operate's five agents as "working for you"; the immediate prorated upgrade was labelled "Move to Operate at renewal" | UI filtered agents with Operate's column for every plan but Expand (`src/components/app/settings/billing.tsx`) | **Fixed (reproduced).** Server catalog now says which agents Recruiter includes. `settings.test.tsx` |
| P1-005 | Recruiter-only plan sends a non-recruiting message | Allowed whenever message charging was off (the documented default), and always through Gmail or Quo | The scope check lived after `if (!meteringOn()) return free` (`convex/lib/messagingBilling/ledger.ts`) | **Fixed (reproduced).** Scope decided before charging. `recruiterUpgrade.test.ts` |
| P1-006 | Any agent message refused at send time | Sales kept a refused quote as "sent" and planned follow-ups; Recruiter, Care, Retention, Quality were not told of billing refusals | Two refusal branches told only some workflows (`convex/messaging.ts`) | **Fixed.** Both branches use the existing `afterNotSent`. Covered through P1-005 and the Sales suites |
| P1-007 | Setup, Build my workspace | Changing the outcome and building again while the first batch ran never started the new outcome's work (no hiring role was ever drafted) | The running batch was recorded under the new outcome (`convex/setup.ts`, `convex/activation.ts`) | **Fixed (reproduced).** The new outcome's work is added to the running batch. `reviewSetup.test.ts` |
| P1-008 | Activation | "Add cleaners who are ready for work" and the other readiness items stayed open and went overdue after the gap was fixed | Nothing ever closed them (`convex/lib/activation/work.ts`) | **Fixed (reproduced).** A readiness check closes the items it no longer finds |
| P1-009 | Home checklist | Home kept asking the Owner to finish a booking page or hiring brief they had archived or closed | Archived and closed weren't told apart from drafts | **Fixed (reproduced)** |
| — | Upgrade proration and subscription count | Verified correct: same Autumn plan group, so the upgrade replaces Recruiter; the dialog shows Autumn's due-now and next-cycle amounts; no flat $39 subtraction anywhere in the app | `billing/autumn.config.ts` (group `selestial`), `convex/billing.ts` runIntent | **Mock verified.** The fake Autumn now prorates by time left, and the test proves the app shows the provider's number (`tests/fakeAutumn.ts`). Real Autumn proration: **blocked externally** (sandbox) |
| — | Abandoned/failed upgrade | Recruiter access kept; Operate unlocks only from Autumn's record | `storeAccount` is the only writer of `company.plan` | **Mock verified** |
| — | Duplicate company creation | One company per setup attempt (`setupKey`) | `convex/companies.ts` create | Inspected |
| — | Checkout result unknown, duplicate/out-of-order webhooks, unpaid lock and restore, cancel at period end | Existing behavior | `convex/billing.ts`, `convex/billingLock.ts` | Mock verified by existing suites (all pass). Live: **blocked externally** (Autumn sandbox, Stripe test cards; release-checks.md steps 1–5) |
| — | Signup, verification, password recovery, expired session | Clerk-managed | `src/components/app/gate.tsx` | **Blocked externally**: needs the Clerk development instance (`tests/e2e/auth.mjs`) |

Commercial rules re-read: Recruiter $39; Operate $299; Expand $499 and closed to new purchases
(`PLANS_ON_SALE = ["operate"]`); $199 early price for the first 25 companies, behind `EARLY_OFFER=on`.

Owner's decisions of December 1, 2026 (merged in PR #181, each with server-side tests):

| Decision | What the code does now | Evidence |
| --- | --- | --- |
| $199 on upgrade | A company on Recruiter alone that never paid for Operate or Expand previews and buys `operate_early` while places remain (Autumn prorates against $199) and claims a place on payment. Recruiter invoices and top-ups don't count as an earlier payment | `convex/lib/billing/earlyOffer.ts`, `convex/recruiterUpgrade.test.ts` |
| Recruiter-only records | Clients, jobs, invoices and the other full-platform records are view and export only; adding or changing them, and Google Ads, need Operate. Refused on the server (`fullPlan` on 270 mutations); disconnects, revokes and exports stay open. A notice on those pages says so, with the way to upgrade. Records made earlier stay visible | `convex/lib/builders.ts`, `convex/planScope.test.ts`, `plan-scope.test.tsx` |
| Record only | See P2-012 | `convex/recordOnly.test.ts` |

### Phase 2 — agents and handoffs

| ID | Agent | Problem (owner impact) | Root cause / files | Status and evidence |
| --- | --- | --- | --- | --- |
| P2-001 | Recruiter | "I'm not interested in weekends…" or "I found a job ad…", or the company's own quoted email under a reply, **withdrew the application or stopped all contact** with no person involved | Whole first 1,500 characters, quotes included, matched loosely (`convex/lib/recruiter/interpret.ts`) | **Fixed (reproduced end to end: Maria was withdrawn).** Quoted history ignored; only plain requests act; anything looser asks a person |
| P2-002 | Recruiter | A working cleaner or client who once applied had everyday mail read (and sent to the AI reader) as recruiting mail; "Can we resume cleanings?" / "Credit application" opened customer and supplier mail; the AI reader's "unrelated" verdict on a known applicant's email was overwritten | `convex/recruiterInbox.ts` triage/readMessage, `convex/lib/recruiter/boundary.ts` | **Fixed (reproduced)**: `recruiterBoundary.test.ts`, `recruiterInvite.test.ts` |
| P2-003 | Sales → Care | An open Sales inquiry captured **every** text from that customer; an active client's "please skip Tuesday's cleaning" never reached Care and could close the inquiry as a "no" | `convex/lib/sales/inbound.ts` | **Fixed (reproduced).** Existing clients go to Care unless Sales's own conversation is live and the text is not about their service |
| P2-004 | Care, Quality | "Act and notify me" emails planned, then marked not sent | Composer knew four agents (`convex/lib/notify/compose.ts`) | **Fixed (reproduced)** |
| P2-005 | Care | After a subscription **ended**, Care kept moving and cancelling visits (billing clears the plan, read as "no plan chosen yet") | `convex/clientCareWork.ts` recordOnly | **Fixed (reproduced: a visit was cancelled).** Shared `planEnded` rule (`convex/lib/billing/access.ts`) |
| P2-006 | Recruiter | Sending days and hours applied only when queued; a message released later went at night | `convex/messaging.ts` claim | **Fixed (reproduced)** |
| P2-007 | Sales | A reply or due reminder that met a pause was "skipped… picked up when resumed" but its key stayed taken: **never answered** | `convex/salesAgent.ts`, `convex/lib/sales/runs.ts` | **Fixed (reproduced).** Held runs restart once on resume. Additive schema fields |
| P2-008 | Recruiter | An unconfirmed job-board relay address was stored as the applicant's own email and could become the agreement signer address | `convex/lib/recruiter/intake.ts`, `agreements/store.ts` | **Fixed (reproduced)** in PR #180. Relay addresses are never the applicant's own email or a signer; the applicant is found by the relay through `applicantForSender` |
| P2-009 | Recruiter | The public apply page matched only by typed email: an Indeed applicant applying by link got a second applicant and application, unflagged | `convex/applyPublic.ts` | **Fixed (reproduced)** in PR #180. Same name for the same role asks a person instead of silently duplicating |
| P2-010 | Recruiter | "Check your email to continue" went through the reminder path: skipped for some stages, spent a reminder | `convex/applyPublic.ts` | **Fixed (reproduced)** in PR #180. Its own `application_invitation` purpose, answered at any hour because the applicant asked |
| P2-011 | Sales, Care, Dispatch via Quo | A Quo server error (5xx) on a send was retried as a temporary failure. Quo has no idempotency key, so a text Quo had already taken was **sent again** | `convex/lib/quo/send.ts` treated `outage` as retryable | **Fixed (reproduced: the fake Quo took the text, answered 500, and it went twice).** A 5xx is now handled like a lost answer: checked against Quo's own message list before anything is sent again; found means sent, absent means not sent and never resent automatically. `quo.test.ts` |
| P2-012 | Sales/Retention/Dispatch on Recruiter-only or ended plans | Rule-based work (reading, drafts, offers, tasks) still ran; only messages were refused | workers did not check plan | **Fixed** per the Owner's decision (record only, PR #181): what arrives is kept for a person and the agent takes no steps; every agent action reads as unavailable with why (`agentMayAct` in `convex/lib/authority.ts`). A company still choosing its plan is unchanged. `recordOnly.test.ts` |
| P2-013 | Care while paused | A client's text while Care was paused was stored and waited, but no person was told: a cancellation or complaint could sit unseen until someone resumed Care | `convex/lib/clientCare/intake.ts` | **Fixed (reproduced).** Serious messages (cancel, complaint, refund…) open a person task due within the hour; one standing "Clients are writing while Care is paused" task covers the rest and closes when Care resumes. `clientCare.test.ts` |
| P2-014 | Quality + Retention | One reported miss got **two correction visits** (Retention's from the customer's words, Quality's from a confirmed finding): two re-cleans booked, the crew paid twice | `convex/lib/quality/corrections.ts` never looked for Retention's own correction | **Fixed (reproduced).** Quality's scope and acceptance criteria join a correction already being arranged. `reviewQualityRetention.test.ts` C |
| P2-015 | Quality, serious cases | A question held for the customer's quiet hours still went out the next morning after the case became serious (only the Owner contacts the customer then) | The send-time check (`convex/lib/retention/outbox.ts`) looked at the link, not Quality's case | **Fixed (reproduced).** Refused at sending if Quality's case is serious or closed. E |
| P2-016 | Retention feedback | 1 star with "the bathroom and kitchen were still dirty" (box not ticked) closed as "reported no issue", a good outcome, nobody told | Only "serious" words counted as an issue (`convex/lib/retention/recovery.ts`) | **Fixed (reproduced).** At 2 stars or less the comment is the issue (a recovery case); a low rating with no words goes to a person; no recurring offer follows. B |
| P2-017 | Retention feedback | "Ask for feedback" on a visit already asked about texted the customer twice; an answer to a person's request was later closed as "no response" | The manual case (`feedback:<job>`) was unknown to feedback handling, and no duplicate check | **Fixed (reproduced).** Never asked twice about one visit; the answer closes the request that asked. A, G |
| P2-018 | Quality | A case whose only correction visit was cancelled waited forever for a verification that couldn't come | Only cases in "verifying" closed (`convex/lib/quality/workflow.ts`) | **Fixed (reproduced).** It goes back to a person to decide. F |
| P2-019 | Quality links | A cleaner's correction to their account after the case closed was accepted ("sent") and dropped | The follow-up step skipped closed cases (`convex/qualityWork.ts`) | **Fixed (reproduced).** A person gets a "New account after closing" task; the case stays closed. D |
| P2-020 | Dispatch | A confirmed cleaner was **never told** when the visit was cancelled (any path: Calendar, Care, plan skip/pause/end) or when a person took them off it: the link closed silently and the cleaner drove to the house. Open offers were withdrawn silently too | `endAssignment` only closes links; only moves and no-shows texted | **Fixed (reproduced).** "No longer assigned" / "offer no longer open" once each; an offer whose text never went, or a visit already over, is ended without a word. `reviewDispatch.test.ts` |
| P2-021 | Dispatch, quiet hours | With quiet hours applied to work texts, offer windows ran overnight while the texts waited: every cleaner was recorded as unreachable and by morning nobody was left to ask | The window started when the offer was placed (`convex/lib/dispatch/delivery.ts`) | **Fixed (reproduced).** The window runs from when the text actually goes, up to the visit's start |
| P2-022 | Dispatch, privacy | Office members saw cleaner pay word for word in the job record's texts ("Est. pay $80.00") though the crew rows hide it | `convex/dispatchViews.ts` returned bodies as stored | **Fixed (reproduced).** The amount is left out for anyone but the Owner |
| P2-023 | Dispatch, moves | A visit moved and made longer re-offered an hourly cleaner the old pay ($50 for 4 hours at $25) | `convex/lib/dispatch/reschedule.ts` reused the accepted pay | **Fixed (reproduced).** Hourly cleaners are asked at the pay for the new length |
| P2-024 | Dispatch, crews | Once one crew member checked in, a cover offer for a missing crew member could no longer be accepted: the visit ran short | Accepting required "scheduled"; covering stopped at "in progress" | **Fixed (reproduced).** An open place can be taken until the visit would end |
| P2-025 | Dispatch, replies | A cleaner's "no" could be applied to an offer she never saw if her offers changed while the text was read | Labels were positions; only the count was compared (`convex/dispatchReplies.ts`) | **Fixed (reproduced).** The visits shown are compared one by one; any change sends it to a person |
| P2-026 | Dispatch, DST | A partial-day "can't work 9 to 12" was read an hour off on the day the clocks change | Minutes added to local midnight (`convex/lib/cleaners/schedule.ts`) | **Fixed (reproduced).** Read on the clock (`atLocalMinute`) |
| P2-027 | Care | "Please cancel my cleaning" from a client with several upcoming one-time visits cancelled the earliest at once, without asking which | No visit named fell back to the first (`convex/lib/clientCare/workflows.ts`) | **Fixed (reproduced).** The client is asked which visit; nothing changes until they say. `reviewSalesCare.test.ts` |
| P2-028 | Care | One company with 50 paused requests due a check stopped **every other company's** promised updates, question reminders and re-work | The sweep read 50 rows across all companies and skipped paused ones, which stay (`convex/clientCareWork.ts`) | **Fixed (reproduced).** Each list is read past skipped rows |
| P2-029 | Care + Sales | Care skipped a visit and could not tell the client because a Sales inquiry for them was open | Care's send check deferred to any open Sales inquiry, though routing gave the message to Care | **Fixed (reproduced).** Care answers the client's own request |
| P2-030 | Sales | A prospect who said "maybe later" could not accept the quote the page still showed as open | Deferred could not move to booking pending | **Fixed (reproduced)** |
| P2-031 | Sales | The reminder about booking details after a quote was accepted was always stopped as "details arrived": the deal stalled | Missing-info reminders allowed only while new or qualifying | **Fixed (reproduced)** |
| P2-032 | Sales → Care (email) | An existing client's emailed "please cancel my cleaning" (a reply to Sales' email) closed the inquiry as lost and never reached Care | The P2-003 rule existed only for texts | **Fixed (reproduced).** Same rule for email, into Care's intake |
| P2-033 | Care, privacy | A contact limited to one property was given another property's invoice and pay link | Invoices were not filtered by the contact's properties | **Fixed (reproduced).** `clientCare.test.ts` |
| P2-034 | Recruiter, privacy | Office members saw hire pay on the applicant page (hidden on the offers board and onboarding queue) | `convex/applications.ts` returned the raw records | **Fixed (reproduced).** `reviewRecruiter.test.ts` |
| P2-035 | Recruiter | An interview reminder held for quiet hours went out for a time the applicant had cancelled, and said "tomorrow" on the day | No send-time check of the interview; relative words fixed at writing | **Fixed (reproduced).** Checked against the interview when it goes; the day is named |
| P2-036 | Recruiter | A withdrawn offer waiting for sending hours was still emailed; a second offer reused the first link and its old expiry, so it read "expired" | Withdrawing left the link open | **Fixed (reproduced).** The offer link closes with it |
| P2-037 | Recruiter | Pausing a role stopped reminders for interviews already booked | The "role not open" check came first | **Fixed (reproduced)** |
| P2-038 | Recruiter | A contractor role edited to employee kept its 45% share and offered it to an employee | Editing a role didn't check its approved pay | **Fixed (reproduced).** Pay that no longer fits is cleared for the Owner to approve again |
| P2-039 | Recruiter | A hire who withdrew after accepting kept getting onboarding reminders | Withdrawal never touched the onboarding hand-off | **Fixed (reproduced).** Onboarding stops; a person decides the worker record (ending is a personnel decision) |
| P2-040 | Dispatch, double-booking | Once a cleaner had 500 accepted visits (about six months at three a day), the overlap check stopped seeing their current ones: Dispatch, a person and the cleaner could book two homes at once | The oldest 500 assignments were read, and a finished visit's stays accepted (`convex/lib/dispatch/facts.ts`) | **Fixed (reproduced).** Read by the visit's start, around the visit being offered (new index on assignments, additive). `reviewCalendar.test.ts` |
| P2-041 | Dispatch, Calendar | A cleaner booked into a Calendar training or inspection was offered, and could accept, a visit at the same time | Dispatch never read Calendar's events (Calendar checked the reverse) | **Fixed (reproduced).** Calendar events hold in offers, Dispatch's choices and acceptance |
| P2-042 | Dispatch, acceptance | An offer accepted after the cleaner said they can't work that day was confirmed | Acceptance re-read time off but not dates they can't work | **Fixed (reproduced)** |
| P2-043 | Dispatch, crews | Lowering a visit's crew size left the extra offers open: the cleaner wasn't told, their time stayed held, and accepting was refused | Only taking the last place withdrew the other offers | **Fixed (reproduced).** Fewer places with all taken withdraws them and tells the cleaner |
| P2-044 | Calendar | A meeting on day 25 of a member's 30-day leave saved with no conflict | Conflicts looked back 15 days; unavailable time runs up to 31 | **Fixed (reproduced).** Looks back 32 days and reads every event in it |
| P2-045 | Availability | A visit ending at midnight was refused for a cleaner whose hours run until midnight | An end of 00:00 the next day was read as another day | **Fixed (reproduced)** |
| P2-046 | Cleaners, onboarding | A cleaner added from Operations › "Add a cleaner" got no onboarding checklist (no agreement, contact, guides or W-9) and could be offered work at once; the duplicate check was skipped too | The form used `cleaners.create`, not the documented `workforce.add` | **Fixed (reproduced).** The form adds workers through `workforce.add`. `src/components/app/screens/new-cleaner.test.tsx` |
| P2-047 | Cleaners, relationships | Engaging a subcontractor's worker directly (or an employee as a contractor) added none of the new relationship's requirements: no agreement, pay or tax setup | `changeEngagementType` never applied the checklist | **Fixed (reproduced).** The new relationship's checklist applies. `reviewWorkforce.test.ts` |
| P2-048 | Personnel, Dispatch | A suspended, paused or ended cleaner's open offers stayed open: the visit waited out the whole offer window for an answer that couldn't come | Offers were only counted | **Fixed (reproduced).** Withdrawn, the cleaner told, and the visit goes back to Dispatch |
| P2-049 | Cleaner portal | A date marked unavailable, or weekly hours changed, over an accepted visit told nobody (time away did) | No task was opened | **Fixed (reproduced).** The office gets the same task as for time away |
| P2-050 | Personnel, data rights | "Remove personal details" and erasure left the verified phone number on the record, and the payout handle after "Remove personal details" | Only some fields were cleared | **Fixed (reproduced)** |
| P2-051 | Cleaner portal, requirements | Training valid for a year, completed in the portal, never expired | Portal steps set no expiry | **Fixed (reproduced).** The requirement's validity applies, as when the office accepts it |
| P2-052 | Recruiter, interviews | A confirmation held for quiet hours still went for a time the applicant had cancelled meanwhile, and said "tomorrow" on the day | Only reminders were checked when they went (P2-035); the day was fixed when written | **Fixed (reproduced).** Confirmations are checked against the interview when they go, and name the day. `reviewHiring.test.ts` |
| P2-053 | Recruiter, interviews | Applicants were offered, and could book, a time the interviewer had marked themselves away for in Calendar | Only Google busy blocks were read (`convex/lib/recruiter/interviews.ts`) | **Fixed (reproduced).** Calendar time away hides the slot and refuses it, as for Dispatch (P2-041) |
| P2-054 | Recruiter, interviews | When the company cancelled a confirmed interview time, the applicant was never told, and the next action said the applicant had cancelled | Cancelling sent nothing | **Fixed (reproduced).** The applicant is emailed and asked to choose another time; the next action says who cancelled |
| P2-055 | Cleaner follow-ups | An onboarding reminder the Owner approved, which then had to wait (another message had just gone), stayed "awaiting approval" forever: never sent, nobody asked | The wait left its status; the sweep runs only scheduled ones | **Fixed (reproduced).** It goes back on the schedule as approved and goes after the window. Additive schema field |
| P2-056 | Cleaner follow-ups | A cleaner who answered "stop" to a check-in still got "confirm your hours" texts | Only the idle check-in respected the answer | **Fixed (reproduced)** |
| P2-057 | Requirements, security | Another company's stored file (a W-9) could be attached to a requirement by its id and read back | Any existing storage id was taken (`convex/requirements.ts`) | **Fixed (reproduced).** The fresh-upload check (P3-022) |
| P2-058 | Sales, quote page | A question asked on the quote page after the deal was won or lost reached nobody, though the page said the company would reply | Won and lost deals start no Sales run and aren't listed as unanswered | **Fixed (reproduced).** A person gets a task with the question. `reviewClientPages.test.ts` |
| P2-059 | Sales, quote page | With 24 hours' notice, times 18 hours away were offered and could be accepted | Notice was applied as a first date, then checked against now | **Fixed (reproduced).** Times start at least the notice from now, offered and chosen |
| P2-060 | Sales, quote page | After the Owner cancelled the booking, the page kept saying the time was held, offered no times and refused a new choice | Any linked booking counted, cancelled included | **Fixed (reproduced).** The page says it was cancelled and offers times again |
| P2-061 | Subcontractor contact portal, privacy | Saying a worker will be away showed the contact the clients' full names on the clashing jobs | The office's labels were returned | **Fixed (reproduced).** The contact sees service, day and time; the office task keeps the names |
| — | Marketing | Agent **unreleased** (`RELEASED.marketing = false`), Chat tools blocked. Google Ads campaign drafting/activation is a separate Owner-run Google integration (two Owner approvals before spend); Operate and above since PR #181 | `convex/googleAds.ts` | Unreleased (not a defect) |

Inbound ownership after these fixes: STOP/HELP/START → compliance; unknown number or prospect → Sales; known client →
Care (Sales only during its own live conversation and not about existing service); cleaner → Dispatch reading plus a
person; one agent drafts per message. Offers and declines remain human decisions (offer permission capped at
Propose; automatic decline only for a published fixed requirement and only if the Owner raises it).

### Phase 3 — business operations

| ID | Journey | Problem | Root cause / files | Status and evidence |
| --- | --- | --- | --- | --- |
| P3-001 | Booking "Send again" | **Reproduced:** an agreement-only booking's reminder reached the customer as "Complete it here: {pay}". A paid or confirmed booking was asked to "complete" again; a voided invoice was queued and then silently dropped | — | **Fixed (reproduced)** `convex/bookings.ts` resend; `convex/bookingResend.test.ts` covers payment due, no payment, agreement-only, paid, cancelled, voided invoice, other company |
| P3-002 | Public booking page | After Stripe confirmed the deposit, opening the link again and pressing Pay started a **second charge** for it, and the booking stopped confirming | `convex/lib/booking/payments.ts` never checked what was already received | **Fixed (reproduced).** A received or processing payment is never asked for again. `reviewOperations.test.ts` |
| P3-003 | Bookings | A refunded deposit still confirmed the booking (and created the visit); a pay-in-full booking with a credit could never confirm | `paidUpFront` compared gross payments with the total (`convex/lib/sales/invoices.ts`) | **Fixed (reproduced).** Refunds don't count as kept; credits lower what is owed |
| P3-004 | Recurring plans | From month 37 a plan stayed active and booked nothing | The schedule was read from the plan's first day, capped at 36 months (`convex/lib/clients/plans.ts`) | **Fixed (reproduced).** Read from a start near the day asked, on the plan's own days |
| P3-005 | Recurring plans | A series change before the first visit re-booked it at the regular price and length | Cancelled visits counted as "had a visit" | **Fixed (reproduced)** |
| P3-006 | Recurring plans, property prices | A property's own price with an end date (a spring offer) kept pricing the plan's visits after it ended | The plan's price was fixed from its first day | **Fixed (reproduced).** Days after that end are priced as any visit would be |
| P3-007 | Recurring plans | A visit the client cancelled one-off (Calendar, Care) came back as booked after a pause and resume, or a series change: a crew would be sent to a client who cancelled | A cancelled, unskipped day read as free | **Fixed (reproduced).** The plan remembers the day as skipped |
| P3-008 | Recurring plans, Calendar | Changing the whole series' time from Calendar moved a Tuesday client to Monday (it passes today as the first day) | The series restarted on the day of any change (`convex/servicePlans.ts`) | **Fixed (reproduced).** Only a new cadence restarts the series; skipped days stay skipped |
| P3-009 | Pricing engine | A monthly package's promotion could take more off than the service's discount limit | The cap was applied to other discounts but not to a package's promotion (`convex/lib/services/engine.ts`) | **Fixed (reproduced).** Capped, with a "discount capped" note. `reviewPricing.test.ts` |
| P3-010 | Pricing engine | Rounding could take a per-visit job below the service's minimum charge | Rounding ran after the minimum | **Fixed (reproduced).** Rounds up to the minimum instead |
| P3-011 | Importing prices | Choosing "per sq ft" for a row whose unit was unclear turned the price shown into a price a thousand times off | The method changed but the stored amount kept the old unit (`convex/servicesImports.ts`) | **Fixed (reproduced).** The amount is converted with the method |
| P3-012 | Proposals → agreements | The agreement prepared from an accepted proposal left out the one-time initial charge, and wrote the monthly estimate as a fixed monthly bill though every visit is invoiced as done | `convex/proposals.ts` prepareAgreement | **Fixed (reproduced).** Each site lists the initial charge once and the monthly figure as an estimate |
| P3-013 | Sales agent bookings | A recurring series could be booked at a per-visit price the customer never accepted (only the first visit's price was compared) | `convex/bookings.ts` | **Fixed (reproduced).** Either price changed → a person reviews it, as the documented rule says |
| P3-014 | Sales agent bookings | A deposit the Playbook asked for after the customer accepted was added to their booking | The booking re-read the current deposit rule (`convex/lib/sales/actions.ts`) | **Fixed (reproduced).** The terms frozen with the accepted quote are used |
| P3-015 | Sales agent bookings | A monthly series starting on the 29th to 31st was moved to the 28th: the visit the customer chose and was told was booked was never created | The cadence capped the day at 28 (`convex/lib/sales/agentQuotes.ts`) | **Fixed (reproduced).** The chosen day; shorter months use their last day, as the workspace cadence already does |
| P3-016 | Sales agent quotes | A new customer's one-time clean was quoted below what the company's own booking form charges (the first-clean reset was left out) | One-time drafts were always priced as a repeat visit (`convex/lib/sales/pricing.ts`) | **Fixed (reproduced).** A new customer's one-time visit uses the first-clean price; one-time drafts in the workspace show a Regular / First-clean choice |
| P3-017 | Agreements, hosted signing | "Remind signers" told the Owner reminders went; nothing was sent | The hosted service's reminder did nothing (`convex/lib/agreements/signing.ts`) | **Fixed (reproduced).** Each waiting signer gets a reminder email with their own link. `reviewAgreements.test.ts` |
| P3-018 | Agreements | An agreement whose request expired, was withdrawn, declined or not delivered couldn't be sent again without editing its text and approving it again | Sending needed the "approved" state, which only a replacement restored | **Fixed (reproduced).** The approved version can be sent again as it is |
| P3-019 | Agreements, renewals | A signed replacement never marked the original superseded: both stayed in force, and the replaced one kept asking for a renewal decision | Nothing set it | **Fixed (reproduced).** A signed replacement supersedes the original and closes its end-of-term task; an amendment leaves it standing (additive field `agreements.amendmentKind`) |
| P3-020 | Agreements, signing provider | Withdrawing while the request was being handed to the provider left it live there: the client could still sign | The provider's late answer was dropped | **Fixed (reproduced).** Its id is kept and the provider is told to stop |
| P3-021 | Agreements, hosted signing | An agreement with no linked customer (a new client, a vendor agreement) said "Sent" and nobody received a link | Links were emailed only through a customer record | **Fixed (reproduced).** Each signer is emailed at their own address |
| P3-022 | Agreement uploads, security | A member could register another company's stored file by its id (a signed contract), read it, and leave it to be deleted with unfiled uploads | Only agreement files were checked | **Fixed (reproduced).** Only a file uploaded in the last two hours that no record keeps (shared check in `convex/lib/uploads.ts`, three additive indexes) |
| P3-023 | Finance, card payments | A card payment that completed as the Owner voided the invoice stayed on the void invoice, unseen: no finding, and the client's Billing tab left it out | Voiding allowed a started checkout; findings and the tab skipped void invoices | **Fixed (reproduced).** A finding names money received on a void invoice so it can be refunded; the tab counts it. `reviewFinance.test.ts` |
| P3-024 | Finance, statements | A voided invoice that carried a credit showed the customer as owed money (−$40; −$240 after a full refund with a credit) | The void reversed the whole total while the credits still counted (`convex/finance.ts`) | **Fixed (reproduced).** A void writes off what was still charged |
| P3-025 | Finance, messages | A deposit invoice's message said "The rest ($160.00)" when $120 was owed after a $40 credit | Total less the deposit, ignoring credits and payments (`lib/finance/templates.ts`) | **Fixed (reproduced)** |
| P3-026 | Client Billing tab | A visit voided and re-invoiced, or billed on a monthly plan invoice, showed as "not invoiced" | The oldest invoice for the visit was read (`convex/clientBilling.ts`) | **Fixed (reproduced).** The same rule as Finance |
| P3-027 | Finance, monthly invoices | A visit taken off a monthly draft could never be invoiced: Finance treated it as billed | `saveDraft` never updated the visits the invoice covers | **Fixed (reproduced).** Monthly invoices record which line bills which visit (additive field `invoices.coveredLines`); a removed line frees its visit |
| P3-028 | Expenses, statement import | Two identical charges on a statement both tied to the one receipt already added; the second purchase was lost | Each row matched on its own (`convex/expenses.ts`) | **Fixed (reproduced).** One expense per statement row |
| P3-029 | Expenses, receipt reading | A receipt read with a date in the future (2072) was filed by a rule without review | No date check on read dates | **Fixed (reproduced).** A future date is unclear and waits for a person |
| P3-030 | Expenses | A save could strip a recorded expense of its amount or date, dropping it from every total unseen | No check on recorded expenses | **Fixed (reproduced).** Refused; void it instead |
| P3-031 | Online booking | A booking page published before a move to the Recruiter plan kept booking visits | Only "no plan at all" was refused | **Fixed (reproduced).** Booking pages need the full plan, as publishing does. `reviewIntake.test.ts` |
| P3-032 | Online booking, requests | A request from a session already open still went through after the page was unpublished or the company suspended (customer, property, staff task) | `sendRequest` skipped the eligibility check confirming uses | **Fixed (reproduced)** |
| P3-033 | Online booking, holds | A bigger home chosen after a time was held kept the hold at the old length: a second customer was booked into the same cleaner's time | `setHome` changed the length without touching the hold | **Fixed (reproduced).** The time is held again at the new length when it fits, otherwise let go |
| P3-034 | Services, archive | The archive review warned about nothing: recurring plans and live booking forms on the service stopped quietly | Fixed wording (`convex/services.ts`) | **Fixed (reproduced).** It names the plans and the live forms. `reviewServices.test.ts` |
| P3-035 | Recurring plans | A plan whose service was archived stopped booking visits with nobody told | The booking run dropped the message (`convex/lib/clients/plans.ts`) | **Fixed (reproduced).** One task asks a person to restore, move or end the plan |
| P3-036 | Property prices, plans | A property price the Owner ended early kept pricing the plan's new visits | Only a price's own end date was noticed | **Fixed (reproduced).** Days after it ended pay as any visit would |
| P3-037 | Services, archive | A scheduled or pending price update brought an archived service back to life, skipping the restore review | Archiving closed only archive and restore changes; publishing always set "active" | **Fixed (reproduced).** Archiving closes pending updates, and a published version of an archived service stays archived |
| P3-038 | Services, checklists | Publishing a service replaced the checklist of another service with the same name (a home and a rental "Deep clean") | Checklists were filed by name | **Fixed (reproduced).** A published service's checklist is filed under the service; the newer of it and a by-name checklist applies |
| P3-039 | Booking pages | A new page named "Texts" or "Legal" got an address the public site keeps for its own pages | Creating and duplicating skipped the reserved list | **Fixed (reproduced)** |
| P3-040 | Expenses, security | Another company's stored file (a signed contract) became a receipt by its id and was readable; a file of theirs of the wrong type was deleted | `addReceipts` skipped the fresh-upload check (`convex/expenses.ts`) | **Fixed (reproduced).** The fresh-upload check (P3-022). `reviewMoney.test.ts` |
| P3-041 | Expenses, statement import | Two identical purchases already recorded: the statement's second row was added again as a third expense | Only the first matching expense was considered | **Fixed (reproduced).** Each row is tied to its own expense |
| P3-042 | Expenses, receipt reading | A receipt misread as $125,000 was filed by a rule | No limit on a read amount | **Fixed (reproduced).** Over $100,000 (what a person can enter) waits for the Owner |
| P3-043 | Subcontractors | A company whose relationship ended couldn't be added again, though the refusal said to add it again | Ended records counted as duplicates | **Fixed (reproduced).** `reviewHiring.test.ts` |
| P3-044 | Agreements, signing | The signing email gave the expiry date in UTC: "expires March 16" for a link that expired the evening of the 15th | Dates formatted without the company's time zone (also the proposal email) | **Fixed (reproduced).** `reviewClientPages.test.ts` |
| P3-045 | Agreements, signing | Two signers sharing an email address: one link for both, so the agreement could never be fully signed | Signers are known by their address throughout signing | **Fixed (reproduced).** Sending is refused until each signer has their own address, with the reason |
| P3-046 | Client documents | "Prices visits were booked at" showed the engine's price, not the approved changed price the visit was booked and invoiced at | The quote's total came first | **Fixed (reproduced).** The visit's price comes first; a changed price reads as a person's |
| — | Invoice maths, manual payments, refunds, voids, pay links, late provider events, cancellation, booking-page locks after payment, proposals, agreements' signed versions, plan DST times, skip/pause/end | Read and exercised by the audit | — | Verified correct |

### Phase 4 — integrations and communications

| ID | Integration | Problem | Status and evidence |
| --- | --- | --- | --- |
| P4-001 | Gmail / Google | Disconnecting company A's inbox **revoked the Google grant company B's Drive/Calendar used** on the same account | **Fixed (reproduced)** `convex/lib/inbox/mailboxes.ts` |
| P4-002 | QuickBooks | The OAuth callback connected directly, with no signed-in confirmation (Google, Gmail and Square all park and confirm). A forwarded consent link completed by someone else attached their QuickBooks company to the Owner's | **Fixed (reproduced).** Intuit's answer is parked sealed for 15 minutes; only the member who started, still an active Owner, confirms it on the QuickBooks screen ("Connect this company" / "Not this company"); unconfirmed answers are revoked at Intuit. `convex/quickbooks.ts`, `quickbooks-setup.tsx`, `quickbooks.test.ts`. Deploy note: during the minutes between backend and site deploys, a connect started on the old site lands on a page that doesn't show the confirm step; the Owner starts again |
| P4-003 | Stripe Connect | A late dispute event moved a won/lost dispute back to under review | **Fixed (reproduced)** `convex/financeStripe.ts` |
| P4-004 | Texting | An Owner could claim a number Selestial set up for another company and receive its customers' texts | **Fixed (reproduced)** `convex/compliance.ts` |
| P4-005 | Resend inbound | A received email was lost on a temporary failure (webhook already answered, no retry) | **Fixed (reproduced)** bounded retries, `convex/salesInbound.ts` |
| P4-006 | Square | Disconnecting revoked Square's grant for the merchant even when another company still used that merchant (it re-checked use only when the disconnect began, not at the revoke), and a failure closing open payment attempts skipped forgetting the tokens | **Fixed (reproduced).** Use is re-checked right before the revoke; tokens are forgotten whatever happens to the attempts. `convex/financeSquarePay.ts`, `financeSquare.test.ts` |
| P4-007 | Autumn auto top-up | Credits the event's quantity; repeat check only with an invoice id | Confirmed by reading, low (signed events only); left as is |
| P4-008 | Google Business Profile | Push and sweep read at most 2,000 resource rows across all companies: past that, reviews and posts were silently skipped | **Fixed (P5-002 below)** |
| P4-009 | Cleaner portal, security | The five-try limit on one-time codes never applied (the count was undone with the error), so codes could be guessed without limit; same for phone verification | **Fixed (reproduced).** A wrong code is answered, not thrown, so the count stands; the screens show the message. `reviewPayLinks.test.ts` |
| P4-010 | Cleaner portal, security | A code's 30-minute pay unlock never expired: the server trusted the time the page sent (pay, payout handle, legal name, last 4 of tax ID) | **Fixed (reproduced).** Read on the server's clock too |
| P4-011 | Cleaner links, security | After a job link was reissued (a lost phone), tapping Accept on the old offer text handed out the new job link | **Fixed (reproduced).** Same rule as the offer page |
| P4-012 | Team Pay | At a busy company the newest completed jobs got no earning for weeks (oldest first, 300/500 cap) | **Fixed (reproduced).** Sweep pages through all; refresh reads newest first |
| P4-013 | Team Pay | A visit cancelled after the cleaner checked in left nothing to review | **Fixed (reproduced).** It is worked out and flagged for the Owner |
| P4-014 | Team Pay | A pay change approved after a visit was applied to that visit ("jobs already offered keep the pay they stated") | **Fixed (reproduced).** The pay in effect when the visit was done, from the pay history |
| P4-015 | Team Pay | A cover cleaner who accepted after the visit started and never checked in was paid as if they worked | **Fixed (reproduced).** Flagged for review |
| P4-016 | Team Pay, DST | In the first hour of the day the clocks go back, "today" was refused as a future date, and "paid this month" started an hour late | **Fixed (reproduced).** True local day starts |
| P4-017 | Team Pay | The same job listed twice in one payment was recorded at twice the amount | **Fixed (reproduced).** Refused |
| P4-018 | Team Pay | A tip that came while a payment was under way was marked paid with the next payment without being in it | **Fixed (reproduced).** Cancelling a payment works the earning out again; a changed total goes back for approval |
| P4-019 | Company deletion | A customer's own erasure request about the company (or an unverified request) could start deleting the whole company | **Fixed (reproduced).** Only a privacy deletion request from the company itself, with how the requester was verified recorded. `reviewData.test.ts` |
| P4-020 | Data rights, customers | Erasing a customer left her texts and phone number in the Inbox and in messages sent to her | **Fixed (reproduced).** Inbox texts blanked and the conversation's number removed (unless another client or cleaner shares it); sent messages lose body and address |
| P4-021 | Data rights, customers | A follow-up the office scheduled before the erasure still went | **Fixed (reproduced).** Queued and held messages are stopped |
| P4-022 | Data rights, cleaners | Erasing a cleaner kept how she is paid, the documents she uploaded and her portal link | **Fixed (reproduced).** Payout details and documents removed, links revoked; tax records are kept, as the law requires |
| P4-023 | Support access | A View-mode support session showed customers' own texts before content was revealed with a reason | **Fixed (reproduced).** Inbound text bodies are redacted like other content |
| P4-024 | Imports | A failing migration row left a half-made property, and correcting the row made a duplicate | **Fixed (reproduced).** The row's checks all run before anything is written |
| P4-025 | Sending hours | A marketing text could go at night because the person had texted the company earlier (the reply allowance) | **Fixed (reproduced).** The allowance is for answers, never marketing |
| P4-026 | Member text quiet hours | Equal start and end times were saved and read as a 24-hour hold | **Fixed (reproduced).** Refused when saved; read as no window |
| P4-027 | Member texts | A held notice went to a member who had been removed, or who turned that category off, while it waited | **Fixed (reproduced).** Re-checked when it is sent. Additive field `platformMessages.recheck` |
| P4-028 | Approval reminders | The hourly reminder for an Owner-only approval went to Managers who could not decide it | **Fixed (reproduced).** Reminders use the first notice's routing |
| P4-029 | Marketing email | A Retention return offer (marketing email) had no way to unsubscribe | **Fixed (reproduced).** A working unsubscribe link is added; without `ACTION_LINK_SECRET` on the backend (already needed for booking-recovery emails and action links) a marketing email is not sent and says why |
| P4-030 | Event log, access | Office and Managers could read Finance amounts (invoices, payments, refunds, expenses) and cleaner pay from the raw activity log (`events.recent` and `events.forSubject` returned event data unfiltered) | **Fixed (reproduced).** Money fields are removed for anyone but the Owner. `reviewAccess.test.ts` |
| P4-031 | Jobs, access | Office and Managers saw each cleaner's pay on the job record and its detail panel (`jobs.get` and `details.get` returned it; the cleaner's record and Dispatch hid it) | **Fixed (reproduced).** Owner only; the panel leaves it out |
| P4-032 | Sales, approvals | A Manager sent a draft the Owner kept for Owners only by deciding it on the Sales page (the queue refused) (the Sales page never checked the routing) | **Fixed (reproduced).** Same routing as the queue |
| P4-033 | Properties, access | Office replaced a property's access instructions (lockbox and alarm codes) through a Sales inquiry (`salesInquiries.setProperty` had no role check) | **Fixed (reproduced).** Owner or Manager, as on the property page |
| P4-034 | Creative Studio, security | Another company's stored file could be taken into a company's library by its id (only the library itself was checked) | **Fixed (reproduced).** The shared fresh-upload check (P3-022) |
| P4-035 | Members | After a company's deletion started, an invited person could still join it (joining never checked the deletion) | **Fixed (reproduced).** Refused |
| P4-036 | Conversion tracking, privacy | With Global Privacy Control turned on after accepting advertising, sign-up still sent the person's hashed email to Meta (the browser forwarded the old "yes") | **Fixed (reproduced).** The consent sent says advertising is off. `reviewIntake.test.ts` |
| P4-037 | Migration, opt-outs | A documented opt-out in the file was dropped when the row matched a client already on file, or the same export was imported again (only new clients got it) | **Fixed (reproduced).** Kept on every client row. `reviewClients.test.ts` |
| P4-038 | Migration, schedules | "Bi-monthly" or "Bi Monthly" was imported as once a month (the monthly match ran first) | **Fixed (reproduced).** Refused as ambiguous, as "Bimonthly" was |
| P4-039 | Migration, undo | Undo deleted an imported visit a person had since re-priced or given instructions | **Fixed (reproduced).** Kept once a person changed or moved it |
| P4-040 | Migration, undo | Undo deleted an imported client after the office recorded their consent (and with a Sales recurring plan) | **Fixed (reproduced).** Kept |
| P4-041 | Clients, archive | A client with a paused Sales recurring plan could be archived; resuming it booked visits for an archived client | **Fixed (reproduced).** Sales plans count, as in the directory |
| P4-042 | Properties | The plain property update archived a property with a visit to come, for any role | **Fixed (reproduced).** Archiving goes through the property's page and its checks |
| P4-043 | Messaging, phone numbers | "(512) 555-0100 ext. 4" was texted as +51255501004, a number abroad | **Fixed (reproduced).** An extension is never part of the number |
| P4-044 | Message billing | A text retried after its 6-hour hold expired (a pause, quiet hours, sending hours) reused the dead hold: it went past the balance and was never billed | **Fixed (reproduced).** An expired hold is given back and a new one asked for, against the balance. `reviewUsage.test.ts` |
| P4-045 | Message billing | A retried text refused or cancelled on its next try (or taken over, or erased) kept its hold: it showed on the statement and counted against limits | **Fixed (reproduced).** The sweep gives back holds on messages that ended unsent or whose hold expired |
| P4-046 | Messaging top-ups | A top-up the Owner bought and Stripe refunded kept its funds in the balance | **Fixed (reproduced).** The top-up carries the invoice that paid for it |
| P4-047 | Messaging limits | Saving spending controls failed if the Quality limit the tab shows was filled in | **Fixed (reproduced)** |
| P4-048 | Messaging notices | After a limit notice, the Owner wasn't told the same day that messages waited for funds | **Fixed (reproduced).** Each reason is its own notice |
| P4-049 | Message billing | Releasing a hold that was asked for and never answered raised the balance shown above Autumn's | **Fixed (reproduced).** Nothing is added back that was never taken |
| P4-050 | Texting registration | "Run again" on a carrier-suspended campaign switched texting back on while the carriers still had it suspended | **Fixed (reproduced).** It asks the carriers; texting returns only if they lifted it. `reviewTexting.test.ts` |
| P4-051 | Gmail | Emails waiting for an inbox that stopped answering stayed held after Gmail recovered on its own and showed Connected | **Fixed (reproduced).** They go when it reads again |
| P4-052 | Google Business Profile | A reply whose publish job was cancelled (Google disconnected) was locked as "publishing" forever | **Fixed (reproduced).** Publishing means a live job; a cancelled one is settled |
| P4-053 | Google Calendar | Past about 2,000 synced visits, a cancelled visit stayed on the shared calendar (customer name and address) | **Fixed (reproduced).** Every link written within the horizon is read (new index, additive) |
| P4-054 | Quo | Texts to Quo numbers the Owner removed from Selestial were still filed and acted on | **Fixed (reproduced).** Ignored |
| P4-055 | Google Drive, privacy | Signed Owner-only agreements (employment, background check) were copied into the general Drive folder when no agreements folder was chosen | **Fixed (reproduced).** Only the agreements folder, for any document not open to the whole company |
| P4-056 | Staff console, security | Staff without the grant could charge a company's messaging balance (up to $500, repeatedly), take its top-up funds back with a dispute, and mark its texting registration approved | **Fixed (reproduced).** Billing adjustments need `billing.adjust`; registration status is admin-only, as approval is. `reviewStaff.test.ts` |
| P4-057 | Support access | A View-mode support session showed clients' own Client Care texts without a Reveal | **Fixed (reproduced).** Hidden like other customer words |
| P4-058 | Staff incidents | An incident staff closed by hand reopened within minutes and alerted staff and the Owner again | **Fixed (reproduced).** It stays closed until something new fails |
| P4-059 | Restore lock-down | Paying a locked plan during a restore lock-down turned the company's agents back on before release | **Fixed (reproduced).** Agents stay paused; the release restores them |
| P4-060 | Support access | A staffer removed and added back couldn't read anything in the sessions they started | **Fixed (reproduced).** Their active staff record is used |
| P4-061 | Staff audit | Adding a staff member (a new admin included) left no audit entry | **Fixed (reproduced)** |
| P4-062 | Chat, security | A member could register any stored file by its id in Chat (another company's contract, the Owner-only W-9), have the model read it, and get it deleted with the chat | **Fixed (reproduced).** The fresh-upload check (P3-022). `reviewSetup.test.ts` |
| P4-063 | Square refunds, money | A refund whose answer was lost, with Square's refund notice arriving first, was recorded twice: $100 refunded on the invoice for $50 at Square | The notice was recorded as a Dashboard refund, then the retry wrote the same refund again | **Fixed (reproduced).** A notice waits while Selestial's own refund of that amount is unanswered, and one Square refund id is never recorded on two rows. `reviewMoney.test.ts` |
| P4-064 | Stripe payments, money | A payment whose start Stripe didn't clearly answer stayed live when the customer pressed Pay again in a second tab: two payable intents, $480 for a $240 invoice | "One unfinished payment" skipped Stripe's checking payments | **Fixed (reproduced).** It is canceled, and the retry cancels what Stripe made |
| P4-065 | Square refunds | After disconnecting and reconnecting the same Square account, refunds of earlier payments failed: "Square needs to be reconnected" | Access was asked through the payment's old connection | **Fixed (reproduced).** A later connection to the same account is used |
| P4-066 | Stripe and Square sweeps | 50 stuck Square checkouts in other companies stopped the Stripe sweep from closing any abandoned card payment | Both providers' sweeps read one shared index, then filtered | **Fixed (reproduced).** Each reads its own rows (new index, additive); refunds read past the other provider's |
| P4-067 | Data rights, quote link | After a customer was erased, their quote link still served their question and reason for declining word for word; the report said customers have no action links | Erasure never touched quotes or the closed reason | **Fixed (reproduced).** Their words are removed from quotes and the deal, and quote links close. `reviewClientPages.test.ts` |

Verified by reading, unchanged: OAuth state bound to company and member with single use and expiry (Google, Gmail,
Square, QuickBooks); sealed tokens; Telnyx Ed25519, Resend/Autumn Svix and Stripe signatures with time windows;
duplicate events recorded once; "accepted by the provider" kept apart from "delivered" (Gmail, Resend, Telnyx).
Environment variables were never taken as proof that an integration works.

### Phase 5 — release

- `npm run build` with no backend and no keys, and the isolated smoke run (`tests/e2e/smoke.mjs`): see
  "Verification" below.
- Signed-in screens were **not** reviewed visually at desktop or mobile width: that needs the test backend and the
  Clerk development instance (**blocked externally**). Screen changes in this pass are covered by render tests:
  Plan & Usage for Recruiter subscribers, and the **Start this work** control on Home.
- Support access, audit logs, export/deletion, restore and rollback: procedures exist (docs/operations,
  docs/launch/release-checks.md); a restore rehearsal is still outstanding.
- Novara pilot: [novara-pilot.md](novara-pilot.md).

| ID | Area | Problem | Status and evidence |
| --- | --- | --- | --- |
| P5-001 | Retention reconcile sweep | Read the first 500 companies only: every company past that was never reconciled | **Fixed (reproduced with 520 companies).** Pages through all companies 200 at a time, once per window; a paused company is skipped. `convex/retentionWork.ts`, `scaleSweeps.test.ts` |
| P5-002 | Google Business Profile push and sweep | See P4-008 | **Fixed.** Both page through every row 1,000 at a time. `convex/googleBusiness.ts` |
| P5-003 | Recurring-visit booking, Quality upkeep, property-price reminders, agreement renewals, cleaner follow-ups | Each read only the first 500 companies (recurring booking also every company in one transaction, so one large company could stop everyone's visits). Agreement renewals read every date from the beginning of time and stopped at 200, so 200 ended agreements hid every later renewal; property-price reminders stopped at a company's first 500 prices | **Fixed (reproduced with 505 companies, 200 old agreements, 500 undated prices).** Paged; large companies continue in steps of their own; renewals read from 60 days back. `scaleSweeps.test.ts`, `servicePlans.test.ts`, `propertyPrices.test.ts` |
| P5-004 | Owner's deal follow-ups (`pipeline.sweep`) | The Sales agent's deals sit in the same due list and are skipped without leaving it, so once 100 were due no Owner reminder was reached; and a deal whose reminder went was reminded again every sweep | **Fixed (reproduced).** `pipelineSweep.test.ts` |
| P5-005 | Agreement upload cleanup | Read the first 200 uploads of all companies, filed ones included: abandoned uploads were never removed once 200 filed ones existed | **Fixed (reproduced).** New index on unfiled uploads (additive). `agreementFilesCleanup.test.ts` |
| P5-006 | Payment reminders | Read the first 500 open invoices of all companies: invoices past skipped ones never had reminders prepared | **Fixed (reproduced).** `financeRemindersScale.test.ts` |
| P5-007 | Google Calendar sync | Read the first 2,000 Google resource rows of all companies, of every kind | **Fixed (reproduced).** Pages companies. `googleCalendar.test.ts` |
| P5-008 | Booking sessions left for a week | Sessions with a payment started were skipped and stayed; past 200 nothing was marked abandoned | **Fixed (reproduced).** `booking.test.ts` |
| P5-009 | Texting registrations | Each status's first 200 were re-read; registrations past them were never checked | **Fixed (reproduced).** `scaleSweeps.test.ts` |

## Verification

Run on December 1, 2026 in an isolated container with the network guard on, `CONVEX_DEPLOY_KEY` unset:

- Full test suite: see the PR description for the final counts. Before this work's code changes, with only the
  guard added: 2246 passed, 3 failed (the three Google leaks above), 24 skipped.
- `npx tsc --noEmit -p convex` and `npx tsc --noEmit`: pass. ESLint on changed files: pass.
- Each "Fixed (reproduced)" test was run against the previous source file and failed, then passed with the repair.

What this does **not** prove: real Autumn/Stripe proration and checkout, Clerk sign-in, Gmail/Telnyx/Resend
delivery, QuickBooks, Square, provider approval of registrations, or anything about production data.

## Next

1. Done: P1-001 to P1-009, P2-008 to P2-061, P3-002 to P3-046, P4-006, P4-008 to P4-067, P5-001 to P5-009 and the three plan decisions.
2. Autumn sandbox: Recruiter purchase → upgrade → abandon → cancel; compare amounts with the dialog. QuickBooks
   sandbox connect with the confirm step.
3. Test backend + Clerk dev: signed-in desktop/mobile review; `tests/e2e/auth.mjs`, `applicant-pages.mjs`,
   `cleaner-pages.mjs`.
4. Test recipients (an applicant, a cleaner and a client number/email the Owner controls) for live sends on the
   test backend.
5. Novara pilot per novara-pilot.md, after 1–4.
