# Growth: Selestial's own acquisition and growth workspace

> On December 24, 2026 these screens moved from the admin console to HQ, https://hq.selestial.io, where the section is
> called **Sales** ([HQ](../hq/00-architecture.md)). The records, functions and the `growth` role kept their names.

Built December 2026. HQ › Sales (`/sales`) is where Selestial works its **own** prospects and customers:
from the first touch (Meta ad, Loom, Facebook group, referral, direct outreach) through the booked call, the
subscription, setup and migration, activation, retention and expansion. It is a staff workspace, not a company
workspace: no prospect lives in a tenant, nothing here reads or writes a company's customers or messages, and no
Selestial acquisition activity is charged to a company's messaging balance.

Philosophy: acquire around operational problems, convert through demonstrated value, retain through execution,
expand through interconnected agents. Triage recommends where to start; Selestial sells the full platform and never
diverts a prospect to a Recruiter-only offer.

Code: `convex/growth*.ts`, `convex/lib/growth/*`, `src/components/hq/sales/*`,
`src/app/(product)/sales/*`. Tests: `convex/growth.test.ts`. GoHighLevel retirement:
[02-ghl-cutover.md](02-ghl-cutover.md). The founder's walkthrough: [01-founder-walkthrough.md](01-founder-walkthrough.md).

## Routes

| Route | What it is |
| --- | --- |
| `/sales` | Overview: the attention queue (replies, calls, follow-ups, checkout, setup and value, automation, no next step), each item opening its record, and a compact summary that labels what is incomplete. |
| `/sales/contacts` | Saved views (open, triage, no next step, needs reply, mine, customers, paused, all), search, source filter, CSV export, new contact. |
| `/sales/contacts/import` | Reviewed CSV import: upload, map, check, preview, commit. |
| `/sales/contacts/[id]` | The contact workspace: context, conversation and activity, actions (next action, AI recommendation, log a call, next step, booking link, call brief, checkout, stage), setup plan, automation. |
| `/sales/contacts/[id]/scope` | The Setup & Migration Plan, versioned and reviewed. |
| `/sales/pipeline` | Sales and Implementation boards (`?view=`). |
| `/sales/inbox` | Two-way SMS and email threads (`?thread=`, `?filter=`). |
| `/sales/journeys`, `/sales/journeys/[id]` | Journeys: the 10 templates, the visual step editor, versions, dry runs, enrollments and failures. |
| `/sales/campaigns` | Campaigns and the funnel by source; honest connection status. |
| `/sales/revenue` | Revenue from billing records (needs `growth.finance`). |
| `/sales/settings` | Automation mode, acquisition sender status, bookings and GoHighLevel, sending rules and AI authority, approved knowledge, audit log. |
| `/sales/settings/booking` | Booking health: iClosed connection, sync problems, unverified webhooks, account matches. |
| `/sales/demos` | Booked calls: whether Cal.com's bookings are getting in, who booked, who came, and the emails and texts around each call ([demo-follow-up](../sales/demo-follow-up.md)). |
| `/sales/tracking` | Ad tracking, for admins ([meta-conversions](../marketing/meta-conversions.md)). |
| `/sales/data-rights` | Data rights: find one person by email or phone, download their Growth and Partner data as JSON, or erase it ([Data rights](#data-rights)). |

Old links redirect here (`next.config.ts`): `/staff/growth/…` → `/sales/…`, `/staff/acquisition` → `/sales`,
`/staff/acquisition/settings` → `/sales/settings/booking`, `/staff/tracking` → `/sales/tracking`.

## Audit: reuse, extend, replace, missing

| Area | Before | Now |
| --- | --- | --- |
| Prospect record (`prospects`, activities, notes, tasks, appointments) | Built for iClosed/GHL bookings | **Extended**: first and last source, owner, tags, profile, triage, consent per channel, implementation state, merge pointer. History and GHL/iClosed ids kept. |
| Pipeline stages (`lib/prospects/pipeline.ts`) | Commercial stages | **Reused**. Appointment, consent and implementation stay separate fields. `customer_paid` is set only by verified billing (`markPaid`). |
| iClosed sync and webhooks | Working | **Reused** as the booking source of truth. iClosed sends confirmations and reminders. |
| GoHighLevel internal booking and sync | Booking embed and opportunity sync | **Replaced**: iClosed scheduler on `/book-a-call`; sync retirable from Settings ([02-ghl-cutover.md](02-ghl-cutover.md)). Customers' own HighLevel integrations untouched. |
| Old acquisition workspace (`/staff/acquisition`) | Board and prospect pages | **Replaced** by Growth; booking health moved to Settings › Bookings. |
| Legacy prospect messages (`prospectMessages`) | GHL-driven sequences | **Retired** with GHL: scheduled ones are settled as skipped, none re-sent. |
| Staff roles and capabilities | admin, support, reviewer | **Extended**: `growth` role and seven `growth.*` capabilities. |
| Telnyx and Resend providers, idempotency, receipts | Company messaging | **Reused** with Growth's own sender identity and Selestial's own cost; never the company balance path. |
| Billing (`billingAccounts`, `revenueEvents`, economics) | Billing truth | **Reused** read-only for revenue; a new MRR change ledger (`growthMrrChanges`). |
| Meta CAPI (`lib/meta`) | Purchase and Schedule events | **Reused** unchanged; Growth sends no duplicate events. |
| Onboarding, migration and activation | Customer-side records | **Reused**: lifecycle events point at them; the agreed scope is attached to the customer's intake. |
| Two-way Growth inbox, journeys engine, AI follow-up, imports, campaigns, spend, revenue report | Missing | **New**, in Convex. No new database, CRM, workflow service or deployment. |

## Access

Every Growth function checks a capability on the server (`convex/lib/support/catalog.ts`); the UI only hides what
the server already refuses.

| Capability | Lets you | Admin | Growth role |
| --- | --- | --- | --- |
| `growth.read` | Open Growth: contacts, pipeline, inbox, journeys, campaigns, settings (read) | yes | yes |
| `growth.edit` | Create, import, update; triage, tasks, scope drafts, campaigns; pause a contact; dry runs; emergency stop | yes | yes |
| `growth.send` | Send SMS and email by hand, booking links, checkout links; take over a conversation | yes | yes |
| `growth.publish` | Publish journeys, set journey and Growth mode (live needs typing SEND), agree a scope, approve knowledge, lift the emergency stop, save rules | yes | grant |
| `growth.export` | Export CSV, merge duplicates, associate a prospect with a Selestial account | yes | grant |
| `growth.senders` | Change the sender, retire or restore GoHighLevel | yes | grant |
| `growth.finance` | See revenue, MRR, cash, costs; record spend | yes | grant |
| `growth.export` + `records.destroy` | Erase one person's Growth and Partner data ([Data rights](#data-rights)). `records.destroy` is granted per person and never to the `growth` role | grant | never |

Growth personnel are **confined**: `convex/lib/builders.ts` refuses a `growth` role any staff function whose
capability isn't `growth.*` (so no company workspace, requests queue, economics or console). They work in HQ, whose
sidebar shows only what they can open; the admin console sends them there. Sensitive capabilities need a second factor confirmed in the last 10 minutes, like every
other sensitive staff power. A company's members get "Not found".

**Audited** (`growthAudit`, shown in Settings › Audit log): merges, exports, sender and rule changes, journey
publication and mode changes, automation mode, emergency stop and resume, stage overrides, account association,
scope agreement, takeover and release, unconfirmed-send decisions, knowledge approval, GHL retire and restore,
consent recorded by staff, imports committed, data exports and erasures (`data_export`, `data_erasure_started`,
`data_erasure_resumed`, `data_erasure_completed`, with the address masked).

## Contacts

Manual creation needs an email or phone and a name or company. **Duplicates** are matched on an exact email or an
exact normalized phone only (`lib/growth/identity.ts`), across prospects and stakeholders; never on a company name,
a domain, or a shared household or office phone with a different email. Capturing the same person again updates the
last touch and keeps the first.

**Source attribution**: `firstSource` and `lastSource` (channel, detail, campaign, referrer), separate from the
website's own first/last touch. **Stakeholders** (`growthContacts`) carry their own consent. **Account
association** to a Selestial company is explicit, audited, and needs `growth.export`.

**Consent and suppression**: per channel, `unknown | granted | revoked`, every change a `growthConsentEvents` row
with its source and evidence. Granting needs a stated source and evidence. A revocation suppresses the address
(`growthSuppressions`) and cancels what was queued on that channel.

**Merges** (`growth.merge`): the survivor gets the history (appointments, activities, notes, tasks, contacts,
consent events, messages, scopes, events, conversation), empty fields filled, tags joined, and the **most
restrictive** consent; a different email on the merged row becomes a stakeholder. The merged row is kept with
`mergedInto` and is never messaged. Two different Selestial accounts can't be merged; a paying record is always the
survivor.

## Imports

Upload (≤1.5 MB, ≤2,000 rows) → map columns (suggested from headers) → check every row (invalid, duplicate in the
file, duplicate of an existing contact) → preview → commit in chunks. Duplicates are skipped or fill empty fields
only. **An import never opts anyone in**: a consent column is recorded as an `import_claim` event and consent stays
`unknown` until a person records evidence. **An import never starts a journey.**

## Triage

Fit, need, complexity and readiness (`lib/growth/triage.ts`), each `low | medium | high | unknown`, with the
reasons and the profile version they were read from. Unknown stays unknown; nothing is guessed. Triage recommends a
focus (where the first value is likeliest); the pitch is always the full platform.

## Recommendations

The workspace's next action (`lib/growth/recommend.ts`) comes from the record's own facts (a reply waiting, a call
coming, checkout sent, setup blocked) with its basis and links to the records it read.

## Inbox and delivery

Every SMS and email, by a person, a journey or the AI, is a `growthMessages` row queued by `lib/growth/outbound.ts`
and sent by `growthInbox.deliver`, which checks the policy **again at the moment of sending**
(`lib/growth/policy.ts`): emergency stop, merged record, address, suppression, consent, automation mode, channel
switches, email basis, per-contact pause, takeover, stage, "replied after this was planned", per-contact attempt
limit, daily cap, spacing, sending window in the contact's time zone. Every check is stored on the message.

Delivery: one idempotency key per message (`growth-<id>`) reused by every try; up to 3 tries with backoff; a send
the provider may have taken but didn't confirm is **unconfirmed** and is never re-sent by itself (a person chooses
"it went", "send again" or "leave"). Receipts update the message (delivered, failed, bounced, complaint). Threads
show unread state, needs-reply, notes, search and filters, scheduled follow-ups (with cancel), and attachments
received by email (refused by text; outbound attachments are not supported yet).

Costs are Selestial's own: `providerCost` on the message and `costMicros` on AI runs (both in units of $0.0001).
Nothing on this path reads or charges `messagingCharges` or a company's balance.

## Sender identity

Explicit and separate from every other sender (`lib/growth/senders.ts`). Server-side environment only; values are
never returned to a client (Settings shows "ready" or the reason, and the variable names):

| Variable | Where | What |
| --- | --- | --- |
| `GROWTH_EMAIL_FROM` | Convex | The Growth sending address, on a domain verified with Resend (e.g. `malik@grow.selestial.io`). |
| `GROWTH_REPLY_DOMAIN` | Convex | Inbound domain for replies: `g-<thread key>@` this domain reaches the Growth inbox (Resend inbound on that domain). |
| `GROWTH_SMS_FROM` | Convex | A Telnyx number in +E.164, **not** one of the no-reply platform numbers. |
| `GROWTH_SMS_PROFILE_ID` | Convex | That number's own Telnyx messaging profile (A2P 10DLC or toll-free verified for Selestial). |

Until a sender is set, messages wait with that reason. They never go from another identity.

### Email footer and opt-out (`lib/growth/unsubscribe.ts`, `convex/growthUnsubscribe.ts`)

Every Growth email, automated or written by a person, ends with who sent it, Selestial's postal address (the
public business address on its Stripe account: 7404 Executive Place, Suite 400 #1014, Lanham, MD 20706) and how to
stop: reply "unsubscribe", or the signed link to `/g/unsubscribe#<token>`. It also carries `List-Unsubscribe` and
`List-Unsubscribe-Post` (RFC 8058), so a mail program's own Unsubscribe button works (`POST /growth/unsubscribe`).
The link page changes nothing until the person presses the button, and shows nothing about them. Either way the
address is suppressed, email consent is revoked (`unsubscribe_link`), queued Growth email to them is cancelled, and
no Growth email reaches the address again. The footer is added at sending; the conversation keeps only what was
written. The footer also gives a reason taken from the recorded source, the support address and the policies. The token
is signed with `ACTION_LINK_SECRET` for this purpose alone; without it, Growth email isn't sent. The rule for new live
journeys, and the rest of the footer rules, are in `docs/email/07-footers.md`.

## Inbound routing

- **SMS**: a text to `GROWTH_SMS_FROM` is checked in `convex/inbound.ts` before the platform numbers and before any
  company number, only when no trusted connection named a company. It is never a company's and never charged.
- **Email**: a reply to `g-<key>@GROWTH_REPLY_DOMAIN` is checked in `convex/salesInbound.ts` after Help & Support's
  addresses and before companies' Sales reply addresses.
- Received content is **data**. A reply cancels queued automated messages, pauses the contact's journeys, records a
  `reply_received` event and (unless off, stopped, taken over or paused) asks the AI to reassess. STOP and other
  opt-outs revoke consent and suppress at once; START lifts the opt-out but doesn't grant consent. HELP/STOP replies
  come from the Telnyx messaging profile.

## AI authority

The AI (`convex/growthAi.ts`) may send a personalized follow-up **without per-message approval** only within the
rules in Settings: Growth automation live, AI replies on, within the sending policy above, within the daily AI
budget, using only approved knowledge (offers, facts, answers, links) and the booking link. It escalates to a person,
never answers, on pricing beyond approved wording, contracts, unsupported features, migration commitments, dates,
complaints, opt-out language or anything sensitive (each switchable except opt-out and sensitive). Its output is
checked again (`lib/growth/aiGuard.ts`), on what came in and on what the model wrote: no custom pricing or discount, contractual or migration commitment, promised date or unapproved capability, and no link that isn't approved.

Stored for each run: the trigger, the message it answered, the decision, the reply or escalation, the rules and
their outcomes, the knowledge it used, the model, tokens and cost, and the message it produced with its delivery.
**Never chain-of-thought.** Inbound content is untrusted and can't change a permission, an offer or a rule.

## Journeys

Ten templates (Settings can seed them): Inquiry to booked call (`captured`), Booked call preparation (`booked`),
Cancellation recovery, No-show recovery, Post-call decision follow-up, Checkout follow-up, Paid customer setup,
Stalled activation recovery, Customer retention, Relevant expansion. Steps: message (SMS/email, merge fields,
optional AI compose), task, wait, end; each with a delay, the stages it is for and conditions.

- **Versioned**: the draft is edited; publishing makes an immutable version; people in flight finish on their
  version, move to the new one at the same step, or exit (the journey's choice).
- **Durable**: `growthEnrollments` (one per journey, contact, mode and occurrence) and `growthStepRuns` (one per
  enrollment and step, by key) with leases, so a step never runs twice; message steps go through the same queue and
  policy as everything else; failures are visible on the journey with recovery (resume, exit).
- **Modes**: off, dry run, live, per journey **and** globally (Settings). Live needs both, and turning Growth live is
  an explicit admin action (type SEND). A dry run records the message and its checks with status `dry_run` and is
  never sent; dry-run enrollments are separate rows and never block a live one.
- **Pauses**: a reply, a takeover or a per-contact pause pauses enrollments; the emergency stop holds every send.
  A live message step that comes due under the stop is never skipped: it waits on its step, is checked again every
  15 minutes, and sends once the stop is lifted (a dry run still records "would not send").
  Booking, payment and closing end the sequences they make out of date.

## iClosed and calls

iClosed owns booking, confirmations and reminders. Selestial owns nurture, call prep, recovery and post-call.
`/book-a-call` shows the iClosed scheduler; bookings arrive by the existing iClosed sync and webhook. A no-show is
recorded only by the host (or iClosed's outcome), only after the call's start; never inferred from the clock.

## Setup & Migration Plan

`growthScopes`, versioned: draft → in review → **agreed** (needs `growth.publish`, audited) → superseded by a new
version. Sections: current platform, records to migrate, workflows, exports needed, access, priority agents, configuration, exclusions (what is out), owner responsibilities, milestones and completion criteria. Only an
agreed plan is presented as committed; checkout from the workspace requires the agreed plan when one exists. No
separate implementation fee by default. After purchase, the agreed plan is attached to the customer's own intake
(`createIntake`) as context; their onboarding and migration records do the work and the Owner still approves.

## Lifecycle

`growthEvents` are durable, idempotent by key, and point at the record they came from (`ref`): captured, call booked,
attended, missed, checkout, payment verified, activation started, migration started and released, first useful
output (a real activation record), activation stalled, subscription ended, reply received. `growthLifecycle.sweep`
(hourly) reads each paid account's onboarding, migration and activation records and never changes them.
`expansion_signal` is manual for now.

## Campaigns and attribution

A campaign records the effort (channel, offer, destination, audience, creative, utm values, Meta ids, referral code).
Contacts attach by those identifiers or by staff choosing it. The funnel by source counts captured, booked, attended,
paid and activated, and says when a count is capped.

**Not connected, and the screen says so**: Meta lead forms, Meta spend. Spend is entered by hand in Revenue. Meta's
Purchase and Schedule events stay in `lib/meta` and are not sent again from Growth. **No Facebook-group scraping or
posting** is automated; Facebook-group contacts are captured by hand or imported.

## Revenue

From billing records only (`growthRevenue.summary`, `growth.finance`), per environment (production and sandbox are
never mixed):

- **MRR now**: the recurring plan price of each active subscription on `billingAccounts` (Operate $299, early
  Operate $249 ($199 if bought before December 30, 2026), Expand $499, Recruiter $39; the $29 intro month counts at $39), by plan, with past-due and ending
  counts. Coupons aren't on the billing record, so MRR is at plan price and says so.
- **Movements**: new, expansion, contraction, churn, reactivation from the `growthMrrChanges` ledger (daily sweep).
  The first observation of an already-paying account is a **baseline**, never "new". The report says from when the
  ledger exists.
- **Cash** from `revenueEvents`, per currency, never converted: subscription payments, variable (credits, messaging)
  and one-time (none on sale), collected, and refunds on their own line. Cash is never relabelled as MRR.
- **Known costs and contribution**: serving costs from monthly economics plus Growth's own messaging and AI cost;
  contribution only when serving costs exist. Payment processing, hosting and people aren't included and the report
  says so.
- **CAC** only with recorded spend and at least one new customer in the same window.

Every list is read by index and bounded; when a bound is reached the report says the figure is short and never
presents it as complete. Freshness (computed at) is shown.

## Data rights

HQ › Sales › Data rights (`/sales/data-rights`, `convex/growthDataRights.ts`,
`convex/lib/growth/dataRights.ts`) answers one person's request to see or erase what Selestial holds about them in
Growth and Selestial Partners. The tenant data-rights tools (`lib/trust/*`) cover a company's own records; this
covers Selestial's own. Decided by the Owner: staff can erase or export a person's Growth and Partner data by email or
phone, and suppressions (opt-outs) are kept so they are never contacted again.

**Finding the person**, by index only, from one email address (lower case) or one phone number (+E.164, written
any way): prospects by `email` or `phoneKey`, and the records merged into them (found through the survivor's merge
entry); stakeholder contacts (`growthContacts`) by email or phone; partners by their sign-in email (`partners.by_email`).
Everything else is reached from those records through an index that starts with the record's id
(`by_prospect`, `by_partner`, `growthImportRows.by_prospect` and `by_match`), a page at a time.

**Export** (`growth.export`, a second factor in the last 10 minutes; a partner record also needs `growth.partners`):
`startExport` records the request (address hashed and masked, `growthAudit` `data_export`) and fixes which records it
covers; the page reads `exportPage` a table at a time, 100 rows a page, for an hour and only for the staff member who
started it, and downloads one JSON file. It holds the prospect and merged records, messages, consent events,
conversations, journey enrollments and steps, AI runs, scopes, lifecycle events, imports, notes, tasks, activity,
appointments, briefs, suppressions and, for a partner, the profile, links, clicks, referrals, commissions,
adjustments, payouts and partner log. As a stakeholder on someone else's record, only their own messages and consent
events, and the rows of that record that name them. A colleague's messages on their thread are the colleague's and are
left out. **Left out, and said so in the file** (`OMITTED`): the conversation's email reply key, message idempotency
and provider keys, attachment file ids (attachments are listed by name, type and size), the journey worker's lease,
step and event keys, the partner click token (the referral cookie), payout idempotency keys and adjustment source
keys.

**Erasure** (`records.destroy` and `growth.export`, a second factor in the last 10 minutes, `ERASE` typed and a
reason; a partner record also needs `growth.partners` and `growth.partnerReview`). In the first transaction:

- every address the person is known by goes on (or stays on) the suppression list (`growthSuppressions`), with the
  link to their record removed;
- queued messages are cancelled and journeys exited; consent is revoked on both channels, with evidence;
- their prospect records are blanked: name (shown as "Erased contact"), email, phone, company, website, time zone,
  iClosed and GoHighLevel ids, qualification answers, call outcome, objections, next action, lost and nurture notes,
  tags, profile, triage, click id, landing page and source detail; automation is paused;
- a stakeholder contact row is deleted (an activity line on that record says a contact was erased);
- a partner record is blanked (see [Partners launch](../partners/launch.md#data-rights)).

Then `step` works through their history in batches of 100 rows, one transaction each, chained through the scheduler
like a company deletion: message bodies, subjects, addresses, problems and attachments (the stored files are deleted);
consent-event notes; the conversation's preview and reply key; step previews; AI drafts, summaries and references;
scope review notes; import row values; staff log words on their record; activity words; task titles and details; call
reasons and outcomes. Notes and call briefs are deleted. Scheduled legacy messages and GoHighLevel sync jobs are
stopped. On someone else's record, their own messages are erased and their name, email and number are replaced with
"[erased]" in that record's activity, notes, tasks, AI drafts and staff log. The request keeps the person's words
only while it runs (`scrub`), and only a hash and a masked hint of the address after (`growthDataRights`).

**Kept, and why**:

- **Suppressions**: the normalized address and channel, and nothing else about the person. `isSuppressed` reads the
  address as it is, so it can't be hashed. A new capture of the same address or number later is still never
  messaged: by hand, by AI or by a journey (`convex/reviewGrowthPartnerDataRights.test.ts`). Texting START is still
  the person's own way back in.
- **The shape of each record**: stage, dates, scheduling, the opportunity's status, the link to a paying Selestial
  account (a company's own record, with its own data-rights tools), campaign and UTM source, lifecycle events and
  message delivery states, so reports and counts still add up. Nothing in them names the person.
- **Partner money**: commissions, adjustments, payouts and referrals are accounting records.

**Safe to run again.** A second erasure finds nothing (no record has the address any more) and changes nothing. One
that stopped part way ("Stopped" in the list) is resumed by running it again with the same address: it takes over
with a new batch chain, so the old one stops, and adds anything found since (a new text from the same number). Every
batch changes only what is still there to change.

**Not covered**: copies held by providers (iClosed, GoHighLevel, Stripe, the email and SMS providers: delete the
person there too, or a later sync brings them back), rows of an uncommitted import that matched no record, words about
the person on a record where they are neither the prospect nor a stakeholder, early-access requests, demo and setup
bookings (the messages, replies, research and text permission around a demo are deleted; the appointment stays), help
and privacy requests, a company workspace, and backups.

## Schema

New tables, all in `convex/lib/growth/schema.ts` and added to `convex/schema.ts`: `growthContacts`,
`growthConsentEvents`, `growthSuppressions`, `growthConversations`, `growthMessages`, `growthKnowledge`,
`growthSettings`, `growthJourneys`, `growthJourneyVersions`, `growthEnrollments`, `growthStepRuns`, `growthAiRuns`,
`growthImports`, `growthImportRows`, `growthScopes`, `growthCampaigns`, `growthSpend`, `growthEvents`,
`growthMrrChanges`, `growthAudit`, `growthDataRights` (one person's export or erasure request: hashed and masked
address, the records found, progress). `growthImportRows` gains `by_prospect` and `by_match` and `partners` gains
`by_email`, for data rights. `prospects` gains optional fields only; `staff.role` gains `growth`. Every
change is additive: existing rows stay valid and no backfill is required. `growthEvents` (by company) are deleted
with a company; `growthMrrChanges` are kept as accounting records (`lib/trust/companyDeletion.ts`); neither is in a
company's data export (they are Selestial's own records).

Crons: Growth delivery sweep and journey kick (5 minutes), lifecycle sweep (hourly), MRR ledger (daily).

## Emergency stops

- **Global**: Settings or the header's Stop button (`growth.edit`) holds every Growth send, a person's included,
  until someone with `growth.publish` lifts it. Queued messages are blocked at their send time. A journey step
  that comes due while it is on waits (checked again every 15 minutes) and runs after it is lifted.
- **Per contact**: pause automation (journeys and AI) or take over the conversation.
- **Per journey**: turn it off (active enrollments exit) or to dry run.
