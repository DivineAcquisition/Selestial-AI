# Jobber integration — Phase 2: connection and read sync

December 3, 2026. Builds on [phase-1.md](phase-1.md) and [decisions.md](decisions.md). Nothing in this
phase writes to Jobber or messages anyone. The only call that changes anything in Jobber is
`appDisconnect`, which removes Selestial from the account when the Owner disconnects.

## What was built

| Piece | Where | What it does |
|---|---|---|
| Shared sign-in | `convex/jobberAccess.ts` | One access token per connection, reused until five minutes before it expires. Only the worker holding the refresh lease may refresh; the others wait for its result. A refresh token is never spent twice, which fixes the Phase 1 bug where two refreshes at once ended the connection. A refresh token Jobber refuses is deleted and the Owner is asked to reconnect. |
| Account identity | `convex/connectors.ts` (`jobberCallback`, `saveJobberConnection`) | After sign-in, the account is read from Jobber's API (`account { id name }`), never taken from the callback address. Refused: an account already connected to another Selestial company (**elsewhere**), and a different account from the one this company's records came from while those records are kept (**different_account**). Reconnecting the same account keeps everything. |
| PKCE | `convex/lib/connectors/jobber.ts` | S256 challenge on the sign-in, with the verifier sealed to the one-time state. **Off until `JOBBER_PKCE=on`**: turn it on only after a test sign-in with it succeeds. |
| Records | `convex/lib/jobber/schema.ts`, `convex/jobberSync.ts` | Clients become Selestial clients; all their properties become properties. Team members, requests, quotes, jobs, visits and invoices are kept in `jobberRecords`, keyed by Jobber's opaque id and linked to the client and property. No existing workflow reads that table. |
| Duplicate safety | `jobberSync.linkClient`, `resolveClient` | A client imported before (by the one-time read or a Jobber export) is found again by Jobber's client number. A client that may already exist in Selestial (same email, phone or name) is **held for a person to decide**, never merged on a guess. |
| First import | `jobberSync.start`, `step` | Operate only. Paginated, 25 records a page. Each page and its cursor are stored in one step, so an interrupted import resumes from the checkpoint and never stores a record twice. The last 12 months plus everything upcoming; open quotes and requests whatever their age; unscheduled visits kept. |
| Errors and throttling | `convex/lib/jobber/api.ts` | GraphQL errors are read on every answer, including a 200. A record type that fails stops on its own and is shown as **partially synced**; the other types continue. `THROTTLED` waits for the time Jobber's reported cost and restore rate say. |
| Webhooks | `convex/http.ts` `/webhooks/jobber` | `X-Jobber-Hmac-SHA256` is checked against the exact body. The delivery is stored once (duplicates are ignored) and answered at once; the record is then read from Jobber. A late delivery can never replace a newer version (`updatedAt` is compared). `*_DESTROY` marks a record as deleted (kept, not erased). |
| Reconciliation | `jobberSync.sweep` (cron every 10 minutes) | Resumes stalled imports, re-reads deliveries stuck for 15 minutes, and reconciles each account every six hours. Visits in the window that Jobber no longer lists are re-read and marked deleted or inaccessible. |
| Disconnect | `jobberSync.disconnect`, `disconnectedInJobber`, `chooseRecords` | Queued imports and deliveries are cancelled immediately. `appDisconnect` is called, then the credential is deleted. **Keep**: records stay as a snapshot, no longer synced. **Remove**: records from Jobber are deleted, and clients the sync created are archived (not deleted) unless Selestial has its own work for them. `APP_DISCONNECT` from Jobber stops everything and asks the Owner to choose. |
| Health | `jobberSync.status` | The states owners see: `not_connected`, `importing`, `connected`, `partially_synced`, `needs_attention`, `reconnect_required`, `disconnected`. Counts come from the records actually kept. |
| Data rights | `convex/lib/trust/*` | `jobberRecords` is part of the company export. All three new tables are deleted with the company. |

## Developer Center settings to add now

**Webhook URL:** `https://stoic-gazelle-731.convex.site/webhooks/jobber`

**Topics:** every create, update and destroy topic for clients, properties, requests, quotes, jobs,
visits and invoices, any other topic starting with those names (for example a quote-approved or
visit-complete topic), and **`APP_DISCONNECT`**. The code matches topics by prefix, so exact names don't
need a code change. Unknown topics are accepted and ignored.

**Scopes:** unchanged (read only).

**Environment variables (Convex production):**

| Name | Value |
|---|---|
| `JOBBER_CLIENT_ID` | Already set |
| `JOBBER_CLIENT_SECRET` | Already set. Also used to check webhook signatures; there is no separate webhook secret. |
| `JOBBER_PKCE` | Leave unset. Set to `on` only after a sign-in with PKCE has worked on the testing account. |

## Tests

`convex/jobberSync.test.ts` (10 tests), `convex/connectors.test.ts`, `convex/jobberSchema.test.ts`. The full
suite passes: 2,660 tests in 268 files, 24 skipped as before. **All are mocked**: a stand-in Jobber, nothing on
the network.

Covered: every record type imported, with a recurring job keeping each visit and an unscheduled visit kept;
nothing written to Jobber; no Selestial visits or invoices created; imported contacts carry no consent; the
Operate-only gate; a possible duplicate held, then resolved; an interrupted import resuming from its cursor
with no duplicates; one failing type with the rest kept; throttling waited out; signed, unsigned, duplicate,
late and deleting deliveries; the refresh lease, including a superseded refresh that must not overwrite; the
Owner's disconnect cancelling queued work and calling `appDisconnect`, with keep and remove; `APP_DISCONNECT`
from Jobber; one company per Jobber account; a different account refused; company isolation.

## Not verified live yet

Field names in `convex/lib/jobber/api.ts` must be checked against the schema output
(`jobberSchema:inspect`). Those from secondary sources: `requestStatus`, `quoteStatus`, `amounts { total }`,
`jobStatus`, `jobType`, `visitStatus`, `allDay`, `assignedUsers`, `invoiceStatus`,
`amounts { invoiceBalance }`, `issuedDate`, user `name { full }`, `email { raw }`, `phone { raw }`, and the
single-record roots (`client(id:)` and others). A wrong field fails only its own record type, with Jobber's
message shown as **partially synced**.

## Left for Phase 3

- A button in Setup and Connected apps to start the sync, choose what to bring over, and see progress.
  Today `jobberSync.start` exists, but no screen calls it.
- Jobber visits in the Calendar, and counted in Dispatch's availability checks, so a cleaner is never booked
  in both systems. Until then, nothing in Selestial books against them.
- Screens for clients held for review, team-member links, and the keep-or-remove choice.
- Findings from the records.

## Known limitations

- When Jobber changes a client's email or phone, the client record is updated, but its primary contact
  row (`clientContacts`) is not.
- Deleting a Selestial company deletes its Jobber records but doesn't call `appDisconnect`; the account's
  Owner removes Selestial in Jobber.
- Money is stored in cents without a currency code, because Jobber's currency field isn't verified yet.
