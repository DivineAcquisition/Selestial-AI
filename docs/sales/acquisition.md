# Selestial's user acquisition: calendars → pipeline → billing → onboarding

Built December 2, 2026. This is Selestial's **own** acquisition of cleaning-company owners. It is kept apart from
every tenant: no prospect is written into a customer's workspace, and a prospect carries a company id only after a
verified association with the Selestial account they bought.

## What lives where

| System | Owns |
| --- | --- |
| Selestial / Convex | Prospect records (`prospects`), appointments (`prospectAppointments`), activity, notes, tasks, qualification and score, attribution, consent, provider ids, sync and automation state, the call brief, account association, onboarding intake. |
| Cal.com | Every new call, on the access host's `/ai-team` and www `/book-a-call`, since December 9, 2026: booking, confirmation and reminders. Its signed webhook is the only source of a booking. |
| iClosed | Calls booked before that. Still read, never migrated. |
| GoHighLevel | The acquisition pipeline and sales follow-up; calls booked on its calendar before December 2026 (`HKdn400WQeg3Kxa7oSfW`), still accepted. |
| Autumn / Stripe | Subscription and payment status. The only source of "Customer — Paid". |

Code: `convex/lib/prospects/*` (rules), `convex/prospects.ts` (ingestion, sweeps, billing hook),
`convex/iclosedSync.ts`, `convex/prospectSync.ts` (GHL outbox), `convex/acquisitionWorkspace.ts` (staff),
`convex/prospectBrief.ts`, `convex/acquisitionIntake.ts`, `src/components/staff/acquisition/*`,
`src/components/app/intake/review.tsx`. The public pages, the iClosed webhook, the fit scoring and the pre-call page are
main's /ai-team campaign (`docs/marketing/ai-team-campaign.md`); this pipeline plugs into them. Who sends each message:
`docs/sales/message-ownership.md`.

## Pages and calendars (main's design)

- The landing page is main's `/ai-team` (access.selestial.io), with its own VSL slot; the main site has www
  `/book-a-call`. Both show the Cal.com calendar. Every booking lands on the one pre-call page, www `/demo/confirmed`.
- Every calendar, past or present, feeds the same prospect records and the same GHL pipeline.

## Cal.com

`/webhooks/cal` checks the signature with `CAL_WEBHOOK_SECRET`, records the booking (`demoBookings`) and, in the same
transaction, files it (`convex/lib/prospects/cal.ts`):

- **One person.** The prospect the booking's run already belongs to, else the one with the attendee's email, else a new
  one. A merged record leads to the one that survived.
- **One opportunity.** A reschedule is a new Cal.com id: the old appointment closes and the new one opens in one step, so
  the stage goes to Call Rescheduled and never through Call Cancelled. Repeats, late and out-of-order deliveries end in
  the same place. A paying customer never moves back.
- **Waits for a person**, in Settings › Bookings: a booking with no email, or a moved one that names someone else (it stays
  with the first person). A booking the host hasn't approved isn't a booked call yet.
- **Not every event is a sale.** With `DEMO_CAL_EVENT_TYPE_IDS` and `DEMO_CAL_ORGANIZERS` set, other event types and hosts
  are recorded and never filed. With neither set, every booking counts, so a lead is never dropped for a missing setting.
- **Attribution.** The embed passes the campaign as `metadata[utm_…]`, the only form Cal.com's webhook returns, so it is
  kept when the visitor closes the tab early. The confirmation page's own visits add to it; the earliest is the first touch.
- **Attendance** is said once, by the host, in Setup or in Growth, and both show it. A host's own absence is never the
  prospect's no-show, and the clock decides nothing.

Until December 23, 2026 the webhook recorded the booking and stopped there: Cal.com calls had no prospect, no appointment
in Growth and no GoHighLevel opportunity. `convex/calProspects.test.ts` is the regression test.

## Reconciliation

Settings › Bookings compares one window across the calendars, the Setup funnel, the pipeline, GoHighLevel and Meta, and
gives every difference its reason (`convex/growthReconcile.ts`). Reading changes nothing. An admin may then tick
bookings to file: at most 25 at a time, quietly (no journey starts, nothing goes to GoHighLevel).

## Ad spend

One reading of both spend tables (`convex/lib/growth/spend.ts`): the Growth ledger, and the older one-figure-a-month from
Setup only for a month the ledger has no Meta entry for. A disagreement, overlapping entries, or hand-entered beside
Meta's own is flagged, never averaged. Days are UTC; currencies are never added together; missing is "not entered", never
zero. CAC is ad spend over new paying customers, not a fully loaded cost. Nothing reads spend from Meta yet: every entry
is typed in.

## iClosed (verified against developer.iclosed.io on December 2, 2026)

- API: `https://public.api.iclosed.io/v1/...`, `Authorization: Bearer iclosed_<key>`. Used: `GET /v1/eventCalls`
  (by `inviteeEmails`, or newest-first by `updatedAt` for reconciliation), `GET /v1/contacts`.
- **Webhooks are not signed** ("HMAC-SHA256 signature verification is on the roadmap (not yet implemented)"). So:
  1. The webhook is main's `/webhooks/iclosed?key=<ICLOSED_WEBHOOK_SECRET>` (constant-time compare), which also
     updates the pre-call page's booking (`demoBookings`).
  2. For the pipeline the delivery is only a hint (the invitee's email). The person's calls are **read back from the
     API** with the server-side key, and only that answer changes a prospect.
  3. Duplicate deliveries are recognised (`acquisitionInbox`); older API reads never overwrite newer ones
     (`providerUpdatedAt`); a cancelled appointment stays cancelled without a newer provider time.
- Rate limits (20 / 100 per 10 s per endpoint): a 429 waits iClosed's `retryAfter`; a hint is retried up to 5 times.
- Reconciliation every 15 minutes: newest-updated calls until the saved cursor minus 15 minutes, plus recently updated
  POTENTIAL/QUALIFIED contacts (New Inquiry). The cursor only moves after a successful read.
- A no-show is iClosed's host-entered outcome `NO_SALE` + `NO_SHOW`, or a Selestial host's record. Never the clock.
- Not verified against a live account (no key available here): exact JSON types of `id`/`dateTimeUTC`, whether a
  reschedule keeps the call id (both are handled), the `statuses` list format, and the plan's API/webhook access
  (iClosed's help centre says webhooks are beta and need enabling by support).

## Qualification and scoring

One table: main's `convex/lib/demo/fit.ts` (version `ai-team-fit.v1`; question ids `time_drain`, `team_size`,
`current_system`; every iClosed question weight 100). `convex/lib/prospects/scoring.ts` only adapts it to the prospect
record: raw answer, normalized id, score, tier (strong / potential / focused), version and time are stored; any missing
or unrecognised answer → `incomplete`, no score. Flags: hiring-focused (Q1 = recruiting) and 31+ cleaners
(`implementation_review`). Answers come from iClosed's API read and from the GHL calendar webhook's `fit`. Internal only.
## Pipeline — create this in GHL

Pipeline name (exact): **Selestial — User Acquisition**. Stage names (exact, in order):

1. New Inquiry · 2. Booking Incomplete · 3. Call Booked · 4. Call Rescheduled · 5. Call Cancelled · 6. No-Show — Rebook ·
7. Call Completed — Decision Pending · 8. Follow-Up Scheduled · 9. Checkout Sent · 10. Customer — Paid ·
11. Nurture — Later · 12. Closed Lost

Each stage name is prefixed with its number exactly as above (e.g. `3. Call Booked`). Opportunity status: Open for all
active stages, **Won** = Customer — Paid, **Lost** = Closed Lost. Rules (`convex/lib/prospects/pipeline.ts`):

- One opportunity per prospect: searched on the contact, created once, then updated in place.
- Scheduling events move only call stages, only for the current appointment. Late events for an older appointment,
  and anything except billing for a paid customer, change nothing (logged as "protected").
- Booking Incomplete: New Inquiry with no appointment after `ACQUISITION_BOOKING_GRACE_MINUTES` (default 60).
- Customer — Paid only from Stripe's verified first plan payment (`convex/acquisition.ts recordPaid`).
- Lost reasons: not a fit, chose another product, declined, unreachable after the defined sequence, duplicate, other.
- An opt-out is applied at once regardless of stage (planned messages cancelled; GHL contact `dnd: true` on sync).
- Anonymous visitors never become prospects: a record needs an email, phone or provider contact id.

## GHL field mapping

Standard contact fields: name (first/last), email, phone, `companyName`, `website`, `timezone`, `source` = "Selestial
acquisition", tags `selestial-acquisition` (+ `selestial-customer` when paid), `dnd` on opt-out.

Custom contact fields (TEXT). Existing fields are reused when their fieldKey is `contact.selestial_<key>` **or** their
name matches; Settings › "Create missing GHL fields" creates only those still missing. Empty values are never sent.

| Key | Field name | Source |
| --- | --- | --- |
| operational_constraint | Selestial: Operational constraint | Q1 answer |
| cleaner_count | Selestial: Cleaner count | Q2 answer |
| current_platform | Selestial: Current platform | Q3 answer |
| qualification_status / _score / _category | Selestial: Qualification status / score / category | scoring |
| scoring_version | Selestial: Scoring version | scoring |
| hiring_focused / large_team | Selestial: Hiring focused / 31+ cleaners | flags |
| recommended_agents | Selestial: Recommended initial agents | from answers |
| scheduling_provider, provider_contact_id | Selestial: Scheduling provider / provider contact ID | appointment |
| appointment_id / _time / _status / _host, booked_at | Selestial: Appointment … / Booking timestamp | appointment |
| first_touch, last_touch, landing_page | Selestial: First-touch / Last-touch attribution / Landing page | attribution |
| utm_campaign, utm_adset, utm_ad | Selestial: Campaign / Ad set / Ad | utm_campaign, utm_term, utm_content |
| call_outcome, objections, next_action, next_action_owner, next_action_due | Selestial: … | staff record |
| checkout_reference, subscription_status, selestial_account | Selestial: Checkout reference / Subscription status / Account | staff + billing |
| last_sync | Selestial: Last synchronized | sync time |

## Follow-up — one sender per message type

| Message | Sender | Notes |
| --- | --- | --- |
| Booking completion reminder | GHL workflow on stage 2 | stop on booking / opt-out / close |
| Appointment confirmation | The calendar that took the booking | never GHL or Selestial too |
| Pre-call preparation | GHL workflow on stages 3–4 | links to `/demo/confirmed` |
| Appointment reminders | The calendar that took the booking | the calendar replaces its own reminders on reschedule/cancel |
| Cancellation recovery | GHL on stage 5 | |
| No-show recovery | GHL on stage 6 (host-confirmed only) | |
| Post-call follow-up | GHL on stages 7–8 | |
| Checkout follow-up | GHL on stage 9 | stops on Won |
| Paid-customer onboarding | Selestial (Resend) | |

All start **inactive** (Staff › Acquisition › Settings); each needs sender, content and permissions verified before it can
be switched on, and any edit resets those. Selestial-sent messages check consent, opt-out, stage, the appointment still
being the same one at the same time, and quiet hours (21:00–08:00 in the prospect's zone) at send time, and are settled as
**dry runs** unless `ACQUISITION_MESSAGES_LIVE=1`. Even then, no Selestial sender is connected for prospects yet: a due
message is marked failed with that reason, never sent silently. Before enabling GHL workflows, check what iClosed and the
GHL calendar already send and switch off duplicates there.

## Pre-call page (`/demo/confirmed`)

Main's page: iClosed's call-details widget with the invitee's personal details stripped from the address, the Wistia
pre-call video (`liyugmddy3`), and a once-per-booking Pixel "Schedule" for a webhook-confirmed booking. This pipeline
sends no separate Schedule event, so a booking is counted once.
## Tracking

| Milestone | Event | Source |
| --- | --- | --- |
| Landing visit | PageView (Pixel), page view (GA4/Vercel) | consented browser tools |
| VSL engagement | `acquisition_vsl_started` / `_completed` | player (once a VSL exists) |
| Booking interaction | `acquisition_cta_clicked`, `acquisition_calendar_shown` | interactions only, never conversions |
| Confirmed appointment | Meta **Schedule** | main's pre-call page, once per webhook-confirmed booking |
| Completed call | prospect stage 7 | host / provider outcome (internal) |
| Checkout started | InitiateCheckout | existing |
| Paid | Purchase | existing, Stripe-verified only |

iClosed has no booking event for the host page and its "Qualified" status is not a booking; neither a widget load nor a
click is ever counted as one. Reports (Staff › Acquisition › Performance): booked calls by source, booking completion
(only where a contact was captured before booking), show rate (host-recorded only, unrecorded shown), call-to-paid,
median booking → purchase, subscription revenue vs. billed messaging usage. **No acquisition cost** is shown: no
verified ad spend is connected.

## Purchase → onboarding

On Stripe's verified first plan payment: the associated prospect (or the one whose email equals the Owner's sign-in
email and who had a calendar-confirmed appointment) is marked Won, sequences stop, a `companyIntakes` row is prefilled,
and the Owner sees "Review what you told us" on the app home. Weaker matches become a suggestion for an admin to
confirm. Nothing is activated from calendar answers; agent permissions stay in each agent's setup. Prices are not
restated: checkout uses the billing configuration as it is.

## Environment variables

| Name | Where | Purpose |
| --- | --- | --- |
| `ICLOSED_API_KEY` | Convex | `iclosed_…` key (Settings → Developer → API Keys). Server-side only. |
| `ICLOSED_WEBHOOK_SECRET` | Convex | Main's webhook key (`/webhooks/iclosed?key=`). Shared with the pre-call page's booking record. |
| `GHL_PRIVATE_INTEGRATION_TOKEN` | Convex | Private Integration token for Selestial's sub-account. |
| `GHL_LOCATION_ID` | Convex | That sub-account's location id. |
| `ACQUISITION_BOOKING_GRACE_MINUTES` | Convex | Optional, default 60. |
| `ACQUISITION_MESSAGES_LIVE` | Convex | Leave unset until a sender is connected and tested. |
| `ANTHROPIC_API_KEY` | Convex | Already used; the call brief's inferences. Without it the brief shows facts only. |
| `PUBLIC_FORM_SECRET` | Vercel + Convex | Already used: the pre-call page's server action. |

None is `NEXT_PUBLIC_*`; no credential reaches a browser, a URL we generate, or a log.

## External setup still required

1. **iClosed:** create the API key (`ICLOSED_API_KEY`); the webhook and questions are set up as in
   `docs/marketing/ai-team-campaign.md`; book one test call and check Staff › Acquisition.
2. **GoHighLevel:** create the pipeline and 12 stages exactly as named; create a Private Integration token with the
   scopes in `convex/lib/prospects/ghl.ts`; Settings › "Check GHL pipeline and fields", then "Create missing GHL fields"
   if wanted; build the GHL workflows listed above on stage changes, inactive until reviewed; keep the existing GHL
   calendar webhook (Staff › Setup funnel) — it now also files bookings into the pipeline.
3. **Production:** supply the sales VSL (main's `/ai-team` VSL slot).
4. **Meta:** add `Schedule` as a conversion if wanted; Purchase stays billing-only.
