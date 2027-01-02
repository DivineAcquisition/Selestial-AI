# Prospector: campaigns, destinations and the owner's path from first search to booked walkthrough

Audit of `main` at `f6c0a4f` (contains the reviewed `95c1b23`) on 2026-12-19, followed by what was built. The Owner's
decisions are in `01-decisions.md` (decisions 11–14 were added for this work), the architecture in
`02-architecture.md`, the launch report and go-live matrix in `04-launch.md`.

## 1. Gap table (before this work)

Status words: **Existing** works and is tested; **Partial** exists but doesn't meet the promise; **Missing** not in the
code; **Externally blocked** needs a provider or Owner approval outside the code; **Unverified** can't be
established from the repository or a safe runtime check.

| Behaviour | Status | Evidence |
| --- | --- | --- |
| Entry route and deep links (`/app/agents/prospector`, `accounts`, `activity`, `conversations`, `strategy`, `?account=`) | Existing | `src/app/(product)/app/agents/prospector/*`, `shared.tsx` `useAccountParam` |
| A clear first action on an empty account | Partial | `onboarding.tsx`: a long strategy form; the only start is "Confirm and start" at the bottom, after "Review". No example, no import entry. |
| "Find more" | Partial | `overview.tsx` header; it queues a research batch (`findMoreAs`) but reads like a search box. |
| First email review | Partial | Decision 7 is enforced (`gate.ts reviewState`, `outreach.ts askToSend`), but the Owner reviews it in shared Approvals (`overview.tsx FirstReview` links to `/app/approvals?open=…`), after research has already chosen the recipients. |
| Owner-visible unit of work ("campaign") | Missing | `prospectorSettings` is one company-wide strategy; `prospectorRuns` are research batches (`first:<company>`, `batch:<day>:<member>`). Nothing names, pauses or archives a cohort. |
| Selecting who receives outreach | Missing | Every `ready` organization in a run is prepared automatically (`prospectorWork.ts prepareStep`). |
| One readiness answer | Partial | Overview `blockers`, onboarding `essentials`, `mailboxView`, `providerViews`, `workspaceState`; each screen assembles its own subset, the launch gate (`checkBeforeSend`) a different one. Generic "Fix this" links. |
| Sending from the company's Gmail with Outreach purpose, gate at send time, threading, List-Unsubscribe, uncertain sends never retried | Existing | `prospectorSend.ts`, `gate.ts`, `optout.ts`, `lib/recruiter/gmail.ts rawMessage` |
| Links in the sent message | Partial | `rawMessage` produces `text/plain; charset=UTF-8`, 8bit, no HTML part. A full `https://` URL in the text survives and is linked by mail clients. No CTA link was ever written into an email. |
| Rules composer (greeting, one usable fact, industry angle, reply ask, claims check, CAN-SPAM footer) | Existing | `compose.ts`, `marketing/claims.ts` |
| Structured AI writing | Externally blocked | `prospector_message_draft` has no approved rate on the active card (`rateCards.ts`; `2026-12p`, in force since December 23, 2026, prices it). Decision 3. |
| Discovery (Hunter Discover, Data Axle) | Externally blocked | `providers/*Status()`: Awaiting access until `*_PLATFORM_USE=approved`. Data Axle mapping unverified. |
| Contact verification | Externally blocked | Hunter is the only verifier (`PROVIDER_INFO`); needs Hunter approval **and** rate card `2026-12p` (`prospector_email_verification` priced `null` on the active card). |
| Gmail `gmail.send` Google verification | Unverified | Not observable from the code. A company whose mailbox connected with `canSend` can send; Google's app-verification state is shown as Unknown. |
| Reply capture | Partial/Unverified | Reply address needs `SALES_REPLY_DOMAIN` (`replies.ts replyAddressFor`); mailbox reader needs `gmail.readonly` approval. Set state is checked at runtime; production values are unverified here. |
| Commercial booking experience | Existing (request only) | `lib/booking/definition.ts`: `estimate_request`, `walkthrough_request` "never reserve a crew"; `handoff.ts submitRequest` opens a Sales **task**, not an opportunity. |
| Public confirmed-slot walkthrough booking | **Missing** | No walkthrough hours anywhere (`grep walkthroughHours` → nothing). `assessments.request/schedule` are signed-in Sales mutations that need a Sales draft. Decision 6's "Sales sends a booking link" is recorded as not built (`04-launch.md`, "Where the build differs"). `/book-a-call` + `demoBookings.ts` are Selestial's own demo calendar (Cal.com) and must never be used for a customer's prospects. |
| Opaque, purpose-scoped, revocable customer links | Existing primitive | `lib/sales/links.ts` (HMAC `publicId.signature`, per-kind words, `ACTION_LINK_SECRET`), `salesLinkQuery/Mutation` builders, `/c/*` pages. |
| Sales intake as opportunity, idempotent by key | Existing | `lib/sales/intake.ts fileInquiry(dedupeKey)`, `lib/prospector/handoff.ts handOff` |
| Walkthrough counted only when saved with a time | Existing | `outcomes.ts walkthroughsBooked` |
| Recurring list replenishment | Partial | "Find more" by hand, once a day; no explicit weekly target. |
| Chat drafting a campaign | Missing | `prospectorTools.ts`: reads, account actions, `find_more`, `adjust_strategy`. |

## 2. What was built

Each part names its files and the tests that hold it. Nothing here sends a real email, spends real credits or
changes a provider setting: every test runs on fixtures (`.example` and `.test` domains, `tests/fakeGoogle.ts`, the
`fixture-2026-11` rate card).

### 2.1 The campaign is the unit (`convex/prospectorCampaigns.ts`, `convex/lib/prospector/campaigns.ts`)

- **Tables** (`convex/lib/prospector/schema.ts`): `prospectorCampaigns` (draft, active, paused, archived; a version
  number bumped by every change the Owner approves), `prospectorEnrollments` (selected, excluded, enrolled, stopped;
  one row per campaign and business), `prospectorDrafts` (the written parts of an email, per campaign, business and
  version), `prospectorLinks` and `prospectorRequests` (below). All new fields on existing tables are optional.
- **Campaign mode.** `prospectorSettings.campaignsAt` is set the first time the Owner authorizes a campaign search or
  launches a campaign. From then on `prospectorWork.prepareStep` prepares a first email only for a business enrolled
  in an **active** campaign whose approval is **current**; every other ready business waits with "Ready. Choose it
  in a campaign to email it." Threads started before campaign mode keep going under the gate they started under.
- **Audience.** `judge` puts every business into one bucket with the reason and the next action: ready, needs a
  contact, needs research, unverifiable, excluded, do not contact, customer, owned by Sales, in another campaign,
  contacted recently. `choose` accepts only `ready`, checked again on the server, up to the campaign's total.
- **Approval bound to a version.** `reviewOf` fingerprints the version, ask, destination, guidance, sender, the sorted
  chosen businesses, the schedule, the review mode and the first email's parts. `launch` (Owner only) recomputes it
  and refuses a mismatch ("Something changed since you opened this review"). Any later change that widens what was
  approved (`changeCampaign`) pauses an active campaign with the reason; a narrowing change keeps it running.
  `resume` needs a current approval.
- **One live campaign per company.** `launch` refuses while another is active or paused.
- **Gate at send time** (`gate.ts checkBeforeSend`): an archived campaign stops the thread; a paused campaign or a
  version mismatch holds it ("later"), so nothing queued before a pause goes out after it.
- **Enrollment** (`enrollChunk`) is idempotent and chunked (20 at a time), and stops if the approved version changes.
- **Archive** stops the campaign's threads and cancels everything waiting.
- **Keep finding matches** is off unless the Owner turns it on in the When step (a manager can't). When on, the cron
  (every 6 hours, one search per campaign per week, key `keep:<campaign>:<week>`) runs a research batch with the
  campaign's credit ceiling and enrolls only businesses that judge as ready, up to the total.
- Tests: `convex/prospectorCampaigns.test.ts` (draft → search → choose → approve, hash mismatch, manager refused,
  one live campaign, change → pause → re-approve, archive).

### 2.2 Paid search is authorized per campaign (`findBusinesses`)

Owner only, with `acknowledged: true` and a credit ceiling. Refused when the price isn't published on the active
card (`priceOf` is null on today's production card, so production refuses with "Selestial hasn't published its
price yet"), when the ceiling is below one business's cost or above what's left this month, or when discovery
isn't ready. The run carries `creditCeiling`; `prospectorWork.openPaid` stops paid calls at that ceiling, counted from
the run's own receipts. Agent Controls are not changed by a search.

### 2.3 Shared readiness (`convex/lib/prospector/readiness.ts`)

One result for discovery, verification, drafting, sending, replies and destination, each with status (Ready,
Limited, Needs setup, Waiting on Selestial, Unknown), reason, who resolves it, the next action and a deep link that
carries `?return=`. Provider status comes from the existing status functions and the live rate card; Gmail's Google
verification is shown as Unknown because it can't be read at runtime. The UI (`readiness.tsx`) and `launch` read the
same result.

### 2.4 The email (`convex/lib/prospector/write.ts`)

Only the parts are written (subject, opening, offer, closing); greeting, the link line, sender, postal address and the
unsubscribe line are rendered deterministically. `validateParts` refuses links, prices and claims not in the approved
list, and holds a weak or unsupported opening as **Needs review**, which is never sent without a person. Plain text.
The draft shows its word count against the 60–100 word target and flags it outside that range; a body over 160
words is refused at preparation. The writer is the rules writer: the model writer is not wired because `prospector_message_draft`
has no approved rate. Edits (`editDraft`) are held to the same checks. Follow-ups are generated, not editable.

### 2.5 Destinations (`convex/prospectorPublic.ts`, `convex/lib/sales/walkthroughs.ts`, `src/components/prospector/visit-page.tsx`)

- **Links.** One opaque link per campaign thread and purpose (`/c/visit/<publicId.signature>`), signed with
  `ACTION_LINK_SECRET`, expiring after 60 days, carrying no personal details. Preview links (the Owner's "Open as
  recipient") look the same and file nothing.
- **Opening the page** changes only a view count, after the page has rendered in a browser; a prefetch or a mail
  scanner creates nothing, marks no interest, holds no time and stops no outreach. The page shows the company's name
  and services, never the recipient's details, so a forward shows nothing private.
- **Walkthrough hours** (Playbook › Walkthrough hours, `/app/agents/prospector/playbook?part=hours`, `salesWalkthroughs.ts`): who goes, length, buffer,
  notice, how far ahead, hours by weekday, days off. Open times exclude scheduled assessments and held requests;
  `requireOpen` rechecks a time in the same transaction that holds it, so one time is booked once.
- **No open times** (or no hours): the page takes a walkthrough request instead. **Quote request**: the same form
  without a time.
- **Submit** is idempotent by a client key, rate limited, honeypot-guarded, at most three open requests per link.
  `route` (idempotent, retried every 5 minutes, "needs attention" after three failures) files the Sales opportunity
  through `fileInquiry` with `dedupeKey prospector:<thread>`, adds a Sales note that says who asked, any mismatch with
  the emailed contact, and "Sourced by Prospector", stops the thread, hands the business to Sales and, for a booked
  time, saves a scheduled assessment. The walkthrough counts as booked only then (`walkthroughsBooked`).
- **Manage page** (`/c/visit/manage/<token>`): change the time or cancel, up to an hour before. Each change notes
  Sales.
- Tests: `convex/prospectorCampaigns.test.ts` "the link in the email" (no recipient data on the page, opening changes
  nothing, preview files nothing, honeypot, idempotent submit and route, Sales handoff stops the thread, double
  booking refused, reschedule, cancel, a booking token can't open the visit page).

### 2.6 Screens

| Route | What |
| --- | --- |
| `/app/agents/prospector` | `home.tsx`: an empty account sees Start outreach, Import my list, See an example. Existing campaigns show one next step (Continue setup, Review first email, Fix sending, Resume outreach, View campaign), the list, and "What works right now". Accounts confirmed before campaigns keep their Overview with the campaign list above it. |
| `/app/agents/prospector/campaigns/[id]` | `campaign-setup.tsx` (Who, Which, Ask, When; resumes at the saved step; separate Save draft, Find businesses, Prepare emails, Approve & start outreach) and `campaign.tsx` (daily view: status, sender, today's allowance, next send from the real queue, Pause/Resume, one main action, counts that open their records, the funnel, settings in a drawer). |
| `/app/agents/prospector/guide` | "Send your first campaign". |
| `/c/visit/[token]`, `/c/visit/manage/[token]` | The public pages. `noindex`, `no-referrer`. |

### 2.7 Chat (`convex/lib/chat/prospectorTools.ts`)

Chat takes a campaign from an idea to its first email (decision 19), through the functions the screens use:

| Tool | Who | What |
| --- | --- | --- |
| `prospector_campaign` | anyone in the office | Where a campaign stands, what blocks it and the next step |
| `prospector_draft_campaign` | manager, approved preview | A draft. Nothing searched, spent or sent |
| `prospector_find_businesses` | Owner, approved preview | One search within a credit ceiling (`findBusinessesAs`). The first one also sets Prospector up |
| `prospector_prepare_campaign` | manager | Chooses the ready businesses in the campaign's places and writes the first emails. Sends and approves nothing |
| `prospector_start_campaign` | Owner, approved preview | `launchAs`. The preview is the whole first email, its sender, the businesses and the limits, bound to `reviewOf`'s fingerprint |

The same tools work in Prospector's own chat (`use_app_action`). An agent's approval summary is short, so a tool marked
`wholePreview` puts its whole preview in the approval's `authorizes` (up to 6,000 characters; longer is refused, never
cut), shown on the card before the press.

`prospector_commercial_service` (manager; `lib/prospector/service.ts`) sets up the service Prospector offers when none is
published. It drafts one service from the campaign's targets, the buildings and hours confirmed in setup, and the templates' task
lists, and returns the next question to ask (buildings, price, tasks, hours, and any equipment or insurance the work
needs). A template's example amounts are never used: without an amount from the person it is quoted after a walkthrough.
The Owner publishes it with `publish_service`. `servicesToOffer` then offers it to a campaign drafted before it existed.

`prospector_find_more` still refuses in campaign mode, because a search belongs to its campaign.

A search looks in the towns the campaign names (`placesFor`); ZIP codes and counties aren't towns a source can search, so
a campaign that names only those looks everywhere the company works.

### 2.7b The Gmail already connected (`convex/lib/prospector/mailbox.ts`)

`outreachMailboxOf` (an inbox with the Outreach purpose) is what sends and reads replies. `offeredMailboxOf` is what
readiness, the review and the launch use: that inbox, or a working Gmail connected for other agents that may send.
Launching adds Outreach to it (`inboxes.setPurposesAs`). It isn't offered when a campaign is already approved (the Owner
may have taken Outreach off on purpose), or to a company that runs Prospector without campaigns.

### 2.8 Screenshots

`docs/prospector/screens/`, taken by the visual check (`node tests/visual/app.mjs <dir> prospector`) from the test
backend's own answers at each stage (`tests/fixtures/prospectorScreens.json`, written by
`convex/prospectorCampaigns.test.ts` with `PROSPECTOR_SCREENS_OUT`). Each screen at 1440, 1024, 390 and 320 wide:
`first` (empty account), `which` (choosing businesses), `review` (When step with the approval), `running` (daily
view), `visit` (the page the email links to), `manage` (change or cancel). Also `example`, `guide`, `hours`, `ask` and
`results` at 1440 and 390, the daily view in dark, and the full review page. The check fails on a page error or a
screen wider than its viewport; all passed in light and dark.

## 3. What isn't built, and why

| Item | Why |
| --- | --- |
| AI-written parts | `prospector_message_draft` has no approved rate (decision 3). The rules writer fills the same parts; a model writer slots into `ensureDraft` and is held to `validateParts`. |
| A test send to the Owner's inbox | Sending a real email from the company's mailbox is outside what this work may do, and there is no non-production send path that proves anything about Gmail delivery. "Open as recipient" and the rendered draft show exactly what goes. |
| A confirmation email to the prospect | There is no transactional path from the company to a prospect that isn't cold outreach, and Resend forbids it (decision 1). The page shows the confirmation, an `.ics` made in the browser and the manage link. Sales can confirm from the opportunity. |
| Editing follow-ups | Generated from the approved parts; changing the first email regenerates them. |
| Sender rotation across several mailboxes | The daily allowance is per company mailbox, as before. |

## 4. Rollout and rollback

**Rollout.** Deploy the Convex functions and the app together; no backfill or migration runs. Every new field is
optional and every new table starts empty, so:

- no business is enrolled, no campaign exists and no permission changes on deploy;
- companies already running Prospector (`status: active`, no `campaignsAt`) keep the Overview and their flow exactly as
  before until their Owner authorizes a campaign search or launches a campaign;
- paused, dormant or previously queued work stays as it was: campaign mode only narrows what `prepareStep` prepares,
  and the gate only adds holds.

**Rollback.** Revert the app and functions. Campaign rows, enrollments, drafts, links and requests stay in their
tables (they're in the export and deletion catalogs). Emails already prepared for a campaign remain under the old
gate, which still requires the first-email review and Agent Controls; to stop them, the Owner pauses Prospector in
Agent Controls before the rollback. Public links stop resolving with the reverted code; requests already routed are
in Sales.

## 5. Operator checklist (before the first real campaign)

1. Confirm `ACTION_LINK_SECRET` and `LINK_ORIGIN` (or `SITE_ORIGIN`) are set on the deployment; readiness shows the
   destination as Needs setup otherwise.
2. Confirm the active rate card publishes `prospector_*` prices (today it doesn't: search authorization refuses).
3. Confirm a provider is approved (`HUNTER_PLATFORM_USE=approved` or Data Axle); readiness shows Waiting on
   Selestial otherwise.
4. On a non-production backend with `TEST_RECIPIENTS`, run one campaign end to end to a test mailbox.
5. Watch `prospector.request_needs_attention` events and the routing cron for the first week.

## 6. Owner steps

1. Approve rate card `2026-12p` (or the card that prices Prospector's steps).
2. Obtain Hunter approval for in-product use.
3. Complete Google verification of `gmail.send`.
4. Set walkthrough hours, or accept the request-only fallback.
5. Launch the first campaign with "Review every email" until the first replies look right.

## 7. Go-live matrix

See `04-launch.md`, "Campaigns go-live matrix".
