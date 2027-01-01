# Disaster recovery: what is in place, and what to do when something fails

This page covers outages and incidents. Restoring data is in `05-recovery-runbook.md`, and this page sends you
there when it is needed. Releases and rollback are in `docs/launch/release-checks.md`.

**Ground rule for every runbook below.** Never run a restore, an import or a "fix-up" script against
production to test it. Rehearse in a throwaway or restored deployment with synthetic data. In production, do
only what the runbook says, and write down each step in the incident (`/staff/operations`).

## 1. What is configured, and what has been checked

| Area | What exists | Checked? |
|---|---|---|
| Convex backups | Convex Pro scheduled backups of `stoic-gazelle-731`, plus manual backups and `npx convex export` (`05-recovery-runbook.md` › What exists) | **Not checked from a development session.** No one has confirmed in the dashboard that the schedule is on, how long backups are kept, or that "Include file storage" is ticked. Owner action. |
| File preservation | Photos, agreements, texting evidence and exports live in Convex file storage. A backup includes them only if it was taken with file storage | **Not checked.** Download one scheduled backup and look for a `_storage` folder. |
| Restoration procedure | Restore into a **new** deployment, then `restoration:lockDown`, `status`, `verify` and `release` (`convex/restoration.ts`). Lock-down suspends sending and pauses agents until the provider records have been reconciled | **Rehearsed every week** on throwaway backends with a large made-up company (`.github/workflows/restore-drill.yml`; `05-recovery-runbook.md` › Rehearsal). Not yet rehearsed with a production backup. |
| Deployment rollback | Vercel **Promote** of the last good deployment (site). `npx convex deploy` from the last good commit (backend). The release gate stops a build whose checks did not pass (`scripts/release-gate.mjs`) | The gate is unit-tested. It has **not run inside a real Vercel production build yet**: its first real run is the first production build after this merges. |
| Data migration recovery | Migrations are additive and resumable. `migrationImportRuns` and `migrationRecords` record each import by key, so a re-run skips what landed. Dry runs read a snapshot in memory (`convex/lib/migration`) | Covered by tests. A migration is never undone by deleting rows: restore into a new deployment instead. |
| Schema compatibility | Additive only: optional fields, new tables, new indexes, new literal values. Remove a field only in a later release, once no row holds it (`release-checks.md` › How a release reaches production) | Convex refuses a deploy whose schema does not match the stored rows. This release adds `securityEvents` (new table) and nothing else to the schema. |
| Failed scheduled work | Convex retries a scheduled **mutation** until it commits. A scheduled **action** is not retried, so each one that matters records its own state, and an operations check finds work that stopped: `agent_task_lease_expired`, `chat_run_not_closed`, `message_stuck_queued`, `send_recovery_stopped`, `google_job_uncertain`, `file_check_stuck`, `company_deletion_failed`, `knowledge_erasure_stalled` (`convex/lib/operations/catalog.ts`) | The detectors are unit-tested. After a restore, timers are lost on purpose: nothing late is re-sent (`05-recovery-runbook.md` › Messages that lost their timers). |
| Integration reconnection | Google, Gmail and other mailboxes, QuickBooks, Jobber, Housecall, HighLevel and Quo: a refused grant becomes an Owner card ("Reconnect …", `04-owner-recovery.md`) and an incident (`mailbox_reconnect`, `google_reconnect`, `quickbooks_reconnect`, `connector_reconnect` for Jobber and Housecall, `company_account_stopped` for HighLevel, Quo and Square since December 31, 2026) | Simulated against fakes (`convex/failureSimulation.test.ts`). Not tested against a live provider revoking a grant. |
| Outside monitor | The website and the backend watch each other every five minutes; the backend's side emails staff, and Vercel's side checks in with a paging service (`06-heartbeat.md`). `.github/workflows/uptime.yml` also probes production from GitHub and opens an issue labelled `uptime` | Tested against stand-ins. **The paging service isn't set up yet: owner action.** The GitHub one runs three or four times a day, not every 15 minutes. |
| Provider key checks | `/staff/keys`: one harmless call per provider key. Each key comes back passed, failed, warning or **not set**. Telnyx is also probed every hour (`convex/providerHealth.ts`) | Runs on demand (admins). |

## 2. Runbooks

Each runbook has the same five parts:

- **How you'll know**: the signals that show it is happening.
- **What still works**, and **what stops**.
- **Do**: the steps to take.
- **Don't**: the steps that make things worse.
- **After**: what to check once it is over.

The incident states (investigating, recovering, waiting on the provider, needs staff, resolved) are in
`02-incidents.md`.

### 2.1 Sign-in outage (Clerk)

**How you'll know:**

- People report that they can't sign in.
- `/staff/security` shows few or no sign-in events.
- The workspace says "You're signed in, but your workspace didn't accept the session", after retrying with a bounded backoff (`src/components/app/gate.tsx`; finding 08).
- Clerk's status page shows the outage.

**What still works:**

- Everything that needs no sign-in: customer link pages (`/c/…`), booking, unsubscribe, the public site.
- Inbound texts and emails.
- Scheduled agent work and sends, which run on the backend without a person signed in.

**What stops:**

- New sign-ins.
- Signed-in screens, once the current session token expires (Convex checks every token against Clerk's keys).
- Staff consoles.
- Clerk webhooks: Clerk's delivery service (Svix) retries them on its own schedule. Duplicates are ignored.

**Do:**

1. Confirm the outage on Clerk's status page, not from one person's report.
2. Open an incident with the state **waiting on the provider**.
3. Tell affected Owners through the status channel you use. Do not text from Selestial.
4. Watch the security log once it recovers. A burst of `sign_in.confirmation_refused` right after recovery is expected; a burst that keeps going is not.

**Don't:**

- Don't change Clerk settings, the JWT template or `convex/auth.config.ts` to "get around" it. That is a production authentication change.
- Don't hand out sign-in links or turn off two-step for anyone.

**After:**

- Check that Clerk webhooks caught up: new members appear and account notices arrive.
- Check that no deferred work piled up: `/staff/operations`.

### 2.2 Backend outage (Convex)

**How you'll know:**

- The `uptime` issue opens on GitHub.
- `/health` stops answering.
- The app shows "We'll be right back" (`src/components/app/gate.tsx`).
- Staff alerts go quiet. They are sent *from* the backend, which is why the outside monitor exists.

**What still works:**

- The public marketing site (static pages on Vercel).
- Provider-side work that was already handed over: texts already given to Telnyx, emails already given to Resend.

**What stops:**

- Everything that reads or writes records.
- Inbound texts, emails and webhooks. Providers retry: Stripe for up to 3 days, Telnyx and Resend for shorter windows (see each provider's documentation). Anything they stop retrying is lost to the backend, but still in the provider's own log.

**Do:**

1. Check Convex's status page and the deployment's dashboard (`stoic-gazelle-731`).
2. If a release just went out, treat it as **2.6 Failed deployment** first.
3. If the outage is on Convex's side, wait. Do not restore: a restore is for lost or damaged data, not for an outage.
4. If Convex says the deployment's data is lost, follow `05-recovery-runbook.md` from step 1, restoring into a **new** deployment.

**Don't:**

- Don't point production at another deployment "to get back up". Switch-over is step 4 of the recovery runbook, after reconciliation.

**After:**

- `/staff/operations`: checks fresh, alerts delivering.
- `restoration:status` is not needed. Scheduled work resumes, and the stuck-send and lease checks report anything that stopped.
- Compare each provider's webhook log for deliveries that failed during the window. Replay them from the provider's dashboard: handlers are idempotent by provider event id.

### 2.3 Stripe outage

**How you'll know:**

- Checkout or "Pay" fails with a calm message.
- `plan_payment_unconfirmed` and `plan_payment_processing_long` incidents appear.
- Stripe's status page shows the outage.

**What still works:**

- The whole workspace.
- Companies whose plan is paid. A company's access depends on its recorded plan, not on reaching Stripe right now.

**What stops:**

- New purchases.
- Paying invoices, and customer card payments on link pages.
- Billing refresh. It stops after its bounded retries and says so (finding 02).

**Do:**

1. Open an incident with the state **waiting on the provider**.
2. Nothing else. A payment that is processing stays "processing" (finding 01). The provisional unlock follows the Owner's rule. Calls that create a charge or a card setup send a Stripe `Idempotency-Key` (`convex/lib/finance/stripe.ts`), so a retry inside Stripe's 24-hour window returns the first answer instead of charging again.

**Don't:**

- Don't mark a payment paid by hand.
- Don't re-run charges.
- Don't change prices or plans.

**After:**

- Stripe re-sends the webhooks it held.
- Check `plan_invoice_unmatched`, then reconcile any invoice still processing against the Stripe dashboard.

### 2.4 Messaging provider outage (Telnyx texts, Resend email)

**How you'll know:**

- `telnyx_unreachable` (hourly probe), `provider_outage` (one provider failing for several companies), `message_unconfirmed`, `message_stuck_queued` and `platform_sms_failing` incidents.
- The provider's status page.

**What still works:**

- Everything else.
- Messages are rows first. Nothing is lost, and nothing is sent twice: Telnyx keeps each send's answer for 24 hours under its idempotency key (`convex/lib/operations/reconcile.ts`).

**What stops:**

- Outbound texts or emails.
- Sign-in codes by text. People can use their other sign-in methods.

**Do:**

1. Open an incident with the state **waiting on the provider**.
2. Let the outbox and reconciliation settle "unconfirmed" messages. Each one is re-checked against today's permissions before it goes.
3. If it lasts past the 24-hour idempotency window, unconfirmed texts stay unconfirmed. Settle each one from the provider's log; never bulk re-send.

**Don't:**

- Don't requeue messages in bulk.
- Don't switch a company to another number or provider during the outage.

**After:**

- `messaging_settlement_unverified`: check that what was charged matches what went.
- Check `send_recovery_stopped`.

### 2.5 AI provider outage (Anthropic)

**How you'll know:**

- Chat answers fail with a calm message.
- `chat_run_not_closed` and `agent_task_failed` incidents appear.
- Anthropic's status page.

**What still works:**

- If `OPENROUTER_API_KEY` is set, a request Anthropic can't answer (rate-limited, overloaded or down) is sent once more through OpenRouter (`convex/lib/ai/claude.ts`).
- Everything that is not AI: scheduling, messaging, billing.

**What stops:**

- AI answers and agent steps that need a model, when there is no stand-in key or the stand-in is down too.
- Credit holds for failed answers are released, so nobody pays for an answer they didn't get.

**Do:**

1. Check `/staff/keys` to see whether the OpenRouter stand-in is set.
2. Open an incident with the state **waiting on the provider**.
3. Agent work retries within its limits, then stops with a failure the Owner can see.

**Don't:**

- Don't raise retry limits or loop limits during an outage.
- Don't switch `CLAUDE_PROVIDER` in production without the Owner's decision. It moves every feature.

**After:**

- `ai_settlement_unverified` and `ai_work_unbilled`: holds released, nothing billed twice.

### 2.6 Failed deployment

**How you'll know:**

- The production build fails. The release gate prints why: a check that failed, was skipped or is missing; or a timeout.
- Or the deploy succeeded and something is broken: `client_failure_repeated` incidents, the `uptime` issue, Owners reporting.

**Do:**

- **Build stopped by the gate:** nothing was deployed, and the previous site and backend are still live. Fix the check on a branch. Never set `RELEASE_GATE_BYPASS` to get past a check that failed for a real reason.
- **Deployed and broken, site only:** Vercel › Deployments › last good › **Promote**.
- **Deployed and broken, backend too:** Promote the site first. Then, from a checkout of the last good commit, run `npx convex deploy`. This is safe because schema changes are additive.
- Record the rollback in the incident, with both commits.

**Don't:**

- Don't use Vercel's "Redeploy" on an old commit. It re-runs the build and pushes that old backend.
- Don't roll back a release that removed a field that rows now lack. Such a release breaks the additive rule; restore instead.

**After:**

- `/staff/operations` shows fresh checks.
- `/health` returns 200.
- The release-readiness summary for the fix shows every check passed.

### 2.7 Corrupted or inconsistent records

**How you'll know:**

- An incident, a staff check or an Owner shows records that contradict each other: an invoice paid twice, a visit with no job, a balance that does not add up.

**Do:**

1. Find the scope: one company or many, and since when. Use the event log (`events`, per company) and `/staff/security` for permission and data changes.
2. **One company, a few rows:** correct them through the product's own actions, or a staff fix with a reason (`supportFixes`). Each correction is recorded.
3. **Many rows, or the cause is a bug:** fix the bug first. Write an idempotent repair as an internal mutation. Run it on a restored copy, check the result, then run it in production in bounded batches.
4. **The data is past repair:** restore into a new deployment (`05-recovery-runbook.md`) and copy back only the rows you have checked.

**Don't:**

- Don't edit rows in the dashboard's data editor without writing it into the incident.
- Don't delete rows to "clean up". Money and consent records are kept by law (`07-account-closure.md` › Retention table).

### 2.8 Accidental customer deletion

**What can and can't be undone:**

| What was removed | Undo |
|---|---|
| A client (customer) **archived** by a Manager | Restore it from the client page (`clients.restore`). Visits, agreements, messages and invoices were kept. |
| A member removed from the team | Invite them again. Their past work keeps their name. |
| A contact removed from a client | Add it again. The client's history is kept. |
| A person erased from Company Knowledge on request | Not undone. It was a privacy request, and it is recorded. |
| A **whole company** deleted by staff (`convex/companyDeletion.ts`) | **Not undone in place.** It needs a staff member with the destructive-actions capability, a privacy request, and the company's name typed. If it was a mistake, restore that company's rows from the last backup into a new deployment, check them, and copy them back with staff review. Its provider grants were revoked and must be reconnected by the Owner. |

**Do:**

1. Stop further changes: pause the company's agents. If its sending is at risk, suspend it.
2. Find out what was removed, and by whom, from the event log and `/staff/security`.
3. Follow the table above.

**Don't:**

- Don't restore the whole production deployment to bring back one company.

### 2.9 Security incident

Signals and first responses are in `10-security-events.md` › When something looks wrong. In short:

1. **Contain.**
   - Revoke the key or token: developer keys and endpoints, Quo, Housecall.
   - End support sessions: `support.exit` (they also lapse on their own).
   - Remove a staff member: `staff.remove` ends their sessions.
   - Suspend a company's sending if it is being abused.
2. **Preserve.**
   - Don't delete security events, events or staff audit rows.
   - Note the time window.
3. **Scope.**
   - `/staff/security`, filtered by category and severity, for the window.
   - The company's event log.
   - Clerk's sign-in logs.
   - The provider dashboards.
4. **Rotate** what was exposed, using that provider's own rotation. **Production credentials are rotated only by the Owner**, recorded in `docs/operations/00-decisions.md`.
5. **Tell.** If personal data may have been exposed, the Owner decides on notification with counsel. The timelines are in the Privacy Notice.

**Don't:**

- Don't turn off a protection to investigate: two-step, the recent sign-in rule, webhook signatures.

### 2.10 Missing integration credentials

**How you'll know:**

- `/staff/keys` shows **not set** or **failed**.
- A feature says it "isn't set up". For example, the cleaner app shows "We'll be right back" when its public settings are missing.
- `telnyx_key_refused`.

**What still works:**

- Everything that does not need that provider.
- A missing provider key never sends through another route, except AI's OpenRouter stand-in, which is opt-in.

**Do:**

1. Find which environment is missing the key: Vercel (the site's public settings), Convex production (provider keys), or GitHub Actions (CI only).
2. The Owner sets it in that provider's dashboard and in the right environment. Never paste a key into an issue, a pull request or a chat.
3. Re-run `/staff/keys`.

**Don't:**

- Don't copy the development key into production, or the production key into CI. Preflight refuses `sk_live_` in CI (`scripts/journey-evidence.mjs`).

## 3. Rehearsals

| Rehearsal | Where | Status |
|---|---|---|
| Restore, lock down, verify, release | A throwaway self-hosted backend with synthetic rows | Done December 6, 2026 (`05-recovery-runbook.md`) |
| Restore a production backup | A **new** Convex deployment, never production | Owner action, not done |
| Provider outages (Google, QuickBooks, texting) | convex-test with simulated providers (`failureSimulation.test.ts`) | Done, automated |
| Release gate stops a failed build | Unit tests; the first real production build after merge | Unit-tested; first real run pending |
| Journeys with real development sign-in | CI's throwaway backend | Waits for the `CLERK_SECRET_KEY` Actions secret |
