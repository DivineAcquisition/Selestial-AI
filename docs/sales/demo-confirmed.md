# After a demo is booked: /demo/confirmed and the $29 Recruiter month

Built November 28, 2026. Code: `convex/demoBookings.ts`, `convex/recruiterOffer.ts`, `convex/lib/demo/*`,
`src/app/demo/confirmed/*`, `src/components/demo/*`, `src/components/app/recruiter-start.tsx`,
`src/components/media/welcome-video.tsx`, `src/lib/demo/*`. Screenshots: `docs/screenshots/demo/`.

**December 2, 2026 (owner):** the $29 first month (then $39) is no longer tied to a booked call. It is offered on
the `/recruiter` landing page too, to any company new to Recruiter, once per company (`convex/lib/demo/intro.ts`).
The pre-call page copy is generic, its "Book a call" link is gone, and "What happens on the call" is three illustrated steps.

**December 6, 2026 (owner):** iClosed was the booking calendar. `/book-a-call` showed the iClosed scheduler.

**December 9, 2026:** Cal.com replaces iClosed as the booking calendar across the site. The changes:
- `/book-a-call` (www) and `/ai-team` booking section (access host) now use Cal.com's inline embed
  (`src/components/campaign/cal-widget.tsx`, `src/components/marketing/book-call-calendar.tsx`)
- UTM parameters from the page are passed to the Cal.com embed as metadata
- Cal.com redirects to `/demo/confirmed` with `uid` after booking; the existing Cal.com webhook (`/webhooks/cal`,
  `CAL_WEBHOOK_SECRET`) verifies and records the booking
- The iClosed call-details widget is removed from `/demo/confirmed`; booking details are shown in the
  Selestial-rendered Appointment card using data from the Cal.com webhook
- The iClosed webhook backend (`/webhooks/iclosed`) is kept but unused, since it may still receive retries
  from bookings made before the switch
- Cal.com's event redirect URL should be set to `https://www.selestial.io/demo/confirmed` with parameter forwarding
- Bookings made on the old GoHighLevel calendar keep working (`ghl_contact` links are still accepted)

## The flow

0. **Open page.** `/demo/confirmed` opens for anyone (decided December 1, 2026). With no booking, a link that
   no longer works, or a booking the calendar hasn't confirmed, it shows the general pre-call page: the welcome
   video and what the call covers. **No Recruiter offer**: the $29 first month is shown only once the calendar has
   confirmed the visitor's booking (owner's decision, December 1, 2026), together with the appointment card and
   the call-prep question. Booked visitors who arrive without their booking (another device, a lost link) get it
   back from the link in GHL's confirmation email and text.
1. **Booking.** The calendar sends the visitor here with the booking's id after booking:
   - **GoHighLevel** (the calendar going forward): its redirect URL is
     `https://www.selestial.io/demo/confirmed?ghl_contact={{contact.id}}`. The booking id is `ghl_<contact id>`.
   - **Cal.com** (the earlier calendar, no longer on `/book-a-call`): its redirect added `uid`. Still accepted, so
     links from bookings made before the switch keep working.
   The server (`confirmBooking`, holding `PUBLIC_FORM_SECRET`) turns the id into an opaque confirmation key and
   redirects to `/demo/confirmed#<key>`, dropping the rest of the address.
2. **Proof.** The id in the address proves nothing. Only the calendar's webhook confirms a booking:
   - **GoHighLevel:** a workflow's Custom Webhook action posts to `/webhooks/ghl` with the header
     `x-selestial-secret` carrying the secret made in HQ › Sales › Booked calls (setup below). One row per GHL contact: a new booking or
     a reschedule updates its time; cancelling an *older* appointment changes nothing; cancelling the current one
     cancels it; booking again brings it back.
   - **Cal.com:** its **signed webhook** (`/webhooks/cal`, `CAL_WEBHOOK_SECRET`).
   Until the webhook arrives the page says "Confirming your booking" over the open page; after 15 minutes
   without it, the plain open page.
3. **Privacy.** The key lives in the URL **fragment**, which no server, referrer or analytics tool receives. The
   page reads it once, keeps it for the tab (sessionStorage, so refresh works) and removes it from the address bar.
   Keys are stored as hashes, expire after 45 days, and the page sends `no-store`, `no-referrer` and `noindex`.
   The page never shows or sends the attendee's name or email.
4. **States.** Open, confirming, confirmed, requested (host must accept), rescheduled, cancelled (with "Book a new
   time"), past. GHL appointments show no Reschedule / Cancel buttons: GHL's confirmation email carries those.
5. **Recruiter.** "Start Recruiter for $29" makes a two-hour handoff key and sends the visitor to sign-up (or
   sign-in) with `next=/app/recruiter-start?handoff=…`. There the Owner's company is linked to the booking (the
   key is the proof; an email that happens to match is never used), the full-platform setup is skipped, and the
   existing purchase dialog shows Autumn's exact charge before payment.
6. **After purchase.** The offer card becomes "Your Recruiter is ready to set up" → Recruiter's hiring setup;
   "Continue setup" once a hiring need exists; "Open Recruiter" with a real next step (share the form / review N
   applications) once a need is open. The appointment card never changes because of a purchase.

## The billing offer

| | |
|---|---|
| Plans | `recruiter` ($39/month) and `recruiter_intro` ($29), same group `selestial`, same items: the Recruiter agent and `SELESTIAL_RECRUITER_CREDITS` monthly credits (`billing/autumn.config.ts`). |
| Why a plan, not a coupon | As with the early-user price: nothing else on the account can be discounted, nothing stacks, and the plan id on every invoice proves what was charged. |
| Eligibility (server) | Checkout switched on; company linked to a verified booking that is not cancelled; never had Recruiter (`recruiterIntros` claimed/ended, or a paid invoice for either plan); not on Operate/Expand ("included"); Owner only. |
| Reserve → claim | Reserved in the confirming mutation (two tabs can't both get it); **claimed only when Autumn's record shows `recruiter_intro` active**. A success URL grants nothing. |
| Failed / abandoned | Released at once on refusal, or when its 24 hours run out (`recruiterOffer.sweep`). Never consumed. |
| $39 from month two | In the first paid month the sweep asks Autumn once to attach `recruiter` with `plan_schedule: end_of_cycle` (`recruiter-switch:<id>:<attempt>`), confirmed from Autumn's record; the Owner can't undo it. |
| Recruiter-only access | Recruiter agent work and recruiting messages only. Company Chat, Creative Studio, research, other agents, booking pages and non-recruiting business messages need Operate. Since December 1, 2026 (the Owner's decision), clients, properties, jobs, schedule, invoices and payments, bookings, proposals, services and prices, migration and Google Ads are view and export only: adding or changing them needs Operate (server-side `fullPlan`, convex/lib/builders.ts). Cleaners, availability, onboarding, agreements, settings and billing stay fully available. |
| Demo vs subscription | Cancelling the demo never touches the subscription, and the reverse. A demo cancelled **before** purchase makes the offer unavailable. |

## Switches and settings

| Setting | Where | Purpose |
|---|---|---|
| GHL webhook secret | **In the app**, not a Convex setting: HQ › Sales › Booked calls › GoHighLevel booking webhook (admins) | The backend generates it (48 hex characters), stores only a hash (`ghlWebhookSecrets`) and shows it once to paste into GHL. "Replace secret" makes a new one; the old one keeps working for an hour ("End it now" stops it at once). With no secret every GHL delivery is refused and nobody gets the $29 month. |
| `CAL_WEBHOOK_SECRET` | Convex | The secret of the Cal.com webhook. Without it every delivery is refused and pages stay "confirming". |
| `PUBLIC_FORM_SECRET` | Vercel + Convex | Already used: the page's server actions. |
| `SELESTIAL_RECRUITER_CREDITS` | Convex **and** `billing/` push | The Recruiter monthly allowance. **Not approved yet**: no value is invented; until set, the plans aren't pushed and checkout stays closed. |
| `RECRUITER_CHECKOUT=on` | Convex | Opens the $29 checkout. Off by default; turn on only after both plans exist in Autumn (`cd billing && npx atmn push`). |

GoHighLevel setup, **historical** (before December 6, 2026; the sub-account that owned the demo calendar; no GHL API or app involved):

0. **Embed (removed December 6, 2026).** `/book-a-call` showed the calendar from its embed code (`BOOK_CALL_GHL`,
   `ghl-embed.tsx`, both since removed); it now shows the iClosed scheduler.
1. **Calendar › Edit › Forms & Payment (or Confirmation) › Redirect URL:**
   `https://www.selestial.io/demo/confirmed?ghl_contact={{contact.id}}`. Without the merge field the visitor
   still lands on the open page, just without the $29 month. Check that the redirect leaves the embed and opens
   the whole page (GHL's form_embed.js is meant to do this for embedded calendars).
1b. **Confirmation email and text:** add the same link ("Your pre-call page and your $29 Recruiter month:
   https://www.selestial.io/demo/confirmed?ghl_contact={{contact.id}}"). It reopens the page with the booking, and
   with it the $29 offer, from any device.
2. **Automation › Workflows › new workflow**, trigger **Customer Booked Appointment** (filter: the demo
   calendar), plus **Appointment Status** (same calendar) for cancellations and reschedules. Action **Custom
   Webhook**:
   - Method `POST`, URL `https://stoic-gazelle-731.convex.site/webhooks/ghl`.
   - Header `x-selestial-secret` = the secret from HQ › Sales › Booked calls › GoHighLevel booking webhook › Create secret
     (shown once; the panel also shows the webhook URL to copy).
   - Content type JSON, body (pick each `{{…}}` from GHL's merge-field picker; names can differ by account):
     ```json
     {
       "event": "{{appointment.status}}",
       "contactId": "{{contact.id}}",
       "appointmentId": "{{appointment.id}}",
       "title": "{{appointment.title}}",
       "startTime": "{{appointment.start_time}}",
       "endTime": "{{appointment.end_time}}",
       "timeZone": "{{appointment.timezone}}",
       "location": "{{appointment.meeting_location}}",
       "name": "{{contact.name}}",
       "email": "{{contact.email}}"
     }
     ```
   Only `contactId` is required. A status containing "cancel", "invalid" or "deleted" cancels; anything else
   confirms. Times are read as ISO (with or without an offset, in `timeZone`) or GHL's "Thursday, December 3,
   2026 10:00 AM" wording; anything else is kept off the page. GHL's standard Webhook action body
   (`contact_id`, `calendar.startTime`, `calendar.selectedTimezone`, `calendar.appointmentId`,
   `calendar.appoinmentStatus`) is read too, but it has no header field for the secret, so use Custom Webhook.
3. Book one test appointment, then check the workflow's Execution Logs show 200 and HQ › Sales ›
   Booked calls lists it.

## Cal.com setup (the current calendar, as of December 9, 2026)

The event type is https://cal.com/malik-sannie-sfhzzi/30min ("Selestial — Built Around Your Cleaning Business", 30 minutes on Google Meet).
To use a different event type, set the `NEXT_PUBLIC_CAL_BOOKING_URL` environment variable.

1. **After booking**, our own calendar pages take the visitor to `/demo/confirmed` with the booking's `uid`
   (`src/components/campaign/cal-widget.tsx`, `afterBooking`). On December 24, 2026 the live event had no redirect set, so
   until then nobody who booked was brought there. For people who book on cal.com itself, also set **Redirect on booking** (Event Type >
   Advanced): `https://www.selestial.io/demo/confirmed` with **parameter forwarding** enabled. Cal.com adds `uid`, the attendee's name and email to that address;
   the server turns `uid` into a confirmation key and redirects to `/demo/confirmed#<key>` before anything
   renders, dropping the rest.

2. **Webhook** (Settings > Webhooks): Create a webhook with:
   - URL: `https://stoic-gazelle-731.convex.site/webhooks/cal`
   - Secret: a strong random secret (this must match `CAL_WEBHOOK_SECRET` on the Convex backend)
   - Events: Booking Created, Booking Requested, Booking Rescheduled, Booking Cancelled, Booking Rejected
   The redirect only says a booking id; the signed webhook is what confirms it. Without the webhook,
   the page shows "confirming", then "We couldn't confirm this booking yet".

3. The booking questions fill in what the page asks. Their identifiers and choices, and the emails and texts
   that follow a booking, are in `docs/sales/demo-follow-up.md`.

### Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_CAL_BOOKING_URL` | Vercel (Next.js) | The Cal.com booking URL. Defaults to `https://cal.com/malik-sannie-sfhzzi/30min`. Set this to change the calendar. |
| `CAL_WEBHOOK_SECRET` | Convex | The secret of the Cal.com webhook. Must match the secret configured in Cal.com. Without it, every delivery is refused and pages stay "confirming". |

The Recruiter landing page (/recruiter) also offers Recruiter directly. While `RECRUITER_FREE=on`, the price
reads Free and the buttons say "Get My Free AI Recruiter". They lead through sign-up to /app/recruiter-start.
The hero keeps "Book a call" beside the button.

## The videos

All in `src/lib/demo/video.ts`:
- `DEMO_WELCOME_VIDEO` (this page): Wistia media `liyugmddy3`, under "Before we meet". `{ kind: "none" }`
  shows a written introduction instead. For Wistia set `{ kind: "wistia", mediaId, title }` (captions are added in Wistia); for a file put
  it in `public/videos/` and set `{ kind: "file", src, poster, captions: [{ src: ".vtt", srclang, label }] }`.
  Add `transcript: [...]` to show one.
- `RECRUITER_FILM` (/recruiter): Wistia media `4jpybq7bn6`, under the headline, with our own thumbnail.
- `RECRUITER_WALKTHROUGH` (/recruiter): Wistia media `2er6m6dxoj`, further down the page, after "How it works".

## Analytics

Through the consented tools only (`trackDemo`), path only, no fragment: confirmation viewed, video started /
completed, offer selected, checkout started, purchase verified (once per browser), Recruiter onboarding started /
completed, call-prep answer saved. "Attended" comes only from the host (HQ › Sales › Booked calls).

## Staff

HQ › Sales › **Booked calls**: time and time zone, attendee, what they want help with (and whether it
came from the booking form), the company, Recruiter status, attribution source, and Attended / No-show.

## Before launch (not verified against the real services)

0. A real GHL booking: that the calendar's redirect fills `{{contact.id}}`, the merge-field names in the
   Custom Webhook body, and the time format they produce. None of this is in HighLevel's reference docs.

1. A real Cal.com booking: the webhook header and payload (`x-cal-signature-256`, `payload.uid`,
   `payload.rescheduleUid`), the embed's `bookingSuccessfulV2` `data.uid`, and that `app.cal.com/reschedule/<uid>`
   and `app.cal.com/booking/<uid>?cancel=true` open the right booking. These come from Cal.com's issue tracker and
   third-party write-ups, not its reference docs.
2. Autumn sandbox: push both plans, buy at $29 with a test card, advance a test clock and confirm the second
   invoice is $39 (the same unverified `end_of_cycle` behavior as the early-user move).
3. The Wistia player could not be loaded from the build environment (its host is blocked there); check playback,
   captions and the start/complete events on a preview deployment.
4. Approve the Recruiter credit allowance and the cancellation wording.
