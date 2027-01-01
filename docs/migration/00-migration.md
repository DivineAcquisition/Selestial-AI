# Move to Selestial: guided migration

**An owner moving from other software or a spreadsheet chooses where their data is now and what to bring, follows that platform's export guide, uploads the files (or adds a Google Sheets worksheet), reviews every record, imports in the background, verifies the result, and releases the imported schedule when ready.**

## December 31, 2026: larger companies

- **Several files of one kind.** A long export is split into parts of 2,000 rows, so one kind of record often comes in several files. Rows
  are taken by their place in their own file, and a batch that ended between two rows at the same place passed over the other one: 7 of
  186 clients in three files stayed "Not imported yet". A run now also keeps which of them it did last (`migrationRuns.cursorAt`,
  `convex/migrationLarge.test.ts`). An import done before this can be finished with Import again: what is already written is left alone.
- **Columns once.** Confirming the columns of one part confirms the other parts of the same list: same kind, same column names, read the same
  way until then. A part someone set differently is left alone (`migration.confirmPart`).
- **Another round.** One round still takes 5,000 rows. When it is imported and nothing of it is held, "Start another round" on Verify opens
  the next one with the same source, timezone and service names (`migration.another`). Clients are found again by their number in the old
  system, so years of service history can follow the clients. Everything that asks for "the migration" gets the latest; an undo covers the
  latest round only, and the screen says so.

## December 11, 2026: migration hub

- **Where it lives.** Company › Move to Selestial (`/app/migration`, Owners and Managers). Linked from onboarding
  when the Owner says their records are in software ("View export guide", "Upload a file", or skip and come back),
  from Settings › Business, the empty Clients list and the Home banner.
- **Migration sources are not integrations.** Jobber, Housecall Pro, BookingKoala, Launch27 and ZenMaid (the maid
  product found in this repo) are named only inside this signed-in flow. They were removed from the integration
  catalogs (`src/lib/app/integrations.ts`, `convex/lib/integrations.ts`), the public site, the founding and campaign
  pages, the assessment and claim forms, Help & Support's tutorial filters and the developer docs.
  `src/lib/app/integrations.test.ts` keeps the two catalogs apart.
  **December 14, 2026:** the Owner allowed naming them on the public comparison pages (`/compare`,
  docs/website/02-search-visibility.md), which compare products and describe moving over as an export and import,
  never as a connection.
- **Step 1 now has three parts** (`step-source.tsx`, `convex/lib/migration/sources.ts`): choose the source; choose
  what to bring (clients, properties, services, upcoming work first; cleaners, recurring schedules, quotes,
  invoices after); and the export guide for each dataset with three facts — *Can export* (documented by the
  platform, steps awaiting verification, or no documented export), *Can import into Selestial* and *Needs manual
  setup* — numbered steps, who can do it, download or email, the platform's help link and the review date. Never
  asks for passwords or card details.
- **What actually imports** (`DATASET_INFO`): clients and properties import; upcoming work and cleaners import held
  (no Dispatch, messages, payments or assignments until the Owner releases); recurring schedules import after
  review (an exported frequency is not a rebuilt recurrence); invoices are kept for reference only (history and
  balances, never charged); services and quotes are not imported (services are set up in Services).
- **Google Sheets** (`docs/integrations/google.md`): a worksheet joins the same migration as an uploaded file.

### Export guides: what was verified (checked 2026-12-11 against each platform's help center)

| Source | Verified | Awaiting verification | No documented export |
|---|---|---|---|
| Jobber | Clients and properties, upcoming visits, recurring jobs, quotes, invoices (Insights › Reports, emailed), services (Pricebook) | — | Team members |
| Housecall Pro | Customers, jobs (upcoming work), price book (all emailed, Admin) | Properties, recurring, quotes, invoices | Employees |
| BookingKoala | Customers (download), invoices (download) | Properties, bookings, recurring, providers, services, quotes | — |
| Launch27 | — | Clients, upcoming bookings, recurring and the rest (its help center didn't load for automated reading) | — |
| ZenMaid | — | Clients, upcoming appointments, recurring and the rest (its help center didn't resolve) | — |

Unverified guides show general CSV steps with "Steps awaiting verification", never invented menus.

### Legacy connectors still running

Jobber (OAuth, signed webhooks, the 10-minute `jobberSync.sweep` cron, Settings › Jobber, calendar `jobber_visit`
items, Dispatch write actions, operations detectors) and Housecall Pro (API key) keep working for companies that
connected them. New connections: Settings › Jobber is no longer listed or searchable (it still opens for an
existing connection), and `connectors.connectHousecall` refuses a company with no earlier Housecall Pro connection.
New Jobber connections were already invite-only (`jobberInvites`); staff should stop issuing invites. Decommissioning
needs an owner decision: notify connected companies, stop the cron and webhooks, revoke tokens, keep imported
records and `importedRecords` history, then remove `JOBBER_CLIENT_ID/SECRET`.

Built November 20, 2026. This covers phases 1–4 of the brief: audit, the guided workspace with uploads and templates, mapping/preview/duplicates/corrections, and customer, property, recurring and upcoming-booking imports. Phases 5–7 (more record types, assisted-migration tools, undo, the full activation review) are listed under "Not yet".

## Product decisions (from the owner, November 20)

| Question | Decision |
|---|---|
| Scope of this pass | Phases 1–4, then review |
| Staff help | An Admin Support Session system is being built in another session; this work leaves the hook (`migrations.assistedBy`) and doesn't duplicate it |
| Excel | CSV only. An `.xlsx` upload is refused with "Save as CSV" steps |
| AI cost | Free during assisted migrations. This pass uses no model at all (see "AI") |
| Imported recurring price | Proposed as the property's own price, for the Owner's approval |
| Entry points | Settings › Business card, Clients empty state, onboarding, and a Home banner until the migration is released |
| Jobber / Housecall Pro connectors | CSV first; the read-only connection is mentioned only when the company already has one (December 11) |
| Assistance panel | Step guide plus live findings |

## Phase 1 audit: what existed

Inspected on `claude/youthful-bohr-rtj6ng` at `19614f1`.

| Area | Before | Now |
|---|---|---|
| Client import | `clientImports.check/commit`: one CSV of clients, keyed batches, `importedRecords` for repeat detection, no consent | Kept as the quick path in onboarding. The migration writes `importedRecords` too, so neither path copies the other's records |
| Column recognition | `lib/clients/importing.ts`: Jobber, Housecall Pro and BookingKoala headers | Reused for "looks like a … export"; `lib/migration/rules.ts` adds field catalogs for four record kinds |
| CSV parser | Browser only (`src/lib/app/csv.ts`) | Moved to `convex/lib/csv.ts`; files are parsed on the server. The browser module re-exports it |
| Connectors | Read-only Jobber (OAuth, needs app credentials) and Housecall Pro (API key) | Unchanged. Source cards mention them only when `connectors.status` says available |
| Recurring plans | `servicePlans` + `bookAhead`, priced by the engine | Imported plans are written `setup` + held; released plans use the same `bookAhead` |
| Visits | `createVisit` checks area/hours and calls Dispatch's `coverJob` immediately | Imported visits are written directly, held. Dispatch, the day-of-service watcher and ad conversions skip held visits |
| Property prices | `proposePropertyPrice` → Owner approval | Used for every imported recurring price |
| Consent | `suppressions`, `contactPermissions`; imports never consent | Imported documented opt-outs become suppressions (`reason: manual`, note naming the export). No permission is created |
| Background work | Activation's leased scheduler steps and cron sweep | Same pattern for import runs |
| In-app notices | `memberNotices` via `noticeInApp` | "Your import is ready to review" on completion |
| Staff support sessions | Not in this branch | Being built elsewhere; see "Not yet" |

## Verified against official provider documentation

| Provider | What was checked | Result |
|---|---|---|
| Housecall Pro | [How to import/export jobs and customers](https://help.housecallpro.com/en/articles/6797101-how-to-import-export-jobs-and-customers), [Price Book import/export](https://help.housecallpro.com/en/articles/7173129-price-book-import-or-export-services-and-materials) | Verified: Customers › Actions › Export and Jobs › Actions › Export each email a CSV from notifications@housecallpro.com; Admins only. These steps appear on the card |
| Jobber | help.getjobber.com, developer.getjobber.com | Not verified: both returned 403 to automated reads. The card says Selestial hasn't confirmed Jobber's menu names. The API's existence comes from Selestial's own connector, not from help pages |
| BookingKoala | bookingkoala.com, support.bookingkoala.com | Not verified: the proxy couldn't reach them (502). The card makes no menu claims and says there's no direct connection |

Column recognition for all three comes from the existing `lib/clients/importing.ts` header lists and the test fixtures. **It has not been checked against real export files from any provider.** Get a real export from each before the first assisted migrations.

## The workspace

`/app/migration`, Owners and Managers. Every entry point opens the same saved migration on its last step. The page carries the title and supporting copy from the brief.

1. **Choose your source**: six cards, each listing what works today and what doesn't. Export steps appear for the chosen source. A "What do you want to bring?" picker marks the kinds Selestial doesn't import yet as "Coming next".
2. **Add your files**: drag-and-drop CSVs (≤12 files, 5 MB and 2,000 rows each, 5,000 rows per migration). Each file is read on the server. Its card says what Selestial thinks it is, which columns told it so, and what's missing (bookings without customers, schedules without live services). Four templates download.
3. **Organize your information**: each column mapping shows the file's first values beside it; suggested columns are marked. Also: date format (proved from the files when possible, never guessed), timezone confirmation, and matching old service names to live Selestial services.
4. **Review & fix**: counts (ready, imported before, duplicates, needs review, needs correction, skipped). Certain duplicates and commercial accounts arrive already settled, each with a way to choose otherwise; only uncertain ones ask. Accounts sit above tabs per record kind, with filters, search, pagination and bulk actions for rows sharing one problem. Opening a row shows the source row beside the Selestial fields, editable inline with "put back the original". Its matches carry reasons. Choices: keep existing, update selected fields, create separately, skip, review later. Recurring rows preview their next four visits.
5. **Import**: what will happen per kind, what still blocks it, the "nothing goes live yet" guarantees, then a background run with real progress. Stop and re-run are both safe.
6. **Verify & activate**: per-kind counts that must add up to the file rows, links to records, a downloadable CSV of everything not imported and why, and a "what didn't transfer" list. Then the Owner-only release of held visits and plans, behind an explicit confirmation.

Screenshots are in `docs/screenshots/migration/`: desktop at 1440 wide, phone at 390. They render the real components against query results captured from the test scenario. Two wording fixes on Verify (record names in the links, the "not transferred" line) landed after the capture.

## Rules that hold everywhere

- **No guessing.** Dates, times, lengths, money and frequency are parsed deterministically (`lib/migration/rules.ts`). `03/04/2027` is read only in the order the files prove (any value with a part over 12) or the owner chooses. Missing prices, addresses, times and services stay missing as problems.
- **Every four weeks ≠ monthly.** `every_28_days` and `once_per_month` stay separate. "Biweekly" is read as every two weeks, with a note. "Bimonthly" requires a choice. Unsupported cadences (every 3 weeks, twice a week) are errors with guidance.
- **Certain duplicates settle themselves** (December 30, 2026, at the owner's request; `Auto` in `lib/migration/analyze.ts`). The owner's own choice always wins, and nothing already in Selestial is overwritten.
  - The same name with the same email or phone (or the same address) twice in the files: one customer, with every address.
  - The same name with the same email or phone as one existing customer or cleaner: kept as it is. A customer row with an address Selestial doesn't have still asks.
  - The same customer's address twice: one property. Door codes, notes and rooms only the later row gives fill what is empty on a property this import made.
  - A recurring service, booking, past visit or balance repeated exactly, line for line: left out once.
- **No merging on one shared value.** Any other match is shown with its reason ("Same email") and waits for a choice.
- **No guessed relationships.** A property, plan or booking links to a customer only when exactly one fits (source ID, or a name matching exactly one customer). When several fit, they are listed for the owner. A customer with several properties needs the address or property ID.
- **Commercial accounts**: rows for one business at different addresses form one account without a click, and "Keep separate" undoes it. Rows whose email and phone both differ from the first one's still ask, because they may have different owners. Filler such as "N/A" or "Residential" in the company column is not a business.
- **Owner edits are never overwritten.** Corrections live in `migrationRows.edits`, kept across re-checks and re-mappings. A check never writes over a row that changed while it ran (stamps).
- **Uploaded text is data.** No cell is sent to a model or treated as an instruction.

## Import: durable and idempotent

`convex/migration.ts` › `startImport` → `runStep` (scheduler):

- Order: customers → properties → recurring → bookings. A dependent row whose parent failed or was skipped fails with that reason.
- Each step writes up to 40 rows and advances the checkpoint **in the same transaction**, so an interruption never half-writes a batch.
- Each run holds a 2-minute lease. The cron `migration imports resume after an interruption` restarts expired runs. After 3 failed attempts on the same batch it marks that one row failed and moves on (bounded retries).
- Per-row results (`created`, `updated`, `linked`, `skipped`, `failed`, with a reason) are stored on the staged row.
- Every written record gets a `migrationLinks` row keyed by source + kind + the old system's ID (or a content key). A repeat upload, a retry or a second run finds it and links instead of copying. A visit at the same property and minute is linked, never doubled.
- The run writes as the member who started it, only while they're still an active Owner or Manager.
- Events: `migration.import_started`, `migration.imported`, `migration.released`.

## Migration stays separate from agent activation

| Path | What it does with imported records |
|---|---|
| Dispatch (`coverJob`, the 15-minute sweep) | Returns `held`: no offers, no cleaner texts |
| Day-of-service watcher | Skips held visits |
| Plan booking (`bookAhead`, daily cron) | Imported plans are `setup` and held, so nothing is booked |
| Google Ads conversions | Ignores migrated visits |
| Pricing | Imported plan prices are proposals in Services; plans carry no typed price |
| Messaging | No consent created. Opt-outs kept. Nothing sent (asserted in tests) |
| Events | No per-record `job.created`/`customer.created` is emitted, so activation's event wake isn't triggered |

**Release** (`migration.release`, Owner, `confirm: true`): un-holds visits (applies checklist templates, schedules Dispatch cover) and starts plans (`active`, or `paused` if paused in the source), which then book ahead. Days an imported visit already covers aren't booked again. Customers are not messaged.

## AI

This pass uses **no model**. Column, category and grouping suggestions come from rules, each shown with the source values behind it, and the assistant panel says so. Nothing is billed. The brief's model-assisted review (explaining odd values, smarter mapping) belongs with assisted migration and must use the billing disclosure in `lib/billing`. Per the owner's decision it will be free for assisted migrations.

## Data rights

`migrations` and `migrationLinks` are in the company export. `migrationFiles`, `migrationRows` and `migrationRuns` are listed in `NOT_EXPORTED` with reasons (`lib/trust/exportTables.ts`). Original uploads stay in storage with the migration; a removed or failed file is deleted.

## Tests

`convex/migration.test.ts` (13 tests) plus the full suite (119 files, all passing):

- Ambiguous dates, date-order proof, times, lengths, money, frequencies (4 weeks vs monthly, biweekly, bimonthly), file-kind and column guesses, opt-outs, category suggestions.
- A booking whose customer name matches two customers is not linked.
- Source cards: no integration claims for CSV, saved cards never move, Housecall Pro verified, Jobber not.
- Server-side file checks: Excel refused, a zip renamed `.csv` caught when read, the same file refused twice.
- End to end: duplicates flagged and decided, commercial grouping, a property ambiguity fixed by inline edits (originals kept), past and cancelled bookings skipped, bookings reconciled to the plan series (no double booking), timezone and column gates, reconciled counts, Harbor Dental's two sites under one account, Sam kept unchanged, opt-out suppressions with no permissions, plans held at no typed price with price proposals in review, visits held, Dispatch cover and plan booking doing nothing, no customer or cleaner messages, the in-app notice.
- Running the import again writes nothing; the same export uploaded again links instead of copying; release books ahead without doubling imported days.
- Release is Owner-only; Office can't open the migration.
- An interrupted import resumes from its checkpoint via the sweep, with a concurrent duplicate step, and ends with exactly 95 customers and no duplicates.
- Another company can't read or decide this company's rows.

## Phase 5: the rest of the records, and assisted migration

Built November 20, 2026, after Admin Support Sessions (#124) merged.

### Decisions (from the owner)

| Question | Decision |
|---|---|
| Past visits | Read-only history on the client, never jobs |
| Outstanding balances | Opening balances, reference only, by old invoice number |
| Imported cleaners | Onboarding, no invitation, held until released |
| Staff in a support session | Prepare only; the company's Owner or a Manager imports, and only the Owner releases |

### New record kinds

Import order: customers → properties → **cleaners** → recurring → bookings → **history** → **balances**.

| Kind | What it becomes | Never |
|---|---|---|
| Cleaners | `cleaners` via the existing `createWorker` (onboarding, requirement template), `migration.held`, weekly availability windows when the file says something clear ("Mon-Fri 8am-4pm") | Employment status is never guessed: a missing or unclear value is a problem to fix. Unreadable availability is noted, not set. Someone marked terminated or inactive is skipped unless the owner picks "Import anyway". No invitation, onboarding follow-up or offer is sent while held (`lib/cleaners/followUps.ts` skips held cleaners) |
| Service history | `importedHistory`, shown on the client's Services tab as "From Jobber" (or the source) | Not a job, so never paid, invoiced, reviewed, followed up or counted. Future dates are skipped with a pointer to the bookings file |
| Balances | `openingBalances`, shown on the client's Billing tab (Owner only) with a total | Never a Selestial invoice, charged, reminded or added to what the client owes. Each needs its old invoice number; the same number twice is a duplicate, and a re-import links instead of adding. Zero balances are skipped. Credits are refused. A customer with several rows gets a "not a running total?" check |
| Consent | Customer columns for all/texts/email/marketing opt-outs, kept as suppressions with their scope. "Consent recorded" text goes to the client's Owner-only note | No permission is created, ever: the old system's evidence didn't come with the file |
| Agreements, services, other | Kept with the migration and reported as not transferred. Agreements point to Agreements › upload, where a signature is never assumed | |

Templates now cover all seven kinds. Source cards say balances come over for reference only.

### Assisted migration

Uses the merged Admin Support Sessions (`docs/operations/03-support-sessions.md`); nothing is duplicated.

- Every migration prep mutation (open, files, mapping, services, grouping, decisions, edits, categories, recheck, reopen) is opened to Manage-mode sessions under `records.edit`. Each change is written to `supportEvents` with a readable summary ("decided records in the migration"). View mode can read but not change.
- **Attribution:**
  - Rows keep the actual staff member and session (`decision.staff`, `editedByStaff`), and `migrations.assistedBy` lists who helped.
  - The company sees "By Selestial Support", matching the rest of the platform.
- **Questions for the owner:** staff can `askOwner` on rows they can't settle. The owner gets a banner, a "Questions" filter and the question on the record, and answers by deciding the row, which clears it.
- **Limits:**
  - `startImport` and `release` aren't opened to support sessions, so the backend refuses them there.
  - The staff UI says the company imports and releases.
  - Staff can't send messages or spend money: no migration function does either.
- AI review stays off. Nothing is billed.

### Release, split

`release` takes `schedule` and `team`. The schedule part sends held visits to Dispatch and starts held plans; the team part un-holds cleaners, who stay onboarding and start getting the usual onboarding follow-ups. The Verify step describes each part, with counts, before the Owner confirms.

### Tests

The original 13, plus:

- employment-status and availability rules;
- an end-to-end run with team, history, balances and consent files: held onboarding cleaners with no follow-ups or invitations until the team is released, no jobs or invoices from history or balances, duplicate invoices counted once, scoped opt-outs, a consent note with no permission, balanced counts, and history and balances on the client;
- an assisted run: View refused, Manage with the owner's grant, staff decisions and questions attributed and logged, import and release refused in the session, and the owner's answer clearing the question.

Full suite: 121 files passing. Screenshots: `docs/screenshots/migration/*-p5-*.png` (the "$700" in the balance note there predates the fix that leaves skipped duplicates out of that total).

## Phase 6: undo, activation review, completion email

Built November 20, 2026, after main gained Operations recovery, tutorials, and a second, quicker importer from another session (#125 and the tutorials work).

### Decisions (from the owner)

| Question | Decision |
|---|---|
| Two importers | Keep both, clearly labeled. The quick setup import (`convex/migrationImports.ts`) stays for a client list plus appointments or schedules waiting to be set up; the guided migration is the full path. Each points to the other |
| Undo | Owner only. Managers see the preview; support sessions can't undo |
| Activation | Per workflow |
| Completion email | Owner only (Owners and Managers still get the in-app notice) |

### Merging main

Both versions added `convex/lib/migration/schema.ts`. It now holds both table sets: `migrationRecords` and `migrationImportRuns` for the quick import, and the guided tables. Setup shows the guided-migration card above the quick-import step, and Home keeps both the migration banner and main's issue cards. Every test from both branches passes.

### Undo (`lib/migration/undo.ts`; `migration.undoPreview`, `migration.undo`, `migration.undoStep`)

- **Only what the import created.** Records it matched or updated (`linked`, `updated`) were already the company's and are never removed.
- **Preview first.** For each kind it shows how many records can be undone, and every record that will stay, with the reason. Choosing customers includes everything they own.
- **"Touched" means any of these:**
  - Visits: started, released to Dispatch, offered, invoiced or messaged.
  - Plans: started, changed, or booked visits of their own.
  - Properties: edited, with outside visits or plans, an approved price, or an agreement.
  - Team members: released, status changed, offered work, onboarding started, messaged, or an agreement.
  - Customers: edited, invoiced, messaged, notes added, in the sales pipeline, a care case, an agreement, quick-import records, or outside visits, plans, properties or contacts.
  - Each record is judged on its own. An untouched imported visit of an edited customer is undone, and the customer stays.
- **Durable.** Undo works dependents first (visits → plans → history → balances → properties → team → customers), 25 links per checkpointed step. The same sweep cron resumes a stalled undo.
- **What's removed with a record:** a customer takes its contacts, its directory rows and its `importedRecords` entries. A plan's imported price proposal is withdrawn. A team member's requirements, availability and follow-ups go with them.
- **What's never removed:** opt-outs (suppressions). An undo never makes anyone reachable.
- **Rows afterwards:** undone rows are marked, left decided "skip" (importing again doesn't bring them back unless someone takes back the skip), and counted in a new **Undone** column. The report stays balanced. Kept records show "Kept by undo" with the reason, in Review & fix and in the downloadable report.

### Activation review (`migration.activationReview`)

Three workflows, each with its records, what it does, its Agent controls level, what's missing, approvals still needed, and an estimate of messages and cost at the current rate card ($0.025 a text segment):

| Workflow | Records | Missing / approvals it checks |
|---|---|---|
| Dispatch offers imported visits | Held visits, how many in the next two weeks, the first date | Dispatch paused, first offers Off, no active cleaner, texting not set up; Ask me first |
| Recurring services start booking | Held plans; visits they'd book in four weeks minus days imported visits cover | Imported prices waiting in Services |
| Team onboarding follow-ups | Held team members | No phone or email, reminders Off, texting not set up; Ask me first |

It also lists what isn't affected: customers aren't messaged, balances aren't reminded, no consent was created. `release` now takes `visits`, `plans` and `team` separately, and records when each was turned on.

### Completion email

A new `migration_complete` notice (Owner audience), sent through the shared notice router (preferences, quiet hours, outbox) when an import finishes. It's composed with the platform alert template: the counts, what needs attention, "nothing has been sent to customers or cleaners", and a button to Verify.

### Two importers, side by side

The quick setup step says what it is and links to the guided migration. The guided Files step explains that quick-import clients are recognized. Appointments and recurring services the quick import is still holding are flagged as possible duplicates, so nothing is booked twice.

### Tests

20 migration tests (plus the full suite, 124 files):
- the completion email reaches the Owner;
- the review's counts, missing pieces and approvals; a plans-only release keeps imported visits held;
- undo removes untouched records, keeps an edited customer and a matched existing one with reasons, withdraws price proposals, keeps opt-outs, balances the report, is Owner-only, and doesn't bring undone rows back on re-import;
- a visit released to Dispatch is kept by undo;
- an appointment from the quick import is flagged instead of booked twice.

Screenshots: `docs/screenshots/migration/*-p6-verify.png`. The first-visit date and the $0.025 rate formatting were fixed after the capture.

## Phase 7: assignment checks, the brief's test checklist, visual verification

Built November 20, 2026, after main gained Operations phase 4 (#126; merged cleanly apart from one export-registry line).

### Decisions (from the owner)

| Question | Decision |
|---|---|
| Real export samples | The owner will provide them. Until they're checked, recognition is reported as unverified (see the final report) |
| Cleaner assignments in files | Flag conflicts, and keep a matched cleaner as the preferred cleaner |

### Assignment checks and preferred cleaners

- **Matching.** The old system's cleaner is matched to the existing team or to the imported team file, by exact name or by a first name that fits exactly one person. The same person in both counts once, preferring the team record. Several possible matches, or none, are noted, not guessed.
- **Flags, which never block a row:**
  - double-bookings, meaning the same cleaner on overlapping visits;
  - a visit outside the cleaner's weekly availability;
  - no availability on file;
  - availability that couldn't be read.
  The assistant panel counts these conflicts.
- **The match is kept as preferred, never assigned.** It's stored on the visit (`jobs.preferredCleanerIds`, new) or the plan (`servicePlans.preferredCleanerIds`, which existed but nothing read).
- **Dispatch.** `lib/dispatch/facts.ts` passes a job's and its plan's preferred cleaners to `rankCleaners`, which asks a qualifying preferred cleaner first ("is this customer's usual cleaner"). Eligibility runs before ranking, so a preference never gets past a check: an out-of-area preferred cleaner stays excluded.

### Tests added for the brief's checklist

| Brief item | Where it's tested |
|---|---|
| Repeated files | Phase 1: re-run writes nothing; re-upload links. Phase 5: duplicate invoices counted once |
| Interrupted imports | Phase 1: lease expiry plus sweep plus a concurrent duplicate step ends with exactly 95 customers. Undo resumes the same way |
| Ambiguous dates | Rules tests; phase 7: a row waits until the owner picks day/month, then reads April 3 |
| Multiple properties | Commercial grouping, the "several properties, say which" review, grouped sites becoming properties |
| Duplicate contacts | Matches with reasons, keep-existing and update-fields; phase 7: a household sharing an email is flagged with the household note, never merged |
| Recurrence conflicts | Phase 1: bookings reconciled to the plan series. Phase 7: a second booking on the same series day is a duplicate, a visit moved by a day stands for its series day, a far-off one is separate, and a release books no day twice |
| Partial failures | Phase 7: a service archived mid-import fails only the visits, with the reason. The customer is created, counts balance, and after a fix the owner re-decides and imports |
| Cross-company access | Phase 1: another company can't read or decide rows. Support sessions are bound to their company |
| Consent preservation | Phases 1 and 5: no permission is ever created; opt-outs are kept with their scope; consent text becomes an Owner note. Phase 6: undo never removes an opt-out |
| No unintended agent actions | Held visits, plans and team. Dispatch cover, plan booking, follow-up sweeps and ad conversions do nothing. No customer or cleaner messages. Release is per workflow and Owner-only |

Migration tests: 25. Full suite after the merge: 125 files, 1,422 tests passing.

### Visual verification

One fresh scenario with every record kind, an existing client and a commercial account was rendered through every step, using the real components and query results captured from the backend. Each step was checked at 1440 and 390 wide: 8 screens at each width.

- **Accessibility:** axe-core WCAG 2 A/AA scan. The first pass found five issues, now fixed:
  - low contrast on the source-card monograms and the "Coming next" pills;
  - a link marked by color only;
  - an unlabeled file input;
  - scrollable tables keyboard users couldn't reach (now focusable regions).
  The final pass found no violations on any screen.
- **Layout:** no horizontal overflow at 390 wide on any screen.
- **Console:** no errors.
- Results: `docs/screenshots/migration/final/` (screenshots and `accessibility.json`).

## Final report

### Supported today

- **The guided workspace** at `/app/migration`: six steps, saved and resumable, opened from setup, Settings, the Clients empty state and a Home banner. Every entry point opens the same migration. It includes the assistant panel, real progress, and a desktop and phone layout.
- **Sources:**
  - Jobber, Housecall Pro, BookingKoala, spreadsheet and other systems by CSV.
  - "Help from Selestial" through Admin Support Sessions.
  - Read-only Jobber and Housecall Pro connections are mentioned only when configured, and are never called an integration for a CSV.
  - Excel files are refused with Save-as-CSV steps.
  - Templates for all seven record kinds.
- **Records imported:**
  - customers (person or business, categories, commercial accounts);
  - properties (details, access, site contacts);
  - team members (onboarding, held, availability);
  - recurring services (held plans, price proposals);
  - upcoming bookings (held visits, reconciled with plans, preferred cleaners);
  - service history (read-only);
  - opening balances (reference only);
  - opt-outs, kept with their scope.
- **Review:**
  - Deterministic dates, times, money and recurrence. Nothing invented.
  - Duplicates matched with reasons; only certain ones settle without a choice. Relationships linked only when certain.
  - Inline corrections the owner owns; bulk actions for similar problems; owner questions from staff.
- **Import:** background and resumable. Retries and re-uploads never copy anything. Parents come before dependents. Each row gets its own result, and failures are isolated.
- **After the import:**
  - A reconciled report with links and a downloadable CSV of everything not imported.
  - An in-app notice and a branded email to the Owner.
  - Per-workflow activation review and release.
  - Owner-only undo of untouched records, with reasons for what stays.
- **Assisted migration:** staff prepare in Manage sessions under `records.edit`, attributed and logged. Staff can't import, release or undo.

### Verified against real export samples

- **None yet.** Column recognition for Jobber, Housecall Pro and BookingKoala has only been tested against files written for the tests. The owner is providing real exports. When they arrive, they'll be added as test fixtures and any column the guessers miss will be fixed.
- Housecall Pro's export steps (menu path, emailed CSV, Admins only) were checked against its official help center on November 20, 2026. Jobber's and BookingKoala's help sites couldn't be read, and their cards say so.

### Not supported

- Excel files, and connector reads inside the migration (CSV only).
- Agreement documents inside the migration: they go through Agreements, where a signature is never assumed.
- Services as new Selestial services: bookings are matched to existing live services instead.
- Payments, saved cards, subscriptions, bank details and credits.
- Model-assisted review: no AI reads files, and nothing is billed. Planned free for assisted migrations.
- Assigning cleaners: matches are only preferences that Dispatch weighs.
- A universal rollback: undo covers untouched records only.
- One importer: the quick setup import and the guided migration still coexist, labeled, with cross-importer duplicate checks.

