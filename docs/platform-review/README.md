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
| 2 — Agents | **Repair batch done; Dispatch and Quality traced less deeply.** Recruiter, Care, Sales handoffs fixed. | Remaining Recruiter intake defects (P2-008…P2-010), a provider-side Quo idempotency answer, signed-in runs on a test backend. |
| 3 — Business operations | **`bookings.resend` fixed; rest inspected only.** Recurring, DST, agreements and finance have passing automated tests; not audited end to end here. | A linked customer → booking → agreement → job → invoice run on a test backend. |
| 4 — Integrations | **Six fixes, including the QuickBooks confirmation gap.** Suspected items remain (P4-006…P4-008). | Sandbox runs per provider (docs/launch/release-checks.md); QuickBooks sandbox connect with the new confirm step. |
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
| — | Upgrade proration and subscription count | Verified correct: same Autumn plan group, so the upgrade replaces Recruiter; the dialog shows Autumn's due-now and next-cycle amounts; no flat $39 subtraction anywhere in the app | `billing/autumn.config.ts` (group `selestial`), `convex/billing.ts` runIntent | **Mock verified.** The fake Autumn now prorates by time left, and the test proves the app shows the provider's number (`tests/fakeAutumn.ts`). Real Autumn proration: **blocked externally** (sandbox) |
| — | Abandoned/failed upgrade | Recruiter access kept; Operate unlocks only from Autumn's record | `storeAccount` is the only writer of `company.plan` | **Mock verified** |
| — | Duplicate company creation | One company per setup attempt (`setupKey`) | `convex/companies.ts` create | Inspected |
| — | Checkout result unknown, duplicate/out-of-order webhooks, unpaid lock and restore, cancel at period end | Existing behavior | `convex/billing.ts`, `convex/billingLock.ts` | Mock verified by existing suites (all pass). Live: **blocked externally** (Autumn sandbox, Stripe test cards; release-checks.md steps 1–5) |
| — | Signup, verification, password recovery, expired session | Clerk-managed | `src/components/app/gate.tsx` | **Blocked externally**: needs the Clerk development instance (`tests/e2e/auth.mjs`) |

Commercial rules re-read, not changed: Recruiter $39; Operate $299; Expand $499 and closed to new purchases
(`PLANS_ON_SALE = ["operate"]`); $199 early price for the first 25 companies whose *first* plan payment succeeds,
behind `EARLY_OFFER=on`. **Needs a decision:** a Recruiter subscriber upgrading is never offered $199 (they already
have a plan and a paid invoice), which is consistent with the rule as written. Confirm that is intended.

**Needs a decision:** the documented Recruiter scope (docs/sales/demo-confirmed.md) restricts agents, Chat, Studio,
research, booking pages and non-recruiting messages, and those are enforced on the server. Manual records (clients,
jobs, invoices) are not restricted by the server or the documentation.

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
| P2-008 | Recruiter | An unconfirmed job-board relay address is stored as the applicant's own email and can become the agreement signer address | `convex/lib/recruiter/intake.ts:344`, `agreements/store.ts:158` | Confirmed, not fixed |
| P2-009 | Recruiter | The public apply page matches only by typed email: an Indeed applicant (relay or no email) applying by link gets a second applicant and application, unflagged | `convex/applyPublic.ts:108-132` | Confirmed, not fixed |
| P2-010 | Recruiter | "Check your email to continue" from the public page goes through the reminder path, so it is skipped for some stages and spends a reminder | `convex/applyPublic.ts:120-124` | Confirmed, not fixed |
| P2-011 | Sales, Care via Quo | A Quo 5xx after Quo accepted a text is retried with no idempotency key: possible duplicate | `convex/lib/quo/send.ts` | Suspected; needs Quo's documented behavior |
| P2-012 | Sales/Retention/Dispatch on Recruiter-only or ended plans | Rule-based work (records, tasks) still runs; their messages are now refused (P1-005, policy) | workers do not check plan | Confirmed, partly mitigated; decide whether records should be created at all |
| — | Care while paused | Client texts open no person task | `convex/inbound.ts` | Confirmed, minor, not fixed |
| — | Marketing | Agent **unreleased** (`RELEASED.marketing = false`), Chat tools blocked. Google Ads campaign drafting/activation is a separate Owner-run Google integration (two Owner approvals before spend) available on every plan, Recruiter-only included | `convex/googleAds.ts` | Unreleased (not a defect). **Needs a decision** on plan scope for Google Ads |

Inbound ownership after these fixes: STOP/HELP/START → compliance; unknown number or prospect → Sales; known client →
Care (Sales only during its own live conversation and not about existing service); cleaner → Dispatch reading plus a
person; one agent drafts per message. Offers and declines remain human decisions (offer permission capped at
Propose; automatic decline only for a published fixed requirement and only if the Owner raises it).

### Phase 3 — business operations

| ID | Journey | Problem | Status and evidence |
| --- | --- | --- | --- |
| P3-001 | Booking "Send again" | **Reproduced:** an agreement-only booking's reminder reached the customer as "Complete it here: {pay}". A paid or confirmed booking was asked to "complete" again; a voided invoice was queued and then silently dropped | **Fixed (reproduced)** `convex/bookings.ts` resend; `convex/bookingResend.test.ts` covers payment due, no payment, agreement-only, paid, cancelled, voided invoice, other company |
| — | Recurring services, single-visit exceptions, price changes, DST | Existing tests pass (`bookings.test.ts`, `servicePlans.test.ts`) | Mock verified by existing suites; not re-audited |
| — | Agreements (company/customer/property/version), finance consistency, refunds | Existing tests pass | Inspected only |

### Phase 4 — integrations and communications

| ID | Integration | Problem | Status and evidence |
| --- | --- | --- | --- |
| P4-001 | Gmail / Google | Disconnecting company A's inbox **revoked the Google grant company B's Drive/Calendar used** on the same account | **Fixed (reproduced)** `convex/lib/inbox/mailboxes.ts` |
| P4-002 | QuickBooks | The OAuth callback connected directly, with no signed-in confirmation (Google, Gmail and Square all park and confirm). A forwarded consent link completed by someone else attached their QuickBooks company to the Owner's | **Fixed (reproduced).** Intuit's answer is parked sealed for 15 minutes; only the member who started, still an active Owner, confirms it on the QuickBooks screen ("Connect this company" / "Not this company"); unconfirmed answers are revoked at Intuit. `convex/quickbooks.ts`, `quickbooks-setup.tsx`, `quickbooks.test.ts`. Deploy note: during the minutes between backend and site deploys, a connect started on the old site lands on a page that doesn't show the confirm step; the Owner starts again |
| P4-003 | Stripe Connect | A late dispute event moved a won/lost dispute back to under review | **Fixed (reproduced)** `convex/financeStripe.ts` |
| P4-004 | Texting | An Owner could claim a number Selestial set up for another company and receive its customers' texts | **Fixed (reproduced)** `convex/compliance.ts` |
| P4-005 | Resend inbound | A received email was lost on a temporary failure (webhook already answered, no retry) | **Fixed (reproduced)** bounded retries, `convex/salesInbound.ts` |
| P4-006 | Square | Disconnect revokes by merchant without re-checking reuse | Suspected race |
| P4-007 | Autumn auto top-up | Credits the event's quantity; repeat check only with an invoice id | Confirmed by reading, low (signed events only) |
| P4-008 | Google Business Profile | Push and sweep read at most 2,000 resource rows across tenants | Scale suspicion |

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

## Verification

Run on December 1, 2026 in an isolated container with the network guard on, `CONVEX_DEPLOY_KEY` unset:

- Full test suite: see the PR description for the final counts. Before this work's code changes, with only the
  guard added: 2246 passed, 3 failed (the three Google leaks above), 24 skipped.
- `npx tsc --noEmit -p convex` and `npx tsc --noEmit`: pass. ESLint on changed files: pass.
- Each "Fixed (reproduced)" test was run against the previous source file and failed, then passed with the repair.

What this does **not** prove: real Autumn/Stripe proration and checkout, Clerk sign-in, Gmail/Telnyx/Resend
delivery, QuickBooks, Square, provider approval of registrations, or anything about production data.

## Next

1. P2-008 to P2-010: Recruiter contact and duplicate handling.
2. Autumn sandbox: Recruiter purchase → upgrade → abandon → cancel; compare amounts with the dialog. QuickBooks
   sandbox connect with the confirm step.
3. Test backend + Clerk dev: signed-in desktop/mobile review; `tests/e2e/auth.mjs`, `applicant-pages.mjs`,
   `cleaner-pages.mjs`.
4. Decisions listed above (Recruiter-only scope for records and Google Ads; $199 for upgrading Recruiter
   subscribers; whether rule-based agent records should be created on a plan that excludes the agent).
5. Novara pilot per novara-pilot.md, after 1–4.
