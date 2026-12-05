# Jobber integration — Phase 1: discovery

December 3, 2026. Scope decisions are in [decisions.md](decisions.md). This document records what the
repository has, what Jobber's API is known to allow, which system owns each record, and the plan for
Phase 2. Nothing here enables a write to Jobber or a customer message.

## 1. Repository audit

### What exists

| Area | What is there | State |
|---|---|---|
| Jobber connector | `convex/connectors.ts`, `convex/lib/connectors/jobber.ts`, `src/components/app/setup/connectors.tsx`. OAuth with a hashed one-time state (10 minutes, used once, Owner only), server-side code exchange, refresh token sealed and rotated before any read, GraphQL with `X-JOBBER-GRAPHQL-VERSION: 2025-04-16`, retry on `THROTTLED`. | Works as a **one-time import**: up to 1,000 clients, the first property, a note of the next 60 days of visits, kept for a day and imported through the spreadsheet path. |
| Client import path | `convex/clientImports.ts`, `importedRecords` (source + externalId → customer) | Reusable for de-duplication. |
| Migration | `convex/migration.ts`, `migrationLinks`, `importedHistory`, `migration.held` on jobs, cleaners and plans | The opt-in "move to Selestial" path. Its `held` flag is a working precedent for "shown, but no agent acts on it": Dispatch, Care, Quality and Google Calendar already respect it. |
| Other OAuth integrations | QuickBooks (`convex/quickbooks.ts`): cached access token, refresh 5 minutes before expiry, retry once on 401, "needs reconnect" status, and a **pending connection the Owner confirms** before it is attached. HighLevel (`convex/qualityHighLevel.ts`): read-only, signed webhooks, a bounded poll to catch what webhooks missed, checked capabilities. | Patterns to reuse. HighLevel lives inside Quality, not in a shared framework. |
| Durable work | `googleJobs` (`convex/lib/google/schema.ts`): one row per intended effect, keyed so it is never queued twice; an uncertain write is reconciled by its key before a retry. Migration runs use leases. | The model for Jobber's sync runs and write outbox. |
| Webhooks | `convex/http.ts`: signed routes for Quo, HighLevel (Ed25519), Stripe, Square and others, with delivery-id de-duplication (`qualityWebhookEvents`). | Pattern to reuse; no Jobber route yet. |
| Agent permissions | `convex/lib/permissionCatalog.ts` (levels: off, propose, execute_and_report, execute), `convex/lib/authority.ts`, `convex/lib/controls/capabilities.ts` (an action with no execution path can't be turned on), approvals with `carriedOut` re-checked at execution. | Jobber actions become catalog entries, unavailable until their mutation is verified. |
| Plans | `agentMayAct` and `agentVerdict` (`convex/lib/billing/access.ts`). Plans: Recruiter, which can view but not add or change client and job records, and Operate. | "Paid plans only" maps to **Operate**: the Recruiter plan isn't allowed to create the client records an import writes. |
| Messaging | Sales, Retention and Finance outboxes send by Selestial texting, Quo and Gmail, with consent rules in `convex/lib/compliance`. | Customer messages go through these. **HighLevel is read-only in Selestial and cannot send**, so it is a source of reply history, not a sending channel. |
| Records | `customers`, `properties` (many per customer), `jobs` (each row is **one visit**), `assignments`, `servicePlans` (the recurring arrangement that generates visits), `salesQuotes` and `proposals`, `finance.invoices`, `calendarEvents`, `retentionSignals`. | See section 4 for how Jobber records map onto these. |

### What is incomplete or wrong in the current connector

1. **Concurrent refresh can end the connection.** `connectors.rotate` stores whatever refresh token it's
   given, without checking which token was spent. Two refreshes at once send the same token; Jobber has
   already retired it, the second gets 400/401, and the connection is marked expired. Today only one read
   runs at a time, but a sync with webhooks needs a lease-guarded single refresher.
2. **No Jobber account id is stored**, only its display name. Webhooks identify the account by
   `accountId`, and a reconnect can't tell whether the same business came back.
3. **Visits with no start time are dropped** (`readJobber` skips them), so unscheduled work disappears.
4. **Only the first property** of each client is imported; the rest become a note.
5. **IDs are stored as decoded numbers** (`jobberNumber`), not as Jobber's opaque encoded ids. The number
   is still useful for matching rows imported earlier from a Jobber export file.
6. **No PKCE** in the authorization request (to verify whether Jobber accepts it; section 2).
7. The API version is pinned to `2025-04-16`. Jobber supports a version for at least a year, so it must be
   checked against the version the Developer Center currently lists.
8. No webhooks, no incremental sync, no reconciliation, no `APP_DISCONNECT` handling, no `appDisconnect`
   call on disconnect.

### What is missing

Persistent links between Jobber ids and Selestial records for every record type; Jobber's jobs, visits,
quotes, requests, invoices and users; webhook intake; checkpointed sync; health states; findings; a write
outbox; and the guided setup.

## 2. Jobber capability matrix

Jobber's documentation site refuses automated reads from this environment. Status says how each row is
known:

- **In code**: used by Selestial's connector against API version 2025-04-16. Covered by mocked tests only,
  not yet checked against a live account.
- **Docs**: Jobber's own documentation, as quoted in search results.
- **Reported**: third-party sources only.
- **Unverified**: no reliable source. Must be checked in the schema before it is used.

Every write stays **unverified until it is checked in the schema** with `jobberSchema:inspect` (section 6).

| Capability | Read | Write | Status | Limitations | Planned use |
|---|---|---|---|---|---|
| Account identity | `account { name }` (id to add) | — | In code | Need `id` for webhook routing | Confirm the business; bind webhooks |
| Clients, emails, phones | `clients(first, after)` with emails, phones, billing address, lead and archived flags | `clientCreate`, `clientEdit` | Read: in code. Write: reported | Contact fields are Jobber-owned | Customers; Sales and Retention context |
| Properties | `clientProperties` on a client | Unverified | Read: in code | Many per client | Properties (all of them) |
| Requests | `requests` | `requestCreate` | Reported | — | Sales: new opportunities |
| Quotes and line items | `quotes`, status, amounts | `quoteCreate` | Reported | Exact status values unverified | Sales: check approved, converted or archived before any follow-up |
| Jobs (one-off and recurring) | `jobs`, visits per job | `jobCreate` | Reported | How recurrence is exposed is unverified | The arrangement behind visits |
| Visits | `visits(filter: { startAt })`, `client { id }` | Assign, reschedule, complete: **unverified names** | Read: in code | Unscheduled visits have no `startAt` | Dispatch findings; Phase 4 writes if verified |
| Recurring schedules | Unverified | Unverified | Unverified | Must not be flattened | Shown with their visits |
| Team members (users) | `users` | — | Reported | A user isn't a cleaner | Suggested cleaner links |
| Products and services | `productOrServices` | — | Reported | — | Tell residential, commercial and STR work apart |
| Invoices and payment status | `invoices`, balances | `invoiceCreate` exists | Reported | **Never written by Selestial** | Read-only context |
| Notes | Per-object notes | `clientCreateNote`, `jobCreateNote`, `quoteCreateNote`, `requestCreateNote` (the older `*NoteCreate` names were removed) | Reported, citing Jobber's changelog | — | Optional: log an agent's change in Jobber |
| Custom fields | Account-level configurations, per-object values | An app may create up to 5 configurations per object type and can't write another app's fields | Docs | — | Not planned |
| Attachments, job forms | Unverified | Unverified | Unverified | — | Not planned for v1 |
| **Texts, emails, call history, sending** | **Not found in any source** | **Not found** | Treated as unavailable | — | Reply history comes from Quo, HighLevel or Gmail; sending through Selestial's channels |
| Webhooks | Payload names the topic, account and object, **not its contents**; signed `X-Jobber-Hmac-SHA256` (base64 HMAC-SHA256 of the body with the client secret); a topic needs its read scope | Endpoint per topic (`webhookEndpointCreate`, reported) | Docs (signature, payload); topic names unverified | Answer within one second | Accept, store, fetch the record asynchronously |
| `APP_DISCONNECT` | Webhook | — | Docs: required for Marketplace apps | — | Stop sync, cancel work, ask the Owner about records |
| `appDisconnect` | — | Mutation that removes the app from an account | Docs | — | Called when the Owner disconnects in Selestial |
| OAuth | Access token lasts 60 minutes; refresh-token rotation is on by default and **required for Marketplace apps**; the old refresh token dies immediately | — | Docs | PKCE support unverified | Single, lease-guarded refresher |
| Rate limits | Query-cost bucket (reported: 10,000 points, refilling 500 a second); `THROTTLED` error | — | Reported; `THROTTLED` in code | — | Cost-aware paging and back-off |

## 3. Record ownership

| Record | Owner | Selestial may change (v1) | External changes | Conflicts | Local to Selestial |
|---|---|---|---|---|---|
| Client contact (name, emails, phones, addresses, lead or archived) | Jobber | Nothing: the screen says to edit in Jobber and links there | Each sync overwrites these fields | None in v1 | Relationship, preferences, consent and communication settings, private notes, account owner, conversation hold |
| Property address | Jobber | Nothing | Overwritten on sync | None | Access instructions, crew notes, details, parking |
| Request | Jobber | Nothing | Mirrored | — | Sales' reading of it |
| Quote | Jobber | Nothing in Jobber. Follow-up messages go through Selestial's channels | Mirrored; approved, converted or archived **cancels queued follow-ups** | Follow-up re-checks the quote's state just before sending | Follow-up state in the Sales outbox |
| Jobber job (arrangement) | Jobber | Phase 4, only what is verified | Mirrored, keeping one-off vs recurring and every visit | — | — |
| Jobber visit | Jobber | Phase 4, if verified: assign a team member, move one visit | Mirrored | The action records the visit's state when proposed and re-reads it just before executing; if it changed, the action is cancelled and re-proposed | Findings, notes |
| Work booked in Selestial | Selestial | Everything (existing behaviour) | — | — | — |
| Jobber user | Jobber | Nothing | Mirrored | — | The owner-confirmed link to a Selestial cleaner |
| Invoice and payment status | Jobber | **Never** | Mirrored | — | Never counted as Selestial revenue and never posted to QuickBooks |

**What owners see.** An agent's change to a Jobber record shows **Waiting for Jobber** until Jobber
confirms it. It shows **Done** only once Jobber's response, or a re-read, shows the change. If Jobber
refuses, the screen shows **Jobber didn't accept this** with Jobber's own reason. When part of an action
works (for example, the assignment succeeds but the message fails), each part is shown separately.

**Times.** Jobber's ISO-8601 times are stored as instants together with the original string. They are
shown in the property's time zone, or the company's when the property has none. Unscheduled visits are
kept as unscheduled, never dropped. A cancellation, completion or skipped recurrence is a state on that
visit, not a deletion.

## 4. Architecture for Phase 2

**Jobber's work is not copied into Selestial's `jobs` table.** 63 modules read `jobs`, and many of them
act on what they find: Dispatch offers, reminders, confirmations, invoicing, cleaner pay and metrics.
Copying Jobber visits there would make every one of those a way to text a cleaner or customer, or to
invoice, about work that Jobber owns. Instead:

- **Clients and properties become real `customers` and `properties`**, linked by Jobber id. Inbound
  texts, Sales, Care and Retention all find the same client. There is no second customer database.
- **Jobber's jobs, visits, quotes, requests, invoices and users are kept in mirror tables keyed by
  Jobber's opaque id**, linked to the customer, property and (when confirmed) cleaner. No existing code
  reads them, so nothing acts on them by accident. The Calendar shows Jobber visits next to Selestial's
  in **one** calendar, and Dispatch's availability checks count them, so a cleaner is never booked in both.
- **One link table** maps (company, Jobber account, type, Jobber id) to a Selestial record. The existing
  `importedRecords` rows from the one-time import (numeric ids) are linked to it by a migration.
- **The existing `connectorConnections` row is extended**: Jobber account id, sealed access token and
  expiry, a refresh lease, and the health states connecting, importing, connected, partially synced,
  needs attention, reconnect required, and disconnected.
- **Sync runs** are checkpointed (cursor per record type, lease, attempt count) like migration runs.
  Incremental sync is driven by webhooks plus a periodic `updatedAt` reconciliation.
- **Webhook route** `/webhooks/jobber`: verify the HMAC on the raw body, store the event keyed by topic,
  item id and time, answer 200 straight away, and fetch the record in a scheduled action. Duplicate and
  out-of-order deliveries are harmless, because the fetched record is the truth.
- **A write outbox**, used only in Phase 4, modelled on `googleJobs`: one keyed row per intended change.
  A timeout is reconciled by re-reading the record before any retry, so a change is never applied twice.
- **Permissions**: new catalog actions (for example `dispatch.jobber_assign_visit`) stay unavailable until
  their mutation is verified, then default to Ask me first.
- **Plans**: gated on Operate through `agentMayAct`. Importing records is not metered; AI analysis and
  messages use the existing usage paths.

## 5. Developer Center changes

**None yet.** Keep the app read-only. Write scopes are added in Phase 4, only for mutations verified in
the schema. Phase 2 adds the webhook URL `https://stoic-gazelle-731.convex.site/webhooks/jobber` and its
topics once the route exists.

## 6. Verifying the API: what's needed from you

The capability matrix becomes verified when the schema is read from a connected **testing account**:

1. Set `JOBBER_CLIENT_ID` and `JOBBER_CLIENT_SECRET` on the production Convex deployment (if not already).
2. In the Developer Center, create a testing account. In a Selestial company used for testing (not a
   customer's), connect it from **Setup › Bring in what you already have › Jobber**.
3. Run, with that company's id:

   ```bash
   npx convex run --prod jobberSchema:inspect '{"companyId":"<company id>"}'
   ```

   It returns Jobber's queries, mutations and their inputs, the record types, enums and webhook topics.
   It reads no business records and returns no token. Save the output to
   `docs/integrations/jobber/schema.json`, or paste it into the conversation, and the matrix will be
   updated from it.

## 7. Phase 2 plan

1. Fix concurrent refresh with a lease and a check of which token was spent. Store the account id; keep
   the access token until it expires.
2. Link table, mirror tables, and the migration of existing `importedRecords` rows.
3. Paginated, checkpointed initial import: 12 months plus everything upcoming, every property, unscheduled
   visits kept.
4. Webhook route, durable events, async fetch, `APP_DISCONNECT`.
5. Periodic reconciliation, deleted or inaccessible records, health states.
6. Disconnect: `appDisconnect`, cancel queued work, and the Owner's keep-or-remove choice.
7. Tests for the failure cases in the brief that belong to this phase.

Sources: [App Authorization](https://developer.getjobber.com/docs/building_your_app/app_authorization/),
[Refresh Token Rotation](https://developer.getjobber.com/docs/building_your_app/refresh_token_rotation/),
[Setting up Webhooks](https://developer.getjobber.com/docs/using_jobbers_api/setting_up_webhooks/),
[App Lifecycle](https://developer.getjobber.com/docs/building_your_app/app_lifecycle/),
[Custom Fields](https://developer.getjobber.com/docs/using_jobbers_api/custom_fields/),
[Changelog](https://developer.getjobber.com/docs/changelog/),
[Hookdeck guide](https://hookdeck.com/webhooks/platforms/guide-to-jobber-webhooks-features-and-best-practices),
[Rollout](https://rollout.com/integration-guides/jobber/api-essentials),
[Truto](https://www.truto.one/integrations/detail/jobber/),
[Maton](https://docs.maton.ai/jobber),
[amp-labs connector](https://pkg.go.dev/github.com/amp-labs/connectors/providers/jobber).
