# Selestial's user acquisition: landing page → iClosed / GHL → pipeline → billing → onboarding

Built December 2, 2026. This is Selestial's **own** acquisition of cleaning-company owners. It is kept apart from
every tenant: no prospect is written into a customer's workspace, and a prospect carries a company id only after a
verified association with the Selestial account they bought.

## What lives where

| System | Owns |
| --- | --- |
| Selestial / Convex | Prospect records (`prospects`), appointments (`prospectAppointments`), activity, notes, tasks, qualification and score, attribution, consent, provider ids, sync and automation state, the call brief, account association, onboarding intake. |
| iClosed | Scheduling and qualification during the launch window. Read with the server-side API key. |
| GoHighLevel | The acquisition pipeline and sales follow-up; the scheduling provider after the window (existing calendar `HKdn400WQeg3Kxa7oSfW`). |
| Autumn / Stripe | Subscription and payment status. The only source of "Customer — Paid". |

Code: `convex/lib/prospects/*` (rules), `convex/prospects.ts` (ingestion, sweeps, billing hook),
`convex/iclosedSync.ts`, `convex/prospectSync.ts` (GHL outbox), `convex/acquisitionWorkspace.ts` (staff),
`convex/acquisitionPublic.ts` (public calendar decision, pre-call visit), `convex/prospectBrief.ts`,
`convex/acquisitionIntake.ts`, `src/app/call`, `src/components/acquisition/*`, `src/components/demo/iclosed-details.tsx`,
`src/components/staff/acquisition/*`, `src/components/app/intake/review.tsx`.

## Landing page (`/call`)

- Hero, the sales video, the operational constraints, what the call is, and the calendar (`#book`). Every booking
  button is an anchor to `#book` on the same page. `/book-a-call` (and every "Book a call" / "Get early access" link
  on the site) now redirects to `/call#book`, keeping its query.
- **Sales video: not supplied.** `SALES_VSL` in `src/lib/acquisition/content.ts` is `{ kind: "none" }`, which shows a
  written overview (no fake player). Set `{ kind: "wistia", mediaId: "<id>", title }` once the VSL exists. The pre-call
  video `liyugmddy3` is deliberately not used here.
- iClosed: the official inline widget — `<div class="iclosed-widget" data-url="https://app.iclosed.io/e/divineacquisitionn/selestial-built-around-your-cleaning-busine">`
  and `https://app.iclosed.io/assets/widget.js`. One script tag per page; on a client-side return to the page the
  single tag is swapped (not duplicated) so the widget rescans. Loading, failure (15 s), retry, and as a last resort the
  booking link in a new tab.
- Copy is in `src/lib/acquisition/content.ts`. It positions the call as seeing Selestial applied to their business,
  not a generic demo, assessment or consulting, and makes no claim beyond what the four live agents do.

## Calendar transition

`decideCalendar` in `convex/lib/prospects/calendar.ts`:

| Time | New booking sessions |
| --- | --- |
| No `ACQUISITION_ICLOSED_LAUNCH_AT` set | iClosed. **The switch never happens** until a launch time is set; Settings says "not scheduled". |
| Before launch + 7 days | iClosed |
| From launch + 7 days | GoHighLevel (existing embed, `BOOK_CALL_GHL`) |
| Staff override (admins, reason required) | Whatever the override says |

- A browser tab's booking session is pinned for two hours (`sessionStorage`), so the calendar never changes mid-booking.
- iClosed appointments made before the switch keep iClosed's confirmations and manage links; iClosed webhooks and the
  15-minute reconciliation keep processing them after the switch.
- Staff › Acquisition › Settings shows the current provider, the launch time, the switch time and any override.

## iClosed (verified against developer.iclosed.io on December 2, 2026)

- API: `https://public.api.iclosed.io/v1/...`, `Authorization: Bearer iclosed_<key>`. Used: `GET /v1/eventCalls`
  (by `inviteeEmails`, or newest-first by `updatedAt` for reconciliation), `GET /v1/contacts`.
- **Webhooks are not signed** ("HMAC-SHA256 signature verification is on the roadmap (not yet implemented)"). So:
  1. The webhook address carries our own random token: `/webhooks/iclosed?token=<ICLOSED_WEBHOOK_TOKEN>` (constant-time compare).
  2. The body is only a hint (an email / contact id). The person's calls are **read back from the API** with the
     server-side key, and only that answer changes any record.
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

`convex/lib/prospects/scoring.ts`, version `2026-12-02.v1`. Answers are matched to options loosely (dashes,
apostrophes, case). Raw answer, normalized value, score, category, version and calculation time are stored. Any
missing or unrecognised answer → `incomplete`, no score, no category. Flags `hiringFocused` (Q1 = recruiting) and
`largeTeam` (Q2 = 31+) are independent of completeness. Scores are internal only.

**iClosed native scoring:** iClosed computes `Σ(points × weight) / Σ(maxPoints × weight) × 100` over answered
single-select questions. Set each answer's points as in the brief and **every question's weight to 100**; the question
maximums (30, 50, 20) then reproduce the 100-point total. iClosed excludes skipped questions from its denominator, so
its score for a partial form differs from ours (we report incomplete instead).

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

- iClosed event setting: **Confirmation page → Redirect to an external URL** = `https://www.selestial.io/demo/confirmed`
  (keep "forward booking details" on). When iClosed's parameters are present (`invitee_uuid` / `event_type_uuid`) the page
  keeps the query as iClosed wrote it and shows `<div class="call-details-widget" data-url="https://app.iclosed.io/embed">`
  at 340 px with `widget.js`, then the Wistia pre-call video (`liyugmddy3`, 16:9, `fast.wistia.com/player.js` +
  `embed/liyugmddy3.js`, existing player) and what the call covers. No parameters are invented.
- That query contains the invitee's name and email, so analytics never run there (`invitee_*`, `text_reminder_number`,
  `answer_N` added to the blocked parameters); the page stays `no-store`, `no-referrer`, `noindex`.
- GHL and Cal.com redirects keep the existing opaque-key flow (key in the fragment, never an email lookup).

## Tracking

| Milestone | Event | Source |
| --- | --- | --- |
| Landing visit | PageView (Pixel), page view (GA4/Vercel) | consented browser tools |
| VSL engagement | `acquisition_vsl_started` / `_completed` | player (once a VSL exists) |
| Booking interaction | `acquisition_cta_clicked`, `acquisition_calendar_shown` | interactions only, never conversions |
| Confirmed appointment | Meta **Schedule** (`schedule_<appointment id>`) | server, after the provider read; browser copy with the same id only when the pre-call page's visitor allowed advertising |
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
| `ICLOSED_WEBHOOK_TOKEN` | Convex | ≥24 random characters; appended to the webhook URL as `?token=`. |
| `ACQUISITION_ICLOSED_LAUNCH_AT` | Convex | **`2026-12-08T09:00:00-06:00`** (December 8, 2026, 9:00 AM Central, given by the owner). New sessions switch to GHL at **December 15, 2026, 9:00 AM Central** (15:00 UTC). Unset = no switch. |
| `GHL_PRIVATE_INTEGRATION_TOKEN` | Convex | Private Integration token for Selestial's sub-account. |
| `GHL_LOCATION_ID` | Convex | That sub-account's location id. |
| `ACQUISITION_BOOKING_GRACE_MINUTES` | Convex | Optional, default 60. |
| `ACQUISITION_MESSAGES_LIVE` | Convex | Leave unset until a sender is connected and tested. |
| `ANTHROPIC_API_KEY` | Convex | Already used; the call brief's inferences. Without it the brief shows facts only. |
| `PUBLIC_FORM_SECRET` | Vercel + Convex | Already used: the pre-call page's server action. |

None is `NEXT_PUBLIC_*`; no credential reaches a browser, a URL we generate, or a log.

## External setup still required

1. **iClosed:** create the API key; add a webhook (Settings → Developer; may need support to enable) for call booked,
   rescheduled, cancelled, outcome and contact events to `https://<convex-site>/webhooks/iclosed?token=<ICLOSED_WEBHOOK_TOKEN>`;
   set the event's three questions with the exact wording and points above and weights 100; set the confirmation
   redirect above; book one test call and check Staff › Acquisition.
2. **GoHighLevel:** create the pipeline and 12 stages exactly as named; create a Private Integration token with the
   scopes in `convex/lib/prospects/ghl.ts`; Settings › "Check GHL pipeline and fields", then "Create missing GHL fields"
   if wanted; build the GHL workflows listed above on stage changes, inactive until reviewed; keep the existing GHL
   calendar webhook (Staff › Setup funnel) — it now also files bookings into the pipeline after the switch.
3. **Production:** set `ACQUISITION_ICLOSED_LAUNCH_AT=2026-12-08T09:00:00-06:00` on the production Convex deployment
   (set on the dev deployment already); supply the sales VSL's Wistia id.
4. **Meta:** add `Schedule` as a conversion if wanted; Purchase stays billing-only.
