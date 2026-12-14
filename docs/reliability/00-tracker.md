# Reliability, security and recovery: implementation tracker

This is the working tracker for the platform-wide reliability programme (security, reliability, error handling
and recovery). Another session can resume from here. Branch: `claude/magical-pasteur-qhvi99`. Each batch is
one commit. The tables under "Batches" say what is done, what is partial and what is left.

The owner merged the batches as PR #313 (`98b29aa`, December 13, from `e9e3fa7`). The branch was then restarted
on the new `main`, and the sections after it (18 onwards in this file) were rebased onto it for a follow-up pull
request.

## Decisions the owner made (December 12, 2026)

| Question | Decision |
| --- | --- |
| A plan payment that is still processing (bank debits) | **Unlock provisionally.** Lift the lock while the bank confirms it, and lock again if the bank fails it. |
| Files that aren't confirmed clean | **Strict, staged.** Hold `checking`. Retry `scan_failed` up to 3 times, then hold it with Retry/Replace. Keep serving `not_scanned` when no scanner is configured. Legacy files with no record get a background type check and stay served unless a mismatch is found. |
| CI journeys that are skipped | **Enforce now.** "Backend journeys" became a required release check. **Held on December 13:** CI showed the `CLERK_SECRET_KEY` secret is not set. Another session on this branch put the job back as on main (`2b50d42`) so production deploys aren't blocked. To switch it on, see Batch 15. |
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
| 03 | File security (F03) | Done | See "Batch 03" below |
| 04–05 | Error taxonomy, retry policy, repeated-failure detection | Done | `docs/reliability/04-errors.md`; see "Batches 04–05" below |
| 06 | Sign-in and workspace recovery (F08) | Done | See "Batch 06" below |
| 07 | Drafts (F05) | Done | See "Batch 07" below |
| 08 | Agent message dedupe (F06), swallowed failures (F07) | Done | See "Batch 08" and "Batches 04–05" below |
| 09 | Integrations and messaging health | Done (email attachments admitted; integrations reviewed, no gap needing code) | See "Batch 09" below |
| 10 | Tenant isolation and admin security | Done: new entry points tested; platform-wide scan found and fixed one cross-company file bug; new guard | See "Batch 10" below |
| 11 | Customer recovery components | Done inside the batches that needed them | Held file note and retry (03), session screen (06), draft compare (07), billing and Inbox notes (F07), email attachment states (09) |
| 12 | Monitoring and incidents | Partly done: checks for client failures, plan payments and held uploads | See "Batch 12" below |
| 13 | Staff Reliability & Security workspace | Done (Staff › Reliability) | See "Batch 13" below |
| 14 | Performance and failure simulation | Done for outages (scanner, email service, Google; texting and QuickBooks by their existing stress tests). No load testing. | See "Batch 14" below |
| 15 | Release gates (F04), verification, docs | Report done. The hold on the journeys gate was replaced by section 36. | `docs/reliability/99-report.md` |

Sections built after the batches (follow-up pull request):

| Section | Scope | State |
| --- | --- | --- |
| 13, 14, 16 | Transaction states, credit accounting, agent recovery identifiers | Revalidated; mapped onto existing records, no code needed |
| 15, 30 | One execution lifecycle; Agent health with Cancel and Resume | Done |
| 17 | Loop prevention | Done |
| 18 | AI security: the person re-checked before delayed work | Done |
| 19, 20 | Integration health words; sending-provider circuit breaker | Done |
| 23 | Recent sign-in before an Owner widens access | Done |
| 24 | Send checks on every message path | Audited; one test added |
| 26 | Shared customer-facing recovery components | Done: save indicator, connection notice, partial completion, integration recovery, operation progress, one notice per problem |
| 27, 28 | One Reliability & security area; figures | Done. Availability and error-free sessions are not measured |
| 29 | Incident phases, reach, reopen count, release | Done |
| 31 | Security events and Staff › Security | Done |
| 32 | Tracking gaps: background tasks, render and unhandled failures | Done |
| 33 | Staff alert settings | Done |
| 34 | Performance | Partly: four reads moved onto indexes. Nothing measured or load tested |
| 35 | Regression scenarios | Mapped, with gaps (`35-regression-map.md`) |
| 36 | Release readiness (F04) | Done. The journeys still need the development key |
| 37 | Backup and disaster recovery | Runbooks done. Backups are owner checks |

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

## Batch 03: file security (F03), strict and staged

What changed (rules in `docs/operations/09-file-intake.md`):

- **Serving gate.** `gateOf` in `convex/lib/files/intake.ts`:
  - `checking` is held;
  - a failed scan is retried 3 times (after 1, 4 and 10 minutes), then held as `scan_failed`, with Retry
    (`fileChecks.retry`) and Upload again;
  - `not_scanned` and `clean` are served;
  - quarantined files are never served.
- **One reader for actions.** `readStoredFile` and `readableUrl` (`convex/lib/files/read.ts`) replace
  `ctx.storage.get` and `getUrl` in every action that uses a file. A reader brings a first check forward
  rather than reading an unchecked file. Paths moved onto it:
  - agent model pictures (`agents/runtime/loop.ts`);
  - Chat attachments (`chatRuns.ts`);
  - photo and video review (`lib/chat/work.ts`);
  - creative media sources (`media.ts`, before any credit is held);
  - migration (`migration.ts`), agreement files (`agreementFiles.ts`), receipts (`expenseReading.ts`) and
    applicant reading (`applicantReading.ts`);
  - Knowledge (`knowledgeSources.ts`);
  - Drive upload (`googleExecutors.ts`).
- **Query reads.**
  - `agentChat` thread and step pictures use `fileUrl` and `fileView`, and held files show as held.
  - Email attachments (`managedEmail.openAttachment`) and the Knowledge original use the same gate.
  - The texting review route now checks `servableFile`.
- **Knowledge uploads are recorded and scanned** (`admitFile`, policy `knowledge`, with its type rules).
- **Legacy files.**
  - A background type check (`fileChecks.checkLegacy`) is started by a staff admin
    (`fileChecks.startLegacyCheck`). Not run on production.
  - A mismatch is held and never deleted.
- **Screens.**
  - `FileHold` (`src/components/app/file-hold.tsx`) shows calm "We're checking your document" and "We
    couldn't finish checking this document" cards, used in agent chat.
  - The applicant attachment note offers "Try the check again".
  - The crew photo grid (`dispatchViews.jobPhotos`, `detail-actions.tsx`) gives a held photo no address and
    says "Checking this photo" instead of showing a broken image.
  - The booking builder's image check (`bookingExperiences.checkUpload`) returns the gate and its words.
- **Refusal words name the reason.** A reader refused a file says why (contents don't match its type, the
  virus check flagged it, or it didn't arrive), from the file's own check.

Schema (additive): `fileChecks.attempts?`. Rollback: revert the code. Rows keep working, and `attempts` is
ignored.

Tests (`convex/fileIntake.test.ts`, seven new cases):

- a file is held while checking;
- the gate mapping;
- three scan retries, then held;
- only the owning company may retry;
- an action read brings the check forward and refuses quarantined files;
- a Knowledge HTML file is scanned, not rejected;
- the legacy type check holds a mismatch, ignores recent and own-output files, and never deletes.

`convex/agents/chat.test.ts` was updated for the new reader contract. Five older tests read a file the moment
it was uploaded, with placeholder bytes. They now upload real file headers and call `finishFileChecks`
(`tests/harness.ts`), the way a person sees the file once its check finishes:
`booking`, `dispatchCore` (2), `marketingLearning` and `recruiterInvite`.

Known limits:

- ~~Inbound email attachments have no intake record.~~ Admitted in Batch 09.
- Marketing videos up to 200 MB are still loaded whole to scan, as before.

## Batch 06: sign-in and workspace recovery (F08)

Root cause: the sign-in redirect dropped the query string, so a person sent to sign in from a checkout return
or an onboarding step lost where they were. A session Convex didn't accept reloaded the page with no limit and
no way out, and the verified-account check swallowed its own errors.

What changed:

- `src/lib/auth/recovery.ts`:
  - `returnTo(pathname, search)` keeps the full path and query, through the existing `safeNext` rules
    (same-origin, length cap);
  - `mayRecoverAutomatically` allows one automatic reload in two minutes, per tab (`sessionStorage`). Storage
    that is missing or won't keep the value gets no automatic reload.
- `src/components/app/gate.tsx`:
  - `ToSignIn` sends the full return destination;
  - `SessionNotAccepted` replaces the bare reload. It reloads once on its own; after that it shows "We
    couldn't confirm your sign-in", with "Try again" and "Sign in again", which keeps the return destination;
  - `useConfirmVerifiedAccount` retries with the shared backoff (`RETRY_RULES.read`, up to 3 times) and stops
    when the screen closes.

Tests: `src/lib/auth/recovery.test.ts` (4): the query is kept; unsafe and over-long destinations are refused;
one automatic attempt per window; broken storage gives no automatic reload.

No schema change. Rollback: revert the code.

## Batch 07: drafts (F05)

Root cause: `restore()` in `src/components/app/setup/autosave.ts` deleted the browser copy of unsaved setup
edits whenever its revision differed from the server's. A save that failed on one device and a change made on
another meant the edits were gone. The key was per company, so two people on one computer shared it.

What changed:

- **Server drafts.** `convex/drafts.ts`, table `drafts`:
  - one row per member, company, scope and record;
  - a 32 KB cap, a JSON object only, 30 saves a minute per member;
  - kept 14 days, then deleted by a daily cron (`drafts.purge`, 500 rows a run).

  A draft is written only when a save failed or conflicted, two seconds after the last edit, and cleared once
  everything is saved.
- **Local buffer.** The browser copy is per person and company (`localDraftKey`). The old per-company key is
  moved over once. Edits made from an older revision are kept and shown as a conflict, never deleted
  (`restoreLocal`).
- **Conflicts kept side by side.**
  - `SaveQueue.restoreDraft` brings a server draft back as unsaved, or as a conflict when setup changed since;
  - the setup banner says where the edits are kept ("in your account and on this device");
  - "Compare both versions" lists each changed field with both values (`src/components/app/setup/compare.ts`);
  - the owner keeps theirs or takes the saved version, as before.
- **Sign-out clears browser drafts** (`clearLocalDrafts` in `src/components/auth/user-menu.tsx`). The account
  draft stays, for that person only.
- **Data rights.**
  - `drafts` is in `DELETION_PLAN`;
  - it is not exported, with a stated reason: it is private to its member, deleted after 14 days, and what
    was saved is exported with its record.

Schema (additive): new table `drafts` with indexes `by_member_record` and `by_expires`. Rollback: revert the
code. The table can stay, or be emptied; nothing reads it.

Tests:

- `convex/drafts.test.ts` (4): private per member, separate per company, refuses too-large or invalid drafts,
  purged after 14 days.
- `src/components/app/setup/autosave.test.ts` (6 new):
  - stale edits are kept, as a conflict;
  - the legacy key moves to the per-person key;
  - broken storage reads as empty;
  - a restored conflict saves only when the owner keeps it;
  - `restoreDraft` brings back unsaved or conflict;
  - the comparison rows.

Not covered: drafts for forms other than setup. The table takes other scopes when a form needs them.

## Batch 15 (part): the signed-in journeys gate (F04)

Revalidated on this branch's own pull request (#313, commit `3ab453d`). "Backend journeys" reported
**success**, but its only step that ran was the skip. Its annotation read "CLERK_SECRET_KEY (development
instance) is not set: backend journeys did not run." The `CLERK_SECRET_KEY` Actions secret is not set on the
repository.

What changed:

- `.github/workflows/ci.yml`:
  - without the key the job **fails**, with the steps to fix it;
  - it does not start on a pull request from a fork, which gets no secrets. GitHub reports that as skipped,
    and the gate never counts skipped as passed.
- `scripts/release-gate.mjs`: "Backend journeys (real sign-in, throwaway backend)" is in
  `DEFAULT_REQUIRED_CHECKS`. A production build now waits for it.
- `docs/launch/release-checks.md` updated, including the branch-protection list.

Tests (`scripts/release-gate.test.mjs`, 3 new):

- every required name exists in `ci.yml`;
- a skipped journeys run stops a release;
- the job has no pass-without-key path.

**Held (December 13, `2b50d42`, another session on this branch).** A required check that can't pass without
the secret would stop every production deploy. So the job is back as on main: without the key it warns "did not
run" and passes, and it is not in the gate's list. Finding 04 stands until this is switched on.

**To switch it on:**

1. Add the development instance's `sk_test_…` key as the `CLERK_SECRET_KEY` Actions secret. Not the key this
   session's Clerk connection uses: that is the production instance.
2. Revert `2b50d42`. That restores the failing job, the gate entry and the three tests above.
3. Add the check to branch protection.

## Batch 08 (part): agent message dedupe (F06)

Root cause:

- `agentChat.send` took no client key, so a send whose answer was lost (a dropped connection, a reload)
  and then tried again started a second run, with a second model call and charge.
- Recruiter setup's conversation made a new key on every submit, so Company Chat's existing dedupe never
  matched a retry.

What changed:

- `agentThreadMessages.clientKey` (optional) with index `by_member_client`.
- `sentBefore` in `convex/agents/chat/start.ts` finds the person's earlier message with the same key in the
  same company and returns its thread and run.
- `agentChat.send` answers a retry before the rate limit, so a retry never counts twice.
  `startAgentChat` checks again for other callers.
- `src/components/app/agent-chat/conversation.tsx` and `src/components/app/recruiter-setup/conversation.tsx`
  use `useRetryKey`: the same message keeps its key until it is accepted.

Schema (additive): `agentThreadMessages.clientKey?` and one index. Rollback: revert the code; the field is
ignored.

Tests: `convex/agents/chat.test.ts`, "records a message sent again with the same key once". It checks one
message, one run, one model call and one thread. Another message, or the same key from another person, is
its own.

Also in Batch 08 (F06), the same per-submit key problem was found in five more chat entry points, each making
a new key on every submit:

- plan answers (`plans/plan-workspace.tsx`);
- the service builder, in two places (`services/builder.tsx`);
- Marketing chat (`marketing/chat.tsx`);
- help starters (`help/assistant.tsx`).

All five now use `useRetryKey`, and the server's existing Company Chat dedupe matches a retry.

## Batches 04–05 and finding 07: failure kinds, reporting, repeated-failure detection

Root cause of F07: about 60 calls ended in `.catch(() => undefined)`. Some hid a failed action the person had
taken:

- the inbox E and S shortcuts;
- the billing workspace refresh;
- the cancel flow's records.

The rest hid background failures nobody would ever see, even when they hit everyone.

What changed (`docs/reliability/04-errors.md`):

- **One vocabulary.** `convex/lib/failures.ts` defines the kinds, with a rule for each (retry now, later or
  never; severity), plus route and area sanitizers. `failureKind(error)` in `request-error.ts` reads the code
  first.
- **Shown when the person acted:**
  - the inbox shortcuts say "Not marked done" or "Not snoozed";
  - the billing workspace refresh is coalesced (`coalescedRefresh`, shared with Batch 02) and says when
    details may be stale, with "Try again".
- **Reported when it was background work.**
  - `useQuietly()` and `useReportFailure()` (`src/lib/app/report-failure.ts`) replace 37 silent catches in 23
    files. Only `server`, `unknown` and `network` are sent.
  - Limits: one report per failure per tab every 5 minutes; 20 per person every 10 minutes on the server.
  - A report holds no error words, ids or tokens. The person and company are one-way hashes.
- **Detected when it repeats.** The `client_failures` check opens `client_failure_repeated` when the same
  failure reaches 3+ people (a lost connection: 3+ companies) in 30 minutes. It needs staff at 3+ companies
  and closes 30 minutes after the last report. Reports are kept 7 days in the existing `opsSignals`; no new
  table.
- **Left as it was, with reasons:** 21 catches that are not failures, or are handled right after (listed in
  `04-errors.md`).
- **Applicant files.** The applicant file link no longer says "isn't available any more" for a file that is
  still being checked.

Schema (additive):

- `opsSignals.kind` gains `client_failure`;
- `opsSignals` gains optional `reporter` and `workspace` (hashes);
- the catalog gains the check `client_failures` and the kind `client_failure_repeated`.

Rollback: revert the code. Rows with the new kind would then fail schema validation, so delete
`opsSignals` rows of kind `client_failure` first. They are operational and kept only 7 days.

Tests:

- `convex/clientFailures.test.ts` (5):
  - sanitized and anonymous;
  - malformed or rate-limited reports dropped without failing the screen;
  - one person is not an incident, three people are, and it closes when reports stop;
  - refusals never count, and a lost connection needs three companies;
  - kept 7 days.
- `src/lib/app/report-failure.test.ts` (8):
  - the classification and its rules;
  - route and area sanitizing;
  - only watched kinds are sent;
  - the 5-minute gap;
  - bounded memory.

## Batch 12 (part): staff checks for the new states

The states added in Batches 02 and 03 must not wait unseen. Two checks join the existing operations checks
(`docs/operations/02-incidents.md`), with no new table:

- **`plan_payments`** (every 15 minutes):
  - `plan_payment_unconfirmed` (high, needs staff): a payment's outcome is still unknown an hour after it was
    marked unconfirmed, while `reconcilePayments` keeps asking Stripe.
  - `plan_payment_processing_long` (medium, waiting on the provider): a bank debit is still processing after
    10 days.
  - One incident per company. Each closes when the request settles.
- **`file_checks`** (every 15 minutes):
  - `file_check_held`: uploads held because their scan failed after its retries. They are grouped, since
    several at once usually means the scanner is down.
  - `file_check_stuck`: uploads still `checking` 30 minutes after their last change, because their scheduled
    check was lost.

Tests: `convex/reliabilityChecks.test.ts` (3):

- an unknown payment waits an hour, then opens and closes once it settles;
- a processing debit waits 10 days;
- held and stuck uploads are grouped separately, and a settled one closes.

They appear in Staff › Operations like every other incident. The evidence behind them (held files, screen
failures) is on Staff › Reliability (Batch 13).

## Batch 09: integrations and messaging

**Email attachments (the gap Batch 03 left).** An attachment received on a company's business email was
stored with no intake record, so it was served as a legacy file without a content check.

- `emailInbound.attachmentDone` now admits each kept attachment as `document`, from outside the workspace,
  source `email.attachment`.
- A file intake refuses is deleted at once and marked "not kept".
- The stored type is lower-cased, and `image/jpg` is stored as `image/jpeg`, so intake reads the type the
  receiving side allowed.
- `managedEmail.thread` gives each attachment its gate. The Inbox shows "(checking…)", "(check didn't
  finish)" or "(not accepted)" instead of a button that would fail.
- Test: `convex/managedEmail.test.ts`, through the real receive path (stubbed email service). A real PDF opens;
  HTML bytes sent as a PDF never get an address; a file is held while its check runs.

**Attachment downloads now survive a brief email-service outage.** A 503 or a dropped connection marked an
attachment "failed" for good, though the service keeps it for 30 days and a download only reads.

- `storeAttachments` leaves such an attachment waiting, counts the try (`attachments[].tries`, optional, so
  older rows are valid), and asks again after 1, 5 and 30 minutes (`ATTACHMENT_RETRY_MS`).
- It is marked failed once its tries run out, saying how often it was tried.
- A 404 (the service no longer has it) or any other refusal is not retried.
- **Check again.** An attachment whose check didn't finish shows "Check again" in the conversation
  (`fileChecks.retry`, the company's own files only). The thread gives its `retryId` only in that state.
- Test: `convex/managedEmail.test.ts`, "tries an attachment again while the email service is briefly down".
  One attachment recovers after two 503s, one gives up after four tries, and a 404 fails at once. The email
  is filed and readable throughout, and the recovered file is kept once.

**Reviewed, no change needed:**

| Area | What exists | Verdict |
| --- | --- | --- |
| Connection health | `mailboxes`, `google`, `connectors`, `quickbooks`, `texting`, `providerHealth`, `inboundProcessing`, `stuckSends` checks; `webhook_failed` signals | Each integration already raises an incident with an owner action. |
| Agent run limits (Batch 08 remainder) | `agents/runtime/loop.ts` `checkpoint`: step limit, per-run cost budget, timeout, the agent's daily budget, kill switches and plan checks before every model turn; `sweep` fails a run quiet for 15 minutes | Bounded. |
| Model call retries | The Anthropic SDK retries twice. OpenRouter generation is not retried by `providerFetch`, by design: a lost generation is uncertain and may already be billed. | Left as is. A loop-level retry would multiply calls and AI charges. |

## Batch 10: tenant isolation

`convex/reliabilityIsolation.test.ts` calls every entry point this work added with another company's id or
record. Each is refused with "not found", and nothing is read or changed:

- `drafts.mine`, `drafts.save` and `drafts.clear`;
- `fileChecks.retry`;
- `clientFailures.report`;
- `agentChat.send` with a client key;
- `billingWorkspace.checkPayment`.

The staff queries added here (`clientFailures.recent`, and the `fileChecks.overview` screen) refuse company
members (`convex/clientFailures.test.ts`, `convex/fileIntake.test.ts`).

### Platform-wide scan for cross-company access (all ~1,000 public functions)

What already existed, and still holds:

- `convex/guard.test.ts` fails the build if any public function skips `convex/lib/builders.ts`.
- Unauthenticated reads (`publicQuery`) are limited to reviewed files.

Four static scans were run over every company, manager and owner function. The scripts are kept in the
session scratchpad, not the repository; the lasting rule is the guard below.

| Pattern | Hits | Verdict |
| --- | --- | --- |
| A record loaded by an id from the request, then used without comparing its `companyId` | 0 | Consistent everywhere. |
| A `patch`, `delete` or `replace` on a request id with no load first | 0 | — |
| A lookup by a request id through an index that isn't company-scoped | 7 | 6 are safe: they check the row's company, or only take a fresh upload. **1 bug: `migration.addFile`.** |
| A request record id stored without being loaded or passed to an ownership helper | 7 | All are checked (`owned`, a company comparison loop, or matched against the company's own rows). |

**Fixed: `migration.addFile` could reach another company's file.** It loaded the file with
`ctx.db.system.get`, not `freshUpload`, so a manager who had another company's file id could:

- **delete it:** a refused name, such as `x.xlsx`, deleted the file before anything else was checked;
- **read it:** a `.csv` name took the file into their own import, where its rows are read and shown;
- **confirm it exists:** the "That file was already added" answer did this for another company's import file.

Now:

- it takes only a fresh upload that no record keeps, like every other upload path;
- "already added" is said only for the company's own file;
- anything else is "That upload was not found".

Batch 09 also closes a related gap. Email attachments had no record that `freshUpload` could see, so for two
hours after arrival one could be taken by its id. They now have an intake record.

**New guard:** `rawUploadViolations` (`convex/lib/guard.ts`, tested in `convex/guard.test.ts`).

- A public function may read, address or delete a file by an id from its arguments only after `freshUpload` or
  file intake has taken it.
- Internal functions are exempt, since they are handed ids the backend stored itself.
- It passes on the whole tree now and fails on the old `migration.addFile`.

Test: `convex/migration.test.ts`, "takes only a file just uploaded". Another company's import file and contract
can't be read, taken or deleted. The company's own file still says "already added". A file older than two
hours is refused. The test fails on the old code.

Not covered by these scans: authorization logic that isn't a direct id lookup, such as role rules inside
handlers. PR #312 and the backend journeys cover those.

## Batch 13: Staff › Reliability

`/staff/reliability` (`src/components/staff/reliability.tsx`, in the Platform group of the staff navigation):

- **File intake.** Whether a virus scanner is set up, said plainly ("not set up": files are recorded "not
  scanned", never described as safe). It also shows the week's counts and each held or refused file, with its
  source, declared and detected type, size and reason. There is no address to open a file. "Check older files"
  starts the legacy type check (admins only; safe to start again).
- **Screen failures, last 24 hours.** From `clientFailures.recent`: reports grouped by area, kind and route,
  with reports, people and companies counted from the one-way hashes. No text, no ids and no names exist to
  show.

Incidents raised from both stay on Staff › Operations. This page is the evidence behind them.

Tests:

- `src/components/staff/reliability.test.tsx` (2): what the page says, and that it shows no addresses;
- `convex/clientFailures.test.ts`: grouping, the 24-hour window, and that it is staff-only;
- `convex/fileIntake.test.ts`: the staff intake view and the legacy check, and that both are staff-only.

## Batch 14 (part): failure simulation

Each scenario takes a dependency down, then brings it back. It checks four things:

- nothing a person made is lost;
- nothing unchecked is handed out meanwhile;
- staff see one incident, not one per record;
- recovery needs no data repair.

Synthetic companies and files only; no provider is called.

| Scenario | Test | What it shows |
| --- | --- | --- |
| Virus scanner down, then back | `convex/failureSimulation.test.ts` | Three uploads from two companies are each tried 4 times, then held. They are kept and no address is given. One `file_check_held` incident ("3 uploads are held"). A company can retry only its own files. The incident narrows as files clear and closes by itself. |
| Email service busy while attachments download | `convex/managedEmail.test.ts` | The email is filed at once. Attachments wait and retry, then are stored once or marked failed after 4 tries. |
| Stripe answer lost during a plan payment | `convex/billingWorkspace.test.ts` (Batch 02) | Shown as unconfirmed and settled from Stripe's record, never paid twice. |
| Several companies' screens failing at once | `convex/clientFailures.test.ts` (Batches 04–05) | One incident, rate-limited reports, closed when the failures stop. |
| Google answering 503 to two companies' work | `convex/failureSimulation.test.ts` | Work waits 30 s, 2, 8 and 32 minutes, then stops after 5 tries with its payload kept. One `google_job_failed` incident per company. Queuing the same work again reuses the job by its key, runs it once, and the incidents close. |
| Telnyx rate limits, errors and lost answers across a 60-text burst; shuffled and repeated delivery reports | `convex/telnyxStress.test.ts` (existing) | Never sent twice, never wrongly failed, never stuck. |
| Intuit's transient failures, an ended authorization, and reconnecting | `convex/quickbooks.test.ts` (existing) | Retried and reported without disconnecting. An ended grant asks the Owner to reconnect, and reconnecting restores it. |

Not done:

- load or performance testing against a deployed backend (none is available here);
- ~~an end-to-end test that also drives the real Google executor against a fake Google~~: done after PR #325 in
  `convex/googleOutage.test.ts`. The real worker and calendar executor write to a fake Google that answers 503: each
  unanswered write is settled as uncertain (never written blind in a loop), backs off 30 s, 2, 8 and 32 minutes, stops
  after 5 tries with no call after the last, raises one incident per company; on recovery the same jobs finish once
  and each meeting is exactly one event in Google.

## Section 18: AI security and authorization

Audited against the agent runtime (`docs/agents/runtime.md`). Every requirement, where it is enforced, and what
changed:

| Requirement | Where | State |
| --- | --- | --- |
| Server-side tool authorization | `agents/runtime/gate.ts` `runToolCall`: the agent's own tool, stop reasons, schema, once, level, review, holds | Existed |
| Workspace isolation | Every run and tool carries `run.companyId`. A scan of all agent tools found no record loaded by a model-supplied id without a company check (links from an already-checked record only). | Existed; checked |
| Role-based execution | Workspace and app-action tools act as the requesting person, at their current role and areas (`tools/workspace.ts` `actingNow`). **New:** every tool, the agent's own included, now also checks that person (below). | Strengthened |
| Subscription entitlement | `loop.ts` checkpoint: `agentVerdict` and `mayRun` (plan, billing, credits) before every model turn | Existed |
| Action-specific permissions, approvals | `lib/authority.ts` levels; three actions can never go past "Ask me first"; `PERSON_ONLY` decisions are not actions | Existed |
| Execution budget | Step limit, run budget, timeout, the agent's daily budget, the company's $20 a day | Existed |
| Sensitive action confirmation | Money without Owner limits, a price the rules didn't produce, and a recipient not on the record all wait for a person; money and prices for the Owner only | Existed |
| Tool argument validation | `check(tool.input, …)` before anything else; `use_agent_tool` arguments parsed and checked the same way | Existed |
| Agent memory isolation | Entity memory is per record (a person's chat is its own record); company-wide memory and rules only from the Owner's own chat with no outside text (`tools/memory.ts`); restricted memories only on their own record | Existed |
| Knowledge Base access | `lib/knowledge/retrieve.ts`: an agent reads only entries listed for it, never Owner-only ones, and only external-safe entries for anything a customer will read | Existed |
| Untrusted content | Outside text is wrapped as data (`runtime/safety.ts` `untrusted`); it can't set company memory or rules, and a send to anyone not on the record waits for a person | Existed |
| **Permissions read again before delayed and scheduled work** | **New `agents/runtime/person.ts`.** A run a person asked for, and every follow-up (up to 30 days) and repeating task (up to a year) from it, stops once that person is removed or loses access to the agent's area: at the gate before every tool call, before every model turn, before an approved proposal is carried out, and when a repeating task fires (it then stops for good, with `stoppedWhy`). Before, only the workspace tools re-checked the person; the agent's own tools (a message, an offer) still acted at the Owner's levels for someone who had left. | **Fixed** |
| **Cancellation** | Agent chat's Stop, deleting a chat, pausing, both kill switches, stopping a routine. **New:** Stop and delete also withdraw what the run proposed and nobody decided (`approvals.ts` `withdrawRunProposals`). Before, a stopped chat's proposal could still be approved and carried out. | **Fixed** |

Tests: `convex/agents/personAccess.test.ts` (6). Four of them fail on the code before this change: removal, a
taken-away area, an approval decided after the person left, and a follow-up and a routine. Schema: additive
`agentRoutines.stoppedWhy?`.

## Section 23: Authentication and administrator protection

Audited across Owner and staff changes. Every requirement, where it is enforced, and what changed:

| Requirement | Where | State |
| --- | --- | --- |
| Multi-factor enforcement | Staff: second factor on every console call, and a fresh one for sensitive writes (`lib/support/access.ts`). Companies: the Owner's team rule (`teamSecurity.ts`, `lib/access.ts`). Both wait on a sign-in plan with second factors (docs/operations/08-sign-in-security.md). | Existed |
| **Recent sign-in for sensitive Owner changes** | **New `lib/recentSignIn.ts`.** It covers raising a role, inviting a Manager, API keys, partner access, widening a connection, webhook addresses and secrets, Support's Manage access, turning the two-step rule off, and texting and job-system keys. Before, only handing over the company asked. A session taken over hours after sign-in could mint a key or invite a new Manager, and keep access after the password changed. Taking access away never asks. | **Fixed** |
| **Asking the person in the app** | **New "Confirm it's you"** (`src/components/app/confirm-sign-in.tsx`), opened by `useRun` and `useConfirm` on the code `recent_sign_in`. The person confirms a factor, it is recorded for the session, and the request goes once more. | **New** |
| Session revocation | A removed member is refused on their next call (`requireMember` reads the row every time). Removing staff ends their support sessions (`staff.remove` `endSessionsOf`). Ending Support's Manage access drops open sessions to View. | Existed |
| Role changes | Recorded (`member.role_changed`, `member.areas_changed`; staff `staffAudit` "role"); Owner only, never inside a support session; raising now needs a recent sign-in | Existed; strengthened |
| Disabled team members | Status `removed`; their agent work stops too (section 18) | Existed |
| Admin support sessions | Need a second factor confirmed in the last 10 minutes to start, switch to Manage, extend or reveal. They last an hour, act as "Selestial Support", never as the Owner, and write only where opened by name. | Existed |
| Account recovery | By the sign-in service. Staff lock-out: `staff:grant` from the backend console, and that addition now has an audit row (it had none). | Existed; fixed the missing row |
| Subscription management | Owner only; every plan change, cancellation and payment is a recorded intent or request with who asked. Cancelling deliberately does not ask for a fresh sign-in, so it is never harder to cancel than to join. | Existed |
| Data deletion and exports | Requests are verified and worked by staff with the `records.destroy` capability, which needs a fresh second factor. Each step is logged on the request (`trustRequests.actions`) and the deletion run. | Existed |
| Sensitive configuration and credentials | Permissions and agent pauses: `controlChanges` with before and after. Credentials: `*.connected`, `*.disconnected`, `quo.key_rotated`, `api_key.*`, `webhook_endpoint.*`, `integration.*` events. | Existed |

Tests: `convex/recentSignIn.test.ts` (5). The four Owner tests fail on the code before this change: no refusal
carried `recent_sign_in`, and none of these changes asked. The staff test fails without the new audit row.

Not verified on a real backend: the Owner's emailed-code confirmation. The check to run once is in
docs/operations/08-sign-in-security.md.

## Sections 15 and 30: one execution lifecycle, and Staff › Operations › Agent health

Revalidated: each runtime kept its own status (agent runs: queued, running, waiting_approval, done, failed,
stopped; Selestial AI's chat runs: queued, running, awaiting_approval, needs_input, completed, failed, stopped), and
"stopped" meant four different things (a person's Stop, a limit, the plan, the model declining).

- `convex/lib/executionLifecycle.ts` names both runtimes' records with the eleven states (queued, running, waiting,
  awaiting approval, interrupted, recovering, partially completed, completed, failed, cancelled, needs attention).
  No second state is stored. Partially completed is read from the run's own steps: it ended early after carrying
  out at least one action.
- `agentRuns.endReason` (additive): why a stopped or failed run ended (cancelled, limit, not_allowed, interrupted,
  provider, declined), set at every place a run ends. Older runs have none and read as needs attention.
- Staff › Operations › Agent health (`convex/agentHealth.ts`, `src/components/staff/agent-health.tsx`): a card per
  agent and Selestial AI over seven days: active, awaiting approval, completed, failed, partly done, interrupted,
  needs attention, cancelled, average time, credits charged (apart from Selestial's model cost), resumed runs that
  then finished, and the last problem. With nothing finished a card says "No recent runs", never a rate.
- A run's account: what started it, who authorized it (or "nobody: the agent worked on its own"), the credit, how
  it ended, whether a retry is safe and why, what is still waiting, and the timeline as action names, decisions and
  the gate's words. Never the goal, transcript, inputs or outputs.
- Recovery actions, staff with "Recover agent work" only, each checked on the server and recorded as a security
  event and in the company's history: **Cancel** (an active run; its proposals are withdrawn) and **Resume from
  checkpoint** (only a run that was interrupted or lost its model provider, at most twice, within three days, and
  not while another run works on the same thing). A turn cut off mid-call is closed first with what really happened
  to each call. There is no repeat button.
- Tests: `executionLifecycle.test.ts` (4), `agentHealth.test.ts` (4), `agent-health.test.tsx` (2).

Not built here: reconcile and credit review buttons on the run sheet. Those already exist where the record is
(Operations incidents for unconfirmed messages and unsettled credit), and the account says which state each is in.

## Sections 13, 14 and 16: revalidated, mapped onto existing records

**Section 13 (transaction integrity).** Selestial's own billing and companies' customer payments stay separate
systems (`convex/lib/billing` with Autumn and Stripe Billing; `convex/lib/finance` with Stripe Connect and Square).
The required payment states map onto what exists, without a second state system:

| Required | Plan payments (`billingRequests`, batch 02) | Customer payments (`lib/finance/schema.ts`) |
| --- | --- | --- |
| Initiated | `pending` | `awaiting_customer` on a started card payment |
| Awaiting customer action | `needs_action` | `awaiting_customer` |
| Awaiting bank approval, processing | `processing` | `processing` (bank debit) |
| Confirmed | `done`, and the invoice is paid only when Stripe marks it `paid` | `succeeded` |
| Declined, failed | `failed` | `failed` |
| Cancelled | (Stripe's invoice state) | `canceled`, `voided` (manual entry) |
| Unconfirmed, reconciliation required | `unconfirmed`, reconciled every 15 minutes | `checking` |
| Refunded | (Stripe's invoice and credit state) | refunds: `sending`, `pending`, `succeeded`, `failed`, `checking`, `recorded` |

An uncertain answer becomes `unconfirmed` or `checking` and is read from the provider, never charged again
(finding 01; Stripe calls carry an idempotency key).

**Section 14 (credits and communication accounting).** Every billable execution has a record with its lifecycle:
AI work in `aiExecutions` (pending, reserving, reserved, then completed, failed, canceled or expired, with
settlement and a history of each step), texts and emails in `messagingCharges` (estimated, reserving, reserved,
pending, captured, released, refunded). A retry keeps the same charge ("a retry is never a second charge" in
`convex/messaging.ts`). An agent run is charged only if it ends done; a resumed run whose hold lapsed opens a new
charge under the next attempt, so it is charged once. The provider's cost (`costMicros`, provider cost records) is
kept apart from what the company is charged. Unsettled charges have detectors (`ai_billing`,
`messaging_billing`). No code change was needed.

**Section 16 (agent-specific recovery).** Identifiers already persist per request: `agentRuns.dedupKey` (one
run per event), one active run per agent and record, the gate's once-per-call key, `messages.dedupeKey`, agent
chat `clientKey` (finding 06), Selestial AI's per-action `idempotencyKey`, and keyed records in each agent's own
tables (Sales, Quality, Retention, Recruiter, Prospector, Marketing, Care). A retry or resume goes through the
same checks as new work: kill switches, the agent's level, the plan and credits.

## Sections 17, 19 and 20

- **17, loop prevention.** An identical call (same tool, same input) three times in one run is refused; two
  refusals pause the run. Every limit pause says what the run finished. Handoff depth and A→B→A were already
  refused.
- **19, integration health.** One vocabulary (healthy, delayed, degraded, connecting, reconnection required,
  permission required, disconnected, disabled, temporarily unavailable) on every live integration card, read
  from existing state, with a notice of what pauses and what still works.
- **20, circuit breakers.** Selestial's own text and email providers: five "try later" answers pause sends for
  everyone; sends are held (words kept, attempt not counted), a test send goes at growing intervals, and the
  first success sends the rest. Never switched to another provider. Sign-in codes are never held. A send trying
  more than 20 hours is not held again (inside the 24-hour replay window). Staff see a `provider_paused`
  incident. For AI, the opt-in OpenRouter stand-in (`OPENROUTER_API_KEY`, `convex/lib/ai/claude.ts`) already retries
  once when Anthropic is down, reaching the same Claude models; no other automatic switch was added (section
  20's rule on privacy and cost).

## Section 27: one Reliability & security area, at the existing addresses

Nothing new was built beside Operations. The staff navigation now groups **Operations**, **Reliability** (screen
failures and file intake), **Security** and **Key health** under one heading, "Reliability & security"
(`src/components/staff/nav.ts`), and Operations links to the other three under its tabs. The recommended sections map
onto what exists:

| Recommended | Where it is |
| --- | --- |
| Overview | Staff › Operations (now with the section 28 figures) |
| Incidents | Operations › Needs attention, and each area's tab |
| Agent health | Operations › Agent health (section 30) |
| Integrations | Operations › Connections, the Providers panel on the overview, Key health |
| Security | Staff › Security (section 31) |
| Recovery | Operations › Agent health (resume and cancel), Recovering automatically on the overview |
| Audit history | Operations › Activity (incident history), Staff › Security (staff actions, as security events) |

No address changed, so links and bookmarks keep working.

## Section 28: the platform's condition in figures

`convex/reliabilityOverview.ts` (staff only) and `src/components/staff/reliability-figures.tsx`, at the top of the
Operations overview. Every figure is counted from records, bounded, says when it hit its bound, and links where to look
next:

| Figure | From | When there is nothing to measure |
| --- | --- | --- |
| Platform availability | **Not measured here**: the uptime workflow probes from outside. The backend's own `/health` self-check is shown beside it. | always "Not measured here" |
| Active companies | companies not deleted or closing | — |
| Affected companies | open incidents with a company | — |
| Successful operations, 24 h | sends delivered or sent, billing requests done, agent runs completed, against those that failed and screen failures | "Collecting" |
| Failed operations, 24 h | the same failures, itemized | — |
| Error-free sessions | **Not measured**: sessions are not tracked; failures are (sampled) | always "Not measured here" |
| Agent completion, 7 days | the section 15 lifecycle over agent and Selestial AI runs | "Collecting" under 5 finished runs |
| Pending recovery | incidents recovering automatically, agent runs that ended early in three days | — |
| Unconfirmed financial transactions | billing requests unconfirmed or processing, AI and messaging charges not yet settled | — |
| Failed communications, 24 h | failed sends | — |
| Integration availability | the latest provider probe per provider, paused senders, open connection incidents | "Collecting" with no probe in a day |
| Security warnings, 24 h | warning-level security events, open security incidents | — |

Beside them: failures per hour over the last day (one series, a tooltip and a table view), open incidents by
severity, a provider matrix, and deployment health (backend, release, self-check). Tests:
`convex/reliabilityOverview.test.ts` (an empty backend shows nothing as healthy; counts come from their records) and
`src/components/staff/reliability-figures.test.tsx`.

## Section 29: incident phases, reach, reopen count and release

Incidents already grouped repeats under one record (by key), grouped one provider failing for several companies under
a shared incident, and recorded first and last seen, occurrences, recovery attempts, impact, assignee and history.
Added:

- `reopens`: how many times it was found again after being resolved (it used to reset `openedAt` with no count);
- `release`: `SELESTIAL_RELEASE` on the backend when it opened or reopened (unset, nothing is recorded);
- phases, read from the incident (`incidentPhase`): Detected (new, nobody on it, under 30 minutes), Investigating,
  Recovering, Reopened, Monitoring (resolved in the last day: found again, it reopens), Resolved;
- reach (`incidentScope`): one company, several companies (a shared failure, with the count affected), or platform-wide,
  so a single company's configuration problem reads differently from a widespread failure.

The incident panel shows the phase badge, the `INC-` reference, the reach and the release. Tests:
`convex/lib/operations/incidents.test.ts` and `convex/operations.test.ts`.

## Section 32: tracking what fails, end to end

What already existed: `onRequestError` (server rendering, logged with a failure reference and no request contents),
screens reporting failures they could only report (`convex/clientFailures.ts`: kind, area and route; one-way hashes of
who and which workspace; once per five minutes per tab; 20 per person per ten minutes; kept seven days), provider
callbacks that threw (`webhook_failed`), hourly provider probes, the detectors (agent work, chat runs, sends, inbox and
integration authorization, Google, QuickBooks, texting, AI and messaging billing, plan payments, file checks, company
deletion, knowledge erasure), incidents, staff alerts, `/health` and the outside uptime monitor.

Gaps closed:

| Was missing | Now |
| --- | --- |
| A workspace screen that failed to render was shown a recovery page but reported nothing | `src/app/(product)/app/error.tsx` reports it (`app.render`) through the same path, only when a Convex client is there (`useReportFailureIfConnected`): the page must still render when the providers above it are what failed, which `recovery.test.tsx` checks |
| Exceptions outside rendering and promises nobody awaited | `src/components/app/unhandled-failures.tsx`, mounted in the workspace, reports them (`app.unhandled`). Never another origin's scripts (extensions), the browser's ResizeObserver notices, aborted requests, or anything that isn't an Error |
| Scheduled functions that failed | the `scheduled_functions` check reads Convex's own record of them: three failures of the same task in an hour opens one incident (high at ten), closes an hour after the last. Names and counts only: the error text can carry a customer's data and is never copied |

Correlation: a page that failed on the server shows the person the same `S-` reference the server logged
(`src/lib/app/failure-reference.ts`, the framework's digest and nothing else), so support can find the log line; an
incident carries its `INC-` reference into staff alerts and support requests. A screen's own failure report carries no
reference (it holds kind, area and route only), so it is matched to incidents by fingerprint, not by id. No browser
event is written unless it is a failure of a watched kind, and those are deduplicated before they are sent.

Tests: `reliabilityChecks.test.ts` (scheduled functions), `unhandled-failures.test.tsx` (2),
`report-failure-connected.test.tsx` (2: sent through a client; nothing sent and nothing thrown without one). The
unhandled listener reads an error's words only to drop browser noise, so it is on the reads-without-showing list in
`src/lib/app/error-words.test.ts`.

## Section 33: alerts staff can configure

Immediate (critical incidents: texted to confirmed phones as well as emailed) and grouped (one email per person per
five-minute run) alerts already existed, on Selestial's own senders, never charged to a company. The outside uptime
workflow alerts even when this backend is down. Added (`convex/alertSettings.ts`, `convex/lib/operations/alertSettings.ts`,
panel at the bottom of the Operations overview):

- **threshold**: the least serious incident needing staff that alerts (critical, high — the default — or medium).
  Critical always alerts, whatever is set;
- **recipients**: every active admin and support member (default), or chosen staff. If everyone chosen leaves, alerts
  fall back to the default rather than reach nobody;
- **texts** for critical incidents, on or off;
- **cooldown** (default 60 minutes): an incident that reopens within it of its last alert doesn't alert again. Critical
  is never held.

Every staff member can read the settings and who receives alerts; only a staff admin changes them, and each change is
a `staff.alert_settings_changed` security event. Tests: `convex/alertSettings.test.ts`,
`src/components/staff/alert-settings.test.tsx`.

## Section 34: performance

**No measured baselines.** There is no deployed backend or browser session in this environment to measure load
times, navigation or save acknowledgement against the proposed targets, and none was invented. What was done is a
read of the code for unbounded work:

- `hiringOffers.agreementCompleted` scanned every offer on each signing callback: now an index on the envelope;
- `setupProgress.catchUp` read up to 5,000 setups every hour and skipped the old ones: now an index on when setup
  started, reading only the 60 days it follows;
- `quo.connect` and `quo.selectNumbers` read up to 5,000 Quo connections and would have let a duplicate number through
  past them: now only connections still holding numbers, by status, without a silent cap.

Follow-up (after PR #325): the four sweeps that walked a whole table in one step now read a page at a time and
schedule the next page, the way `retentionWork.sweep` already did:

- `notifications.hourly`: 50 companies a page; every page judges the run's first moment (`at`), so a page that runs a
  little later still decides "Monday 7 AM" the same way;
- `recruiterInbox.sweep`: connected inboxes, then those in error, by the `by_status` index, 200 a page; disconnected
  and expired ones are no longer read at all;
- `retentionInbox.sweep` and `prospectorInbox.sweep`: connected inboxes only, by `by_status`, 200 a page.

`convex/boundedSweeps.test.ts` makes each cross a page boundary (201 inboxes, 51 companies) and checks every row is
reached once and closed inboxes never are.

The `.collect()` calls were read one by one (41). Most read a naturally small set: one company's members or
permissions, one job's assignments, one payout's lines, one case's actions, this month's billing intents. Three grew
without limit and are now bounded:

- Staff › Finance read every billing account of every environment at once: now this environment's accounts by index,
  at most 4,000, and past that the figures say they are a floor ("Only the first 4,000 accounts were read") instead
  of the page failing;
- the presenter readiness check read every retired run ever: now only those still being emptied, by a new
  `presenterRuns.by_status_purged` index, at most 100;
- search audits kept the last 30 by reading all of them: now it reads 80 at most.

Still as they were: about 160 bounded `take(2000+)` reads, and a partner's lifetime ledger (`partners.ledgerOf`),
which grows with that partner's commissions over years. No baseline was measured: that still needs a deployed
backend.

## Section 35: regression scenarios

Mapped in `docs/reliability/35-regression-map.md`: every scenario the programme listed, the test that covers it, and
the gaps. Most are covered by existing tests; the gaps that remain are mostly browser journeys (blocked on a
development Clerk key) and a few UI-only paths.

## Section 37: backup and disaster recovery

Reviewed what exists against what has been checked (`docs/operations/11-disaster-recovery.md` › 1). Findings:

- **Backups and file preservation are configured on paper only.** Nobody has confirmed from a development
  session that `stoic-gazelle-731`'s scheduled backups are on, how long they are kept, or that they include file
  storage. These are owner actions (the configuration checklist in `99-report.md`).
- **Restoration** (`convex/restoration.ts`: lock down, verify, reconcile, release) was rehearsed on a throwaway
  backend on December 6. It has not been rehearsed with a production backup into a new deployment.
- **Rollback, schema compatibility, migrations, failed scheduled work, integration reconnection**: each has a
  mechanism and a detector, listed with its evidence. No code change was needed. The gaps are verification
  that only the Owner can do.
- New runbooks, each with how you'll know, what still works, what stops, do, don't and after, for ten
  scenarios: sign-in (Clerk) outage, Convex outage, Stripe outage, messaging provider outage, AI provider
  outage, failed deployment, corrupted or inconsistent records, accidental customer deletion, security
  incident, and missing integration credentials. Each claim was checked against the code (for example
  `support.exit`, Stripe `Idempotency-Key`, the OpenRouter stand-in, `clients.restore`).
- `scripts/runbooks.test.mjs` (4 tests): every scenario has a runbook; every file, incident kind and
  `restoration:` command the runbook names exists. A renamed detector or file breaks the test, not the runbook.

No restoration test was run against production. None will be: rehearsals use a new deployment and synthetic
data.

## Section 36: release gates that cannot pass without running (finding 04)

Revalidated: the journeys job printed a warning and reported **success** when `CLERK_SECRET_KEY` was missing
(every step had `if: steps.key.outputs.run == 'true'`). `2b50d42` had put that back so a required check that
cannot pass would not stop production deploys. Both problems are real; this keeps deploys flowing and stops
the false green.

- **Configuration job** (`Backend journeys: configuration`, `journey-evidence.mjs state`): reads whether the
  secret is set (`secrets.X != ''`, never the value) and the event. `ready`, `missing_configuration`, or
  `untrusted` for a fork's pull request (development credentials are never offered to it).
- **Journeys job** starts only on `ready` (job-level `if`), so without the key it is *skipped*, not green. No
  step inside it skips itself. Preflight refuses a production key; `verify` binds both reports to the commit.
- **Release readiness** (`scripts/release-readiness.mjs`): runs last with `if: always()`, writes a summary table
  (passed, failed, did not run, missing configuration, pending manual verification), fails on a real failure.
  Missing journeys configuration fails it only once the repository variable `REQUIRE_BACKEND_JOURNEYS` is
  `true`: reported first, enforced after the owner switches it on.
- **Release gate**: `DEFAULT_REQUIRED_CHECKS` adds "Release readiness". Backend journeys are not listed by name
  (a skipped job would stop every deploy before the key exists); their failure reaches the gate through
  readiness.
- **No zero-test passes**: `scripts/test-evidence.mjs` reads Vitest's JSON report: every test file in the
  repository ran, each passed something (two snapshot-only files are named with reasons), no `.only`, at least
  4,000 passed, skips stay a handful. Smoke fails under its 55 checks (38 before main added the waitlist and pricing checks) or with no script to scan. The
  interaction runner fails if fewer checks ran than it defines; its fixture probe is refused in CI.
- Branch protection guidance changed: require Release readiness, not Backend journeys (GitHub counts a skipped
  job as passing for branch protection).

Tests: `scripts/release-readiness.test.mjs` (14), `scripts/test-evidence.test.mjs` (10),
`scripts/journey-evidence.test.mjs` (updated). Docs: `docs/launch/release-checks.md`.

Not verified here: the workflow has not run on GitHub yet from this branch (it runs on push). The journeys
themselves still need the development key.

## Section 31: Security event monitoring

**New.** Before this there was no place to see security events across companies. They were spread across each
company's own history, the staff audit, support session logs and incidents. Some were not recorded anywhere:
- a refused webhook signature;
- an API request with a malformed key;
- a sign-in confirmation with a token that isn't genuine.

| Requirement | Where | State |
| --- | --- | --- |
| Capture | One `securityEvents` table (additive). `recordEvent` copies the company event types the catalog names. Direct signals come from webhooks, the API, sign-in confirmations, file checks, staff audit, support sessions and abuse incidents (`convex/lib/security/catalog.ts`). | **New** |
| Organize | Eleven categories, three severities, counts per day and week. Noisy signals are counted per hour, not a row each. | **New** |
| Access | Staff › Security, staff admins only; other staff are told so; anyone else gets "Not found." | **New** |
| Privacy | Ids, kinds and an allowed list of facts only. No tokens, keys, addresses, messages, file names or typed reasons. A webhook route is cut to two segments. Tested. | **New** |
| Retention | 395 days, deleted daily in batches | **New** |
| Not capturable | Refusals inside the record's own queries and mutations: a refused mutation keeps no writes, and a query writes nothing. Failed passwords and codes, which the sign-in service checks. Documented in docs/operations/10-security-events.md. | Documented gap |

Tests:

- `convex/securityEvents.test.ts` (8): each source, what is never kept, hourly counting, admin-only access and
  retention.
- `src/components/staff/security.test.tsx` (3).

## Section 24: SMS, email and notification infrastructure

Audited against the one sending policy (`convex/lib/messaging/policy.ts` `checkSend`), checked when a message is
planned and again in `messaging.claim` at the moment it goes, and against every direct provider call.

| Before sending, verify | Where | State |
| --- | --- | --- |
| Company authorization | `company_suspended`, `sender_not_ready`, `no_plan` | Existed |
| Agent permissions | `agent_paused`; the runtime gate and levels before a message is planned (section 18) | Existed |
| Recipient validity | `no_address`, `not_registered` | Existed |
| Consent and eligibility | `no_permission`; `conversation_owned` | Existed |
| Suppression | `suppressed`; STOP, complaints and a carrier's opt-out (Telnyx 40300) become suppressions | Existed |
| Sending windows | `quiet_hours` (held, sent when they end, asked again then); Recruiter's own sending hours | Existed |
| Available balance | Held with its content kept while the messaging balance doesn't cover it; nothing charged | Existed |
| Business record status | At send time, per kind: applicant and interview (`sendProblem`, `interviewChanged`), cleaner links and follow-ups, Care, invoices, Jobber quotes, bookings, Retention, Quality, Sales records; Dispatch texts carry a job or offer link that ending or cancelling closes | Existed; **test added** |
| Existing attempts | `dedupeKey` on every message; a provider's lost answer is `unconfirmed` and reconciled inside the replay window, never resent blindly | Existed |
| Still relevant | The same send-time checks; a refusal is final (`not_sent`, with its words) | Existed |

States: `queued`, `held` (scheduled or waiting), `sending`, `sent` (accepted by the provider), `delivered` (only on
the provider's delivery evidence), `failed`, `unconfirmed`, `not_sent` (refused, suppressed or cancelled, with the
policy code). A draft or a message awaiting approval lives in Approvals or a draft until it is planned.

Direct provider calls outside `messaging.ts` were each checked: Selestial's own mail (invitations, support replies,
staff alerts, data-rights requests, notices to members, partner notices, the growth inbox under its own policy),
platform texts, and the e-signature envelope for an accepted offer, which a manager sends and which re-checks the
offer first. None sends a company's message to its customers, cleaners or applicants around the policy.

New test: `convex/compliance.test.ts`, "never sends a held visit reminder once the visit is cancelled". The
reminder is held for quiet hours with its job link, the visit is cancelled, and when quiet hours end it is
`not_sent` ("The link was closed before the text went out.") and nothing goes.

## Section 26: shared customer-facing recovery components

Before this, batch 11 built recovery pieces inside the batches that needed them, and four builders each kept their own
save status. What section 26 lists, and where it is now:

| Component | Where | State |
| --- | --- | --- |
| Inline save indicator: Saving…, Saved, Waiting for connection, Changes need attention | `src/components/app/save-indicator.tsx`, used by the booking, services, recruiter form and sales builders (each had its own words, and none said "Waiting for connection") | **New, adopted** |
| Connection notice: "Reconnecting to Selestial" | `src/components/app/connection-notice.tsx`: the section's words, a calm lavender line instead of a warning band, still only after three seconds, and still warning against submitting twice while a request is on its way | **Changed** |
| Partial completion card: "3 of 4 tasks completed" | `src/components/app/partial-completion.tsx` on Home's agent work once a batch settles. Counted from the tasks' own states (cancelled and not-on-plan tasks don't count), with the first waiting task's own action | **New** |
| Integration recovery card | `src/components/app/integration-recovery.tsx` in an integration's sheet when its health needs someone: mark, status, explanation, what is paused (the server sent it, the screen didn't show it), and the existing connect control moved into the card | **New** |
| Operation progress | `src/components/app/operation-progress.tsx`: the steps the server recorded, each with how it went (read out for screen readers) and when. No percentage and no timer. Home's task card and task detail use it. A search found no screen that simulates progress | **New, adopted** |
| Persistent recovery notification | `convex/lib/activation/notices.ts` `keepNoticeInApp`, used by `lib/operations/notify.ts`: one in-app notice per problem, changed as it changes (worse, escalated, fixed) instead of one notice per step. When fixed or when the person must act, it is marked unread again. Problems first told under the older keys keep their own notices. Schema: `memberNotices.updatedAt?` (additive) | **Changed** |

Tests: `src/components/app/recovery-components.test.tsx` (8); `convex/recovery.test.ts` now checks the fixed notice is the
same row, unread again, and the only one; `convex/reviewStaff.test.ts` counts every notice, so closing a problem adds none.

## After PR #325: bounded reads, a Google outage through the real worker, browser checks

- Bounded reads: see Section 34 above (four paged sweeps, three bounded reads, `convex/boundedSweeps.test.ts`).
- Google outage end to end: `convex/googleOutage.test.ts` (Batch 14 "Not done" item closed).
- Browser checks (`tests/interaction/run.mjs`, the "Interactions in a browser" CI job), eight new, over the real
  components in Chromium:
  - recovery components: a save waiting for the connection offline and back; the reconnecting notice's three-second
    wait, its "request still on its way" warning and leaving once online; partly done work counting only tasks that
    will run and linking to the blocker; a connection to fix naming what is paused, its action by keyboard; steps
    read aloud as Done/Failed/Waiting, never a percentage; no sideways scroll on a phone while offline;
  - leaving unsaved edits (`useUnsavedWarning`): a link out asks, Keep editing keeps the words, Leave goes, a link
    within the page never asks; closing the tab with edits brings the browser's own confirmation, a clean form closes
    freely.
