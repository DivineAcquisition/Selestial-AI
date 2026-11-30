# Selestial platform review

Started November 30, 2026. Baseline: `858b803` on `main`. Working branch: `codex/platform-phase-1`.

This is a phased repair program, not a whole-platform production-readiness certificate. A file, route, passing unit test, or historical launch checklist alone does not prove a live user journey works.

## Evidence labels

- **Inspected**: current source traced; behavior has not necessarily been exercised.
- **Reproduced / fixed locally**: a regression failed before the repair and passed afterward.
- **Mock verified**: isolated automated tests; no live provider claim.
- **Live verified**: dated, controlled end-to-end evidence from the deployed environment.
- **Unreleased**: deliberately unavailable; do not bypass the release or subscription gate.
- **Unverified**: needs investigation, not a confirmed bug.

## Phases and exit criteria

| Phase | Scope | Required proof before closing |
| --- | --- | --- |
| 1 — Entry and first value | Signup/sign-in/recovery; company selection; subscription checkout; Recruiter-only and full-platform onboarding; upgrades; first work; role/tenant boundaries | A new owner reaches the correct workspace and gets a real usable result; retries do not duplicate company, charge or work; cross-tenant and restricted-plan requests fail on the server; billing recovery restores the intended access. |
| 2 — Agents | Recruiter, Sales, Dispatch, Retention, Care, Quality; chat tools; approvals; scheduled work; handoffs | Each released agent completes an input-to-result journey with the page closed; pauses, approvals, retries, failures and notifications reflect actual work. Human hiring decisions remain human-controlled. |
| 3 — Business operations | Services/pricing, agreements, internal/public/recurring booking, proposals, clients, cleaners, jobs, calendar, payments and finance | One linked customer/job/cleaner workflow stays consistent across screens; scheduling changes, money, cancellation and document access are correct and idempotent. |
| 4 — Integrations and delivery | Gmail/Google Drive/GBP/Calendar; Telnyx; Resend; Square/Stripe; QuickBooks; consent; usage billing | Mock contract tests plus controlled sandbox/live checks: connect/revoke/expire/reconnect, signed duplicate webhooks, delivery receipts, suppression, retry and reconciliation. Record provider-side blockers separately. |
| 5 — Release | Desktop/mobile layouts, empty/loading/error states, accessibility, data migration, support sessions, observability, privacy/export/deletion, restore/rollback | Signed-in journeys on an isolated test deployment; approved release checklist; successful restore rehearsal; clear support and rollback path. Then a controlled Novara pilot before broad launch. |

Phase 1 is **in progress**. Its first repair batch is complete; checkout and browser verification are not closed by this batch.

## Current source map and findings

| Area | Source evidence | Current conclusion / next check |
| --- | --- | --- |
| Authentication and company gate | `src/components/app/gate.tsx`, `convex/lib/builders.ts`, `convex/lib/access.ts` | Membership, role, closing and unpaid-account boundaries exist. Guard and navigation tests pass; real Clerk signup/recovery and signed-in routing remain to exercise. |
| Plans and release policy | `convex/lib/billing/catalog.ts`, `convex/lib/billing/access.ts`, `convex/lib/billing/executions.ts` | Recruiter is $39/month; Operate $299/month. Expand is catalogued at $499 but closed to new purchases. Marketing remains explicitly unreleased. Do not interpret hidden pages as missing implementation without checking release policy. Audit every server entry point against the intended plan scope. |
| Checkout and recovery | `convex/billing.ts`, `convex/billingLock.ts`, `convex/recruiterOffer.ts` | Checkout/sync/dunning code exists; 60 mocked billing and unpaid-plan tests pass. Real Autumn subscription, proration, cancellation, payment retry and webhook results remain unverified in this review. Never simulate a paid entitlement as a repair. |
| Setup and first work | `convex/setup.ts`, `convex/activation.ts`, `convex/lib/activation/*` | Background first-work planning and outputs exist. Two reproducible transition defects fixed below. Existing successful results and owner permissions are preserved. |
| Recruiter | `convex/recruiter.ts`, `convex/recruiterEndToEnd.test.ts`, `convex/hiringOffers.ts`, `convex/cleanerOnboarding.ts` | Main includes the new hiring-action screens from `17da717`. Earlier PR #177 was still open at inspection; reconcile its onboarding-link and consent work with main before treating it as released. This branch does not silently merge it. |
| Sales and Retention | `convex/salesAgent.ts`, `convex/salesFollowUps.ts`, `convex/retentionAgent.ts`, `convex/retentionWork.ts` | Located implementations. Phase 2 must trace scheduled execution, actual sends, outcome attribution and retry behavior; no live certification yet. |
| Dispatch, Care and Quality | `convex/dispatch.ts`, `convex/dispatchOps.ts`, `convex/clientCareWork.ts`, `convex/qualityWork.ts` | Located implementations. Test job-linked handoffs, coverage failures, human approvals and shared communications in Phase 2. |
| Booking and agreements | `convex/bookings.ts`, `convex/bookingPublic.ts`, `convex/servicePlans.ts`, `convex/proposals.ts`, `convex/agreementSigning.ts` | Investigate `bookings.resend`: its non-link-needed branch includes `{pay}` even when no invoice is attached. Source-level candidate; reproduce before changing behavior. Cover paid/no-payment/agreement-only bookings. |
| Services, clients, cleaners, calendar | `convex/services.ts`, `convex/clients.ts`, `convex/cleaners.ts`, `convex/calendar.ts` | Inventoried, not audited end to end. Phase 3 must follow actual persisted records and user-visible state across these modules. |
| Money and communications | `convex/financeSquare.ts`, `convex/financeStripe.ts`, `convex/quickbooks.ts`, `convex/messaging.ts`, `convex/messagingBilling.ts`, `convex/notifications.ts` | Implementations exist; setup completeness and real delivery/charging are unverified. Separate subscription, AI credits, communication usage and customer payments. |
| Google and texting | `convex/google*.ts`, `convex/recruiterMailbox.ts`, `convex/texting*.ts`, `convex/telnyxCheck.ts` | Existing launch notes describe external verification dependencies. Re-check current deployment/provider status before calling any old dependency an active blocker. |
| Operations and recovery | `convex/support.ts`, `convex/companyDeletion.ts`, `convex/dataRights.ts`, `convex/restoration.ts`, `docs/launch/release-checks.md` | Located controls. Test support scope/audit trail and restore/deletion workflows in an isolated environment before release. |

## Phase 1 repair batch A

### P1-001 — Waiting setup tasks do not resume when an existing inbox gains the hiring purpose

**Reproduced / fixed locally.** `inboxes.update` emits `mailbox.updated`, but activation only listened for `mailbox.connected`. Owners could enable hiring on an already-connected inbox and still see Recruiter waiting for a connection.

Repair: include mailbox updates in activation wake events. Also re-check blocked tasks on disconnect/sync failure so the next action reflects the connection's current condition. Existing prerequisite checks still decide what may run. Nothing bypasses approvals, consent or plan gates.

Regression: start Recruiter setup without a hiring inbox, enable hiring on an existing mock inbox through the real owner mutation, assert that reevaluation is scheduled, and verify the task becomes queued without duplicate transitions.

### P1-002 — Blocker wording stays stale when its state does not change

**Reproduced / fixed locally.** `activation.reevaluate` skipped any task whose state stayed the same. An inbox changing from absent to expired remained `waiting_connection`, hiding the new reconnection instruction.

Repair: skip a write only when state, status text and blocker are all unchanged. Update the reason when needed without creating new work, outputs or attempts.

Regression: a waiting task changes from "connect" to "reconnect" when its inbox has expired; a repeated reevaluation leaves the task unchanged.

### Test isolation

The broad baseline suite was stopped by automatic approval review because it could contact Google's OAuth endpoint. It was not rerun or counted as passing. The activation and billing suites now reject global `fetch` calls and uses the existing fake provider transports. Guard/navigation/setup-route tests inspect code and pure routing rules.

For further integration suites, inspect and isolate provider transports before execution. No real applicant messages, provider authentication, charges or production writes are part of this batch.

## Validation of batch A

- Both added regressions failed on the baseline implementation, then passed with the fixes.
- 100 tests passed across activation, access-registration guards, setup routes, navigation, billing and unpaid-plan recovery (six files; mocked providers).
- ESLint passed for all changed TypeScript files.
- Full TypeScript check passed (`tsc --noEmit --incremental`, 8 GB heap).
- No visual/browser check or live deployment performed. No claim that all platform tests passed.

## Immediate next batch

1. Reconcile PR #177 with main's newer Recruiter screens and retest application → owner hiring decision → accepted offer → onboarding → ready for work.
2. Exercise the $39 signup path and upgrade flow in an isolated environment. Confirm proration comes from the billing provider and fresh agent setup only starts on verified access.
3. Trace activation tasks marked unavailable after plan changes: establish whether the upgrade onboarding deliberately creates a new batch or leaves previously requested work stranded. Do not restart old tasks blindly.
4. Add an isolated, provider-mocked entry/recovery test set before attempting the full test suite again.
5. Continue through the five phases, attaching failures, fixes and validation evidence here. Do not mark a whole phase complete because this first batch passed.
