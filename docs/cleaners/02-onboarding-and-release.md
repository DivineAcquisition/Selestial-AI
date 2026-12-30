# Cleaners: onboarding editor, progress queue and Team Pay pay run

What changed, where every existing action now lives, what works today, what runs only in test mode, and what
needs an outside approval before it can exist. Branch `claude/relaxed-johnson-jcnrcg`; not merged.

## 1. Route checklist

Every Cleaners page and the Finance pieces this touches. "Access" is who sees the control; the server enforces
the same rule (`convex/lib/builders.ts`). "Test" names the suite that covers the action.

| Route | Action before | Where it is now | Access | Test |
| --- | --- | --- | --- | --- |
| `/app/cleaners` | Add cleaners menu (add by hand, import) | **Invite cleaner** (primary). Add manually and Import are in **More** | Manager, Owner | `list-toolbars.test.tsx` |
| `/app/cleaners` | Invite to portal (several people) | More › Send portal links to several people | Manager, Owner | `onboarding-review` existing |
| `/app/cleaners` | Crews, Subcontractors, Onboarding checklist header buttons | Cleaners local nav: Directory, Onboarding, Crews, Subcontractors, plus Team Pay (Owner only) | Everyone; Team Pay Owner | `list-toolbars.test.tsx` |
| `/app/cleaners` | Count strip, search, filters, view, open profile | Unchanged: count tiles filter; everything stays in the address | Office and up | `cleanersWorkspace.test.ts` |
| `/app/cleaners/[id]/[[...section]]` | Profile sections, review, waive, follow-ups, payout confirm | Unchanged. One worker's exception is resolved here, never in company settings | As before | existing profile suites |
| `/app/cleaners/import` | Import a file | Unchanged; reached from More › Import | Manager, Owner | `cleanersImport` existing |
| `/app/cleaners/onboarding` | Live checklist editor (applied at once) | **Onboarding**: Progress queue when anyone is onboarding, otherwise Setup | Office and up read; Owner edits | `cleanersOnboardingQueue.test.ts`, `cleanersOnboardingEditor.test.ts` |
| `/app/cleaners/onboarding?view=setup` | (new) | One draft of every step's content and rule; preview; Review changes; publish | Owner edits, others preview | `cleanersOnboardingEditor.test.ts` |
| `/app/cleaners/onboarding/setup` | Guided content editor; rules saved live from it | Old address: opens Onboarding on Setup; `?step=` opens that step | as above | navigation test (route listed) |
| `/app/cleaners/onboarding/checklist` | (moved) restore defaults, edit any rule live | **Live checklist**, marked "applies at once". Kept for rare corrections | Owner edits | `cleanersOnboarding.test.ts` |
| `/app/cleaners/crews` | Create crew, crew builder | Unchanged under the single Cleaners heading + nav | Manager, Owner | `crews` existing |
| `/app/cleaners/subcontractors` | Add company, access | Unchanged under the single Cleaners heading + nav | Manager, Owner | `subcontractors` existing |
| `/app/finance?tab=team-pay` | Approve, record payment, confirm paid, cancel | **Team pay**, the front page of the pay pages ([pay-run-page.md](../finance/pay-run-page.md)); approving is under **To check** | Owner | `teamPay.test.ts` |
| `/app/finance?tab=team-pay&view=run` | (new) | **Pay run**: period, totals, pause and resume, review-bound approval, reminder, recent runs | Owner | `teamPayRelease.test.ts` |

Writes and when they take effect:

- `onboardingSetup.saveDraft` / `discardDraft`: the draft only. Nobody sees it.
- `onboardingSetup.publish`: new content and rules, in one transaction. Reaches people **added after** it. People
  already added stay pinned to the version they started (`cleaners.onboardingVersion`, or the company's
  baseline for older records).
- `onboardingSetup.applyToExisting`: moves only the people the Owner ticked, exactly as previewed (fact-bound).
- `requirements.saveDefinition`, `retireDefinition`, `restoreDefaults`, `applyTemplateTo`: **immediate**, as
  before. Only the Live checklist and the profile call them; the Setup editor never does.
- `payRelease.release`: reserves the chosen jobs at once (started payments). Outside: nothing else happens until
  the Owner confirms each payment arrived. Test provider: submitted at the scheduled time.

## 2. Onboarding

- One draft holds content and rules (`onboardingConfigs.rules`). Saving needs the revision the editor last saw;
  a save on anything newer is refused with code `conflict`, and the editor offers *Load their version* or *Save
  mine over it*. Publishing is refused when another version was published, or the live checklist changed,
  after the draft started.
- A rule can differ by relationship (`requirementDefinitions.overrides.{employee,contractor,subcontractor}`):
  effect, renewal, reviewer, services. A change for one role cannot reach another.
- Contractor tax is refused for employees and subcontractor workers; payment setup for subcontractor workers.
- The preview is the worker page's own component (`GuidedOnboarding`) fed by `onboardingSetup.previewJourney`,
  which runs the same `readiness` and `onboardingJourney` functions as the portal over a synthetic new person.
  It reads nothing personal and writes nothing.
- Progress (`onboardingQueue.queue`): office review, changes requested, cleaner action, complete; each row says
  whether an open item holds up all work, one kind of job, or pay only, and what the office owns.
- Invite (`onboardingQueue.invitePreview`): the published journey for that relationship, the masked address,
  what's missing (no link secret, agreement not sent). A draft never changes it.

## 3. Team Pay pay run

- Contractors only. Employees: payroll. Subcontractor workers: their company. From the relationship type.
- Excluded with a reason and a fix: no pay method, pay method not verified, contractor tax form incomplete, or
  paused. Any other checklist item marked "before pay" is shown as a warning only: pay is never held back
  automatically for a complaint, missing training or a late client payment.
- Pause: reason, Owner reviewer, review day within 30 days; a disputed amount names its jobs. Resume needs a
  note and selects nobody.
- Review (`payRelease.preview`) is bound to: company, role, route, period, schedule, and per recipient the
  engagement, pay method record and status, pauses, and each job's status, approved total and tips. Any change
  refuses `payRelease.release`. A repeated client key returns the first result.
- Late tips are owed on their own and included.
- Reminder (`payReleaseSettings`, hourly `remindSweep`): once, weekly or biweekly at a time on the company's
  clock. It opens a reminder; it never selects, approves or pays.

### The processor (Stripe), and why live sending is off

> Since December 28, 2026 a company can also fund ACH from its **own** Stripe Global Payouts account, off by default:
> [docs/finance/company-ach.md](../finance/company-ach.md). What follows is why the Connect account that takes customer
> payments still can't pay anyone.

Traced in `convex/lib/finance/stripe.ts`: customer payments are **direct charges on the company's own connected
account** (`Stripe-Account` header; the company is merchant of record and holds the funds). In Stripe Connect,
transfers move money from the **platform's** balance to a connected account; one connected account cannot
transfer to another, and a connected account's payouts go only to its own external accounts. Paying a cleaner
through Stripe would therefore mean pulling the company's money into Selestial's balance first, making Selestial
part of the flow of funds and changing who holds the money. That is a business, legal and provider decision,
not a code change, so:

- `live_provider` is always refused (`routeAllowed`), whatever the environment says. No raw keys are requested.
- No existing collection flow was changed.
- The test adapter (`testSubmit` / `testLookup`, tables `testPayouts`, `testPayoutScenarios`) proves the path:
  reservation before any call, a fixed operation key per recipient, reconcile-before-resend (`uncertain` →
  lookup → `not_found` → resend with the same key or release the jobs), signed notifications
  (`/webhooks/pay-release-test`, HMAC-SHA256, `PAY_RELEASE_TEST_WEBHOOK_SECRET`) applied once by event id and
  never backwards; failed and returned payouts make the jobs owed again with history kept; arrival is shown but
  "paid" stays the Owner's confirmation.

Missing for a real provider: an approved funding model (who holds the money), the provider's recipient
onboarding through its hosted verification, a provider adapter behind the same interface, a separately
authorized release gate (a new, independent approval in code review plus configuration), and live webhook
signing.

## 4. Works today / test mode only / depends on external approval

**Works today:** single Cleaners heading and nav; Invite cleaner with journey review; Onboarding progress queue;
one draft editor with autosave, revisions, conflicts, discard, preview, Review changes, atomic publish; pinned
journeys and the explicit apply-to-existing flow; per-role rule overrides; the Live checklist for corrections;
the Team Pay pay run for payments made outside Selestial (reserve, record, confirm each arrival); pauses;
fact-bound reviews; review reminders.

**Test mode only:** sending through a provider (`PAY_RELEASE_TEST_ADAPTER=on`, development deployments), its
statuses, reconcile and webhooks. Labelled "Test mode" everywhere it appears; no real money.

**Depends on external approval:** any live provider payout (funding model, provider, legal review, independent
release gate). Real sends of invitations follow the deployment's existing messaging setup; none were made here.

## 5. Data compatibility and rollback

All schema changes are additive and optional: `cleaners.onboardingVersion`; `requirementDefinitions.overrides`;
`onboardingConfigs.{rules, revision, baseVersion, rulesBase, baseline, ruleChanges}`; `teamPayments.{batchId,
provider}` and index `by_operation`; new tables `payHolds`, `payReleaseBatches`, `payReleaseSettings`,
`payReleaseReminders`, `payProviderEvents`, `testPayouts`, `testPayoutScenarios`.

- Existing cleaners have no pin: they follow the company's baseline (the version in force when versioning first
  ran) until applied. Nothing about them changes on deploy.
- Older editors that send `saveDraft` without `revision` still work (no conflict check).
- `teamPay.confirmPaid` and `cancelPayment` only add refusals for payments that carry a provider record; payments
  recorded as before are unaffected.
- Rollback: revert the five commits `06fba6e9`..`ff91d6c8` on this branch (or do not merge it). The added fields and tables are ignored by the previous code; drafts with
  `rules` keep their content; pins are simply unread. Remove the hourly cron with the code.

## 6. Verification

- `npx tsc --noEmit -p convex` and `-p .`: clean.
- `npm run lint`: 0 errors, 15 warnings. The only one in a changed file is `CREWS_PATH` in `crews.tsx`, which was
  already unused before this work.
- `npx vitest run convex`: 485 files passed, 2 skipped; 4,364 tests passed, 24 skipped. This includes
  `teamPayRelease` (9), `teamPay`, `cleanersOnboardingEditor` (3), `cleanersOnboardingQueue` and the catalog checks
  (`areas`, `companyDeletion`, `dataRights`, `guard`, `presenterPurge`) that cover the new tables and the webhook
  route.
- `npx vitest run src tests`: 168 files and 1,154 tests passed, 1 skipped.
- `npm run build`: exit 0. It is a plain `next build` here, because `VERCEL_ENV` and `CONVEX_DEPLOY_KEY` are unset.
- Screens were not rendered here: this environment has no Convex deployment or Clerk instance, and the local
  bridge used in `01-verification.md` is not committed. No preview was made (none was authorized).
