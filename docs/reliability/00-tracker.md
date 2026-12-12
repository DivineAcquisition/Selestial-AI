# Reliability, security and recovery: implementation tracker

This is the working tracker for the platform-wide reliability programme (security, reliability, error handling
and recovery). Another session can resume from here. Branch: `claude/magical-pasteur-qhvi99`. Each batch is
one commit. The table at the bottom says what is done, what is partial and what is left.

## Decisions the owner made (December 12, 2026)

| Question | Decision |
| --- | --- |
| A plan payment that is still processing (bank debits) | **Unlock provisionally.** Lift the lock while the bank confirms it, and lock again if the bank fails it. |
| Files that aren't confirmed clean | **Strict, staged.** Hold `checking`. Retry `scan_failed` up to 3 times, then hold it with Retry/Replace. Keep serving `not_scanned` when no scanner is configured. Legacy files with no record get a background type check and stay served unless a mismatch is found. |
| CI journeys that are skipped | **Enforce now.** The development `CLERK_SECRET_KEY` secret exists, so "Backend journeys" is a required release check. |
| Unsaved setup and form drafts | **Server drafts plus a local buffer.** One Convex `drafts` table, per user, company and record, expiring after 14 days. A short local copy covers offline gaps only. Conflicting versions are kept side by side, never discarded. |

## Ground rules kept

- Production stays read-only. Nothing here deploys, pays, sends real messages, rotates credentials or changes
  live pricing.
- Extend the existing modules rather than building parallel ones:
  - `convex/lib/builders.ts` and `userError`;
  - `recordEvent`;
  - `convex/lib/operations` (incidents, detectors, catalog);
  - `useRetryKey`, `paymentConfirmation`, `failureReference`, `Recovery`.
- Never retry a side effect automatically. Check it, using the same request and key; never send it again with
  a new key.
- Schema changes are additive and optional. Each batch has rollback notes.

## Baseline (main at `b0ddd26`, before any change)

`npx vitest run`: 527 test files passed, 2 skipped. 4,641 tests passed, 25 skipped. Run time 215 s, exit 0.

## Audit findings, revalidated against `b0ddd26`

The findings were written against `3a9d79a`. All eight were still present on `b0ddd26`.

| # | Finding | Confirmed at | Batch |
| --- | --- | --- | --- |
| 01 | A processing payment shown as paid | `convex/billingWorkspace.ts` (old line 478): `processing` and `succeeded` both returned `done`, and `pay-invoice.tsx` then showed "Paid. Thank you." | 02 (done) |
| 02 | Billing refresh fan-out, swallowed errors, endless polling | Five screens call refresh: settings/billing, workspace, locked, payment-return, recruiter-start. `payment-return.tsx` polled every 20 s forever with `.catch(() => undefined)`. The server allows 6 refreshes per minute per company. | 02 (done) |
| 03 | File inspection enforced unevenly | `servable()` passed null, checking, not_scanned and scan_failed. About 25 `storage.get` / `storage.getUrl` calls skip the policy. Knowledge uploads have no `fileChecks` record. | 03 |
| 04 | CI reports success when the authenticated journeys were skipped | The `journeys` job in `.github/workflows/ci.yml` skips its steps without `CLERK_SECRET_KEY`. "Backend journeys" is missing from `DEFAULT_REQUIRED_CHECKS` in `scripts/release-gate.mjs`. | 15 |
| 05 | The onboarding draft is deleted when its revision differs | `src/components/app/setup/autosave.ts` `restore()` removes the draft when `parsed.base !== serverRevision`. The key is per company, not per user. | 07 |
| 06 | Agent chat messages not deduplicated | `convex/agentChat.ts` `send` takes no client key. `recruiter-setup/conversation.tsx` mints a new key on every submit. | 08 |
| 07 | Swallowed promise failures | 66 `.catch(() => undefined/null/{})` or empty catches in about 40 files under `src/` | 08 |
| 08 | Sign-in and workspace recovery | `gate.tsx` `ToSignIn` drops the query string (checkout and onboarding returns). `SignedIn` falls back to `window.location.reload()`. `useConfirmVerifiedAccount` swallows errors. | 06 |

## Inventory: what already existed (before this work)

| Area | State | Where |
| --- | --- | --- |
| Authorization on every public function | Implemented | `convex/lib/builders.ts` (owner, company and staff builders; `whileLocked`) |
| Public error shape | Implemented | `userError(message, code)` → `ConvexError {code, message}`; `src/lib/app/request-error.ts` |
| Event log | Implemented, append-only | `recordEvent` |
| Rate limiting | Implemented | `allow(ctx, key, limit, windowMs)` |
| Incidents, detectors, catalog | Implemented | `convex/lib/operations/*`; Staff › Operations |
| Support sessions | Implemented | Staff support sessions |
| File intake | Partial (see F03) | `convex/lib/files/intake.ts`, `convex/fileChecks.ts` |
| Plan lock and dunning | Implemented; processing case missing (F01) | `convex/billingLock.ts`, `convex/lib/billing/lock.ts` |
| Workspace payments | Implemented; processing reported as paid (F01) | `convex/billingWorkspace.ts`, `billingRequests` |
| Purchase confirmation | Implemented | `src/lib/app/payment-confirmation.ts`, `billingIntents` |
| Retry keys for side effects | Implemented, used unevenly | `src/lib/app/retry-key.ts` |
| Setup autosave | Partial (F05) | `src/components/app/setup/autosave.ts` |
| Recovery screens | Partial (F08) | `src/components/app/recovery.tsx`, `gate.tsx`, `connection-notice.tsx` |
| Release gate | Partial (F04) | `scripts/release-gate.mjs` |
| PR #312 security work | In main; kept and not duplicated | Public error copy, upload ownership, single payment confirmation |

## Batches

| Batch | Scope | State | Commit / notes |
| --- | --- | --- | --- |
| 01 | Discovery, inventory and baseline | Done | This file |
| 02 | Financial accuracy (F01, F02) | Done | See "Batch 02" below |
| 03 | File security (F03) | Not started | |
| 04–05 | Error taxonomy, retry policy, repeated-failure detection | Retry policy done (`src/lib/app/retry-policy.ts`); the rest not started | |
| 06 | Sign-in and workspace recovery (F08) | Not started | |
| 07 | Drafts (F05) | Not started | |
| 08 | Agent message dedupe (F06), swallowed failures (F07) | Not started | |
| 09 | Integrations and messaging health | Not started | |
| 10 | Tenant isolation and admin security | Not started | |
| 11 | Customer recovery components | Not started | |
| 12 | Monitoring and incidents | Not started | |
| 13 | Staff Reliability & Security workspace | Not started | |
| 14 | Performance and failure simulation | Not started | |
| 15 | Release gates (F04), verification, docs | Not started | |

## Batch 02: financial accuracy (F01, F02)

What changed:

- **Payment state.** `convex/lib/billing/paymentState.ts` reads an invoice's real payment state. Only an invoice
  Stripe marks `paid` is paid; a processing PaymentIntent is `processing`.
- **Plan lock, provisional unlock.** `convex/lib/billing/provisional.ts`, `convex/billingLock.ts` and
  `convex/lib/billing/lock.ts`. Rules are in `docs/billing/04-unpaid-plan.md` ("When a payment is
  processing").
- **Workspace payments.**
  - New `billingRequests` statuses `processing` and `unconfirmed`.
  - A repeat Pay returns the same request.
  - `checkPayment` only reads Stripe.
  - The `reconcilePayments` cron runs every 15 minutes.
  - A lost answer is never reported as failed.
- **One refresh per company.**
  - `src/components/app/billing/use-billing-refresh.ts` coalesces refreshes, with at most one in flight and
    11 s between them.
  - Polling is bounded: 15 s growing to 2 minutes, for 10 minutes, paused in hidden tabs, then "Check
    again".
  - Errors show calmly instead of being swallowed.
  - Used by settings/billing, the lock screen, payment return and the recruiter start.
- **Shared retry policy.** `src/lib/app/retry-policy.ts` (docs: `02-retry-policy.md`).

Schema (additive and optional; rollback by reverting the code, with no data migration needed):

- `billingRequests.status`: adds `processing` and `unconfirmed`. Adds `checkedAt?` and `checks?`, and the
  index `by_status_updated`.
- `billingDunning`: adds `processingSince?`, `processingIntentId?`, `processingCheckedAt?` and
  `processingFailedAt?`.
- **Rollback caveat:** rows written with the new statuses would fail the old validator. Before reverting,
  patch any `processing` or `unconfirmed` request to `pending`.

Tests:

- `convex/billingLock.test.ts`: four new cases.
  - Provisional unlock.
  - Reinstated when paid.
  - Locked again on a bank failure, with grace, and ignoring a late older failure.
  - A lost failure event caught from Stripe's record.
- `convex/billingWorkspace.test.ts`: four new cases.
  - Processing is never done, and one /pay call is made.
  - A failed debit allows a new payment.
  - A lost answer, and Stripe unreachable after paying.
  - A stale pending payment shows as unconfirmed.
- `src/lib/app/retry-policy.test.ts`, `src/components/app/billing/use-billing-refresh.test.ts`.

Left for later batches:

- `src/components/app/billing/workspace.tsx` still calls `billingWorkspace.refresh` with a swallowed catch (F07
  sweep, Batch 08).
- A staff detector for payments unconfirmed for more than a day (Batch 12).

Codegen note: `npx convex codegen` needs a deployment, which this session doesn't have. New Convex modules are
therefore added to `convex/_generated/api.d.ts` by hand, in codegen's sorted order. The next `npx convex dev`
regenerates the file the same way.
