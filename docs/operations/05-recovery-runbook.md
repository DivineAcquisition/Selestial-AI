# Backup, restore and rollback runbook

For a bad release, lost or damaged data, or a provider outage. Code: `convex/restoration.ts`,
`convex/lib/environment.ts`, `scripts/build.mjs`. Tests: `convex/environment.test.ts`.

## Targets for the launch stage

| | Target | Why |
|---|---|---|
| **Recovery point (RPO)** | 24 hours at most; less around risky releases | Convex Pro scheduled backups run daily. Take a manual backup before every release that changes the schema or migrates data. |
| **Recovery time (RTO), code** | 15 minutes | Vercel keeps every production deployment; promoting the last good one is instant. |
| **Recovery time (RTO), data** | 4 hours | Restore into a new deployment, verify, reconcile providers, then switch. Most of the time is reconciliation, which must not be rushed. |

Revisit both once there are paying customers at scale (hourly backups, a warm standby).

## What exists to recover from

- **Code:** every production deployment in Vercel (`selestial-ai`), rollback candidates marked.
- **Data:** Convex backups of the live deployment `stoic-gazelle-731` (Dashboard › the deployment ›
  Backups): scheduled and manual, downloadable, and restorable into a deployment. The Convex CLI can also
  export (`npx convex export --path backup.zip`) and import (`npx convex import backup.zip`).
  `terrific-avocet-835` is the **test** backend (it was live until November 2026); its backups are not
  backups of production.
- **Files:** cleaner photos, signed agreements, texting evidence and export files live in Convex file
  storage, not in tables. A backup holds them **only if it was taken with file storage included**: in the
  dashboard, the "Include file storage" option on a manual backup and on the backup schedule; on the command
  line, `npx convex export --include-file-storage --path backup.zip`. A backup without it restores rows that
  point at files that are not there. **Not verified:** that the scheduled backups of `stoic-gazelle-731`
  include file storage. Check the schedule's setting, and check one backup by downloading it and looking
  for a `_storage` folder.
- **Providers keep their own record:** Telnyx (messages, numbers, brands, campaigns), Resend (emails),
  Stripe (company payments, Connect accounts), Autumn (plans, credits, top-ups), Google and Gmail. After a
  restore, those are the truth about what already happened outside.

**Check before relying on it:** confirm in the Convex dashboard, on `stoic-gazelle-731`, that scheduled
backups are turned on, that they include file storage, and how long they are kept. None of the three has
been verified from a development session.

## Rolling back code

The site and the backend are rolled back separately, and in that order.

### The site (Vercel)

1. Vercel › selestial-ai › Deployments › the last good production deployment › **Promote** (or *Instant
   Rollback*). The site is back in seconds. This serves files that were already built; it runs no build and
   does not touch the backend.
2. **Do not use "Redeploy" on an old production deployment.** Redeploy runs the build again from that old
   commit, and the production build pushes the backend (`scripts/build.mjs`): the live backend would be
   replaced with that commit's **old functions and schema**, under whatever site is live. Promote only.
3. After promoting, the previous site is talking to the newer backend. That works because every release
   keeps its functions compatible with the previous site for one release
   (`docs/foundation/06-deployments.md`, "The gap in every release"). If the bad release broke that rule,
   roll the backend back too.

### The backend (Convex)

1. Revert the bad commit on `main` with a new pull request and merge it. The production build builds the
   site from the reverted code and pushes the backend from the same known commit. This is the only way the
   live backend is deployed; never by hand.
2. The pushed schema must accept the data that is there now. Schema changes are additive, so reverting code
   that added an optional field or a table is safe: the data written meanwhile still fits. If Convex refuses
   the push because rows no longer match the older schema, do not delete data to make it fit: fix forward.
3. **When a rollback is unsafe:** Convex rejects a push whose schema does not match the data. A release
   that added a required field, removed a table, narrowed a type or migrated rows cannot simply be
   reverted. For those releases:
   - make schema changes additive first (new optional fields, new tables), ship, migrate, and remove the
     old shape in a later release;
   - take a manual backup immediately before;
   - if it has to be undone, fix forward with a new release; restore data only as a last resort.

## Restoring data

A restore must never replay what already happened outside. Rows restored from a backup can say
"queued" or "sending" for messages that went out after the backup, "reserving" for charges Autumn
already took, or "provisioning" for a number Telnyx already sold.

### 1. Restore into an isolated deployment

1. Convex dashboard: create a new deployment in the project (for example `restore-2026-11-20`).
2. It is **not production by name** (`convex/lib/environment.ts`), so from its first moment it sends email
   and texts only to `TEST_RECIPIENTS`, refuses Telnyx purchases and filings, and ignores live Stripe and
   Autumn keys. Leave `TEST_RECIPIENTS` unset unless a person needs to receive test mail.
3. Set `CLERK_JWT_ISSUER_DOMAIN=none` on it (it refuses code without a sign-in setting; `none` keeps everyone
   out until switch-over). Deploy `main` to it (`npx convex deploy` with that deployment's own deploy key), then restore the backup
   into it (dashboard › Backups › Restore, or `npx convex import --replace backup.zip`).
4. Immediately lock it down:

   ```sh
   npx convex run restoration:lockDown '{"reason":"Restored from the 2026-11-20 03:00 backup"}'
   # repeat with the returned lockdownId and cursor until "done": true
   ```

   Every company's outbound sending is suspended and every agent paused. What each company had before,
   and exactly what the lock-down wrote, is kept, so release undoes only that.

### 2. Verify the restored records

```sh
npx convex run restoration:verify
npx convex run restoration:status
```

- `verify` counts every company table and samples rows for references to companies that are not there.
  Compare the counts with the source (the live dashboard's Data page, or the backup's own table list).
- `verify` also returns `reconcileFirst`: card payments and refunds in progress (with their Stripe ids),
  messages that may or may not have gone (`sending`, `unconfirmed`, with their provider ids), and queued or
  scheduled messages whose timers were lost. Each group adds a line to `problems`. `problems` must be empty,
  or every line in it explained in the release note, before release.
- Check files: open a few cleaner photos and a signed agreement in the restored copy. If they are missing,
  the backup was taken without file storage (see "What exists to recover from").
- Spot-check a few companies end to end: members, customers, jobs and their assignments, invoices and
  payments, texting requests.

### 3. Reconcile provider state before anything runs

`status` lists what may disagree with the providers. Work each group against the provider's record:

| Restored rows | Check against | Then |
|---|---|---|
| Messages `queued`, `held`, `sending` | Telnyx and Resend logs, and Gmail Sent, after the backup time | Already sent: set the row to sent or delivered in the dashboard's data editor. Not sent: see "Messages that lost their timers" below. Nothing re-sends them. |
| Card payments `awaiting_customer` (with a Stripe intent), `processing`, `checking`; refunds `sending`, `pending`, `checking` (`reconcileFirst.payments`, `.refunds`) | Stripe, in the company's connected account, by the payment intent or refund id | A payment or refund that finished after the backup is missing from the restored rows or shown as still in progress. Stripe is the truth: after release, the reconcile job (every ten minutes) reads each one back by its id and its original request key, so nothing is charged or refunded twice. Before release, note any that Stripe shows as succeeded so the company can be told. A payment made after the backup with no row at all has to be recorded by hand from Stripe. |
| Messages `unconfirmed` | Same | Apply the provider's outcome. Never send again without knowing. Inside 23 hours of the first attempt, a text can be checked under its own key (`docs/operations/02-incidents.md`): only on the restored deployment once it is production, never from a test copy, which sends nothing. |
| AI and messaging charges `pending_*`, `unverified` | Autumn usage and balances | Confirm or release each hold. Stripe and Autumn honor idempotency keys (Stripe for 24 hours), so retries with the original key are safe. |
| Texting requests `approved`, `provisioning`, `waiting_on_carriers` | Telnyx numbers, brands, campaigns | Telnyx declares no idempotency on these endpoints: look up by the saved order, brand and campaign references before any retry. |
| Google jobs `queued`, `running`, `uncertain` | The calendar, Drive or Ads object by its key | The worker reconciles uncertain writes by key before retrying. Public writes (a review reply, an ad going live, a conversion report) are held while the company is suspended. At release, one that has waited more than 24 hours is **cancelled as out of date** and the Owner is told in the app; a fresher one runs. A restored copy that is not production never writes to Google at all. |
| Activation tasks, agent runs | Their outputs | Work that completed is not run again (idempotency keys and tool-run receipts). |

Saved cards come first. A visit that was finished and charged after the backup looks unfinished in the restored records, and closing it
again charges the card again. Before `restoration:release`, run `recurringRecovery:stopCharging` and `recurringRecovery:compare`
(`docs/recurring/09-runbook.md`, "After a restore"). Charging stays off for a company until nothing at its bank is missing here.

### Messages that lost their timers

Each message is sent by its own scheduled timer. A restore brings back the rows but not the timers, and nothing
re-sends a restored `queued` or `held` message: it may have gone after the backup was taken, and sending something
hours or days late is worse than not sending it.

On an ordinary day `messaging:sweepWaiting` gives a `queued` message that lost its timer another try within the hour, and
closes it after that. It has a `held` one looked at again once its own time has passed (`docs/sms/held-messages.md`).
`agreementSigning:sweepWaiting` does the same for an agreement that was never handed over for signing. Each does nothing while a lock-down is open, and after `restoration:release` it still leaves alone every
message that was due before the release. So lock down first, before the restored deployment's own schedule runs (it runs every
five minutes), and settle these rows by hand whether before or after releasing:

- `restoration:status` returns `stuckMessages` (up to 100): messages `queued` for more than two hours, and
  scheduled (`held`) messages whose time passed more than two hours ago, with their company and purpose.
- On a live backend the same condition raises one staff incident, "Messages are queued and not going"
  (`02-incidents.md`).
- For each: check the provider's log that it did not already go. If it is still wanted, the company sends it
  again from the app (a new message, checked against today's permissions). If not, set the row to
  `not_sent` in the dashboard's data editor with a note. Never requeue in bulk.

### 4. Switch over (only when the live deployment cannot be used)

1. Add the restored deployment's name to `PRODUCTION_DEPLOYMENTS` in both `convex/lib/environment.ts` and
   `scripts/build.mjs` (a test checks they match), and point Vercel's production `CONVEX_DEPLOY_KEY` and
   `NEXT_PUBLIC_CONVEX_URL` at it. Merge to `main`; the production build deploys it.
2. Copy the live deployment's environment variables to it (provider keys, `EMAIL_FROM`, origins). Point
   provider webhooks (Telnyx, Resend, Stripe, Autumn, Google) at its `convex.site` address.
3. Release the lock-down, saying what was reconciled:

   ```sh
   npx convex run restoration:release '{"lockdownId":"…","note":"Outbox reconciled with Telnyx and Resend; Autumn holds settled; numbers checked"}'
   ```

   Release undoes only what the lock-down set, and returns `skipped` with a reason for every company it
   left alone:

   - a company staff suspended before or during the lock-down **stays suspended** (release lifts only the
     suspension the lock-down wrote, and not if anyone suspended or unsuspended the company since);
   - agents go back to the Owner's own pauses only if they are still exactly as the lock-down left them;
   - a company locked for an unpaid plan keeps every agent paused; when it pays, it gets back the pauses the
     Owner chose, not the lock-down's.

   Read `skipped` and decide each by hand. Nothing that was refused while locked down is sent later.
4. Before releasing, the reconciliation in step 3 must be done for payments, refunds and messages: release
   is what lets retries, settlement jobs and agents run again against the providers.

## Rehearsal

**Rehearsed on throwaway backends; not yet against a production backup.**

### The weekly drill (since December 31, 2026)

GitHub runs `tests/backend/restore-drill.mjs` every Tuesday, and on any pull request that changes how restoring works
(`.github/workflows/restore-drill.yml`; "Run workflow" runs it now). It puts a large made-up company in one throwaway backend,
backs it up with files, restores it into an empty one, and fails if anything is different.

First run: 5,000 clients, 400 cleaners and 20,000 visits. **All 497 tables matched, nobody could be written to from the copy,
and the whole restore took 3 minutes 32 seconds**, of which the import was 2 minutes 16.

January 2, 2027, the same size on the launch review's code: all 497 tables matched, 3 minutes 24 seconds. A small one (200 clients, 500
visits) then failed twice: 7 tasks in the source and 17 in the copy. The backup was right. A new company's own background work
was still adding rows while the source was being counted. A table that differs is now counted in the source once more, and what
came back has to lie between the two counts; the report names it under `moved`.

It proves the procedure and the tools, every week. It says nothing about production's own backups: see below.

### Throwaway rehearsal (December 6, 2026)

`tests/backend/recovery-rehearsal.mjs` ran the procedure end to end between two self-hosted backends on one
machine. The source held the data left by the backend journeys: 4 companies and their members, invitations
and events, plus a marker file. The steps:

1. Snapshot the source with file storage.
2. Set the empty copy's sign-in to `none`.
3. Deploy the same code to the copy.
4. Import the snapshot (`--replace-all`).
5. `lockDown` until done, then `verify`, then `status`.
6. Read the marker file back from the copy.
7. Call the copy's `/health`.

| Step | Seconds |
|---|---|
| Snapshot with file storage | 1.9 |
| Copy: settings | 0.6 |
| Copy: deploy the code | 13.7 |
| Copy: import the snapshot | 44 |
| Copy: lock down | 1.1 |
| Copy: verify | 3.8 |
| Copy: status | 0.7 |
| Copy: marker file and `/health` | 0.7 |
| **Mechanical restore, deploy to health** | **65** |

The result:

- All 273 tables matched.
- All 4 companies were locked down.
- `verify` reported no problems, and `status` showed nothing in flight.
- The marker file came back intact.
- The copy's `/health` answered for itself.

**What this proves.** The commands work on a real runtime. A snapshot that includes files restores them. A
new deployment needs `CLERK_JWT_ISSUER_DOMAIN` set before it accepts code (step 2 below now says so).

**What it does not prove:**

- The production numbers. Import time grows with data. Most of the 4-hour data RTO is reconciliation with
  Stripe, Telnyx and Resend, which a throwaway rehearsal cannot exercise.
- The RPO. Production's recovery point is the age of its newest backup, and only the Convex dashboard
  shows the backup schedule. Owner action: confirm daily backups **with file storage** are on.

Run it again:

```sh
SOURCE_URL=http://127.0.0.1:3210 TARGET_URL=http://127.0.0.1:3310 SOURCE_ADMIN_KEY=… TARGET_ADMIN_KEY=… \
  REHEARSAL_REPORT=rehearsal.json node tests/backend/recovery-rehearsal.mjs
```

### Production-backup rehearsal (owner, not yet done)

A rehearsal with real data always goes into a **new, isolated deployment**. Never restore or import over
production (`stoic-gazelle-731`), and never over the test backend while anyone is using it.

1. Convex dashboard: create a new deployment in the project (for example `rehearsal-2026-12`) and generate
   its own deploy key. Give the person rehearsing only that key. **Unverified:** that the Convex plan allows
   an extra deployment, and that a backup can be restored into a different deployment than it came from
   (if not: download the backup and `npx convex import --replace` it with the new deployment's key).
2. Set `CLERK_JWT_ISSUER_DOMAIN=none` on it (a new deployment refuses code without it, and with `none`
   nobody can sign in to the copy). Set no provider keys on it and leave `TEST_RECIPIENTS` empty. It is not production by name, so it sends
   nothing, buys nothing, charges nothing and writes to no Google account, whatever the restored rows say.
3. Deploy `main` to it with its own key, then restore the latest production backup **with file storage**.
   Note the backup's age: that is the real recovery point.
4. Immediately run `restoration:lockDown` until `done`, then `restoration:verify` and `restoration:status`.
   Time each step. Compare table counts with production's Data page. Open a few photos and a signed
   agreement to prove files came across.
5. Walk the reconciliation table in step 3 against the providers' dashboards read-only, for a handful of
   rows in each group, and write down how long a full pass would take.
6. Check `https://<rehearsal>.convex.site/health` answers for itself (`06-heartbeat.md`).
7. Do **not** run `release`, do not add the deployment to `PRODUCTION_DEPLOYMENTS`, and do not point Vercel
   or any provider webhook at it.
8. Delete the deployment: it holds a full copy of customers' personal data. Record the date, the timings
   and anything that did not work in `00-decisions.md`, and update the register entry "Backups and
   restoration" (`src/lib/trust/register.ts`), which today says no restore has been tested.

The commands themselves are tested (`convex/environment.test.ts`, "Restoring without replaying anything").
