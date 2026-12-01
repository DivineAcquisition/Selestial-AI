# After a demo is booked: /demo/confirmed and the $29 Recruiter month

Built November 28, 2026. Code: `convex/demoBookings.ts`, `convex/recruiterOffer.ts`, `convex/lib/demo/*`,
`src/app/demo/confirmed/*`, `src/components/demo/*`, `src/components/app/recruiter-start.tsx`,
`src/components/media/welcome-video.tsx`, `src/lib/demo/*`. Screenshots: `docs/screenshots/demo/`.

## The flow

1. **Booking.** `/book-a-call` embeds Cal.com. When Cal.com's embed reports `bookingSuccessfulV2`, the page asks
   Selestial's server (`confirmBooking`, holding `PUBLIC_FORM_SECRET`) for an opaque confirmation key and opens
   `/demo/confirmed#<key>`.
2. **Proof.** The booking id from the browser proves nothing. Cal.com's **signed webhook** (`/webhooks/cal`,
   `CAL_WEBHOOK_SECRET`) is the only source of a booking's details and status. Until it arrives the page says
   "We're confirming your booking"; after 15 minutes without it, "We couldn't confirm this booking yet".
3. **Privacy.** The key lives in the URL **fragment**, which no server, referrer or analytics tool receives. The
   page reads it once, keeps it for the tab (sessionStorage, so refresh works) and removes it from the address bar.
   Keys are stored as hashes, expire after 45 days, and the page sends `no-store`, `no-referrer` and `noindex`.
   The page never shows or sends the attendee's name or email.
4. **States.** Confirming, unconfirmed, confirmed, requested (host must accept), rescheduled (followed to the new
   booking, also when deliveries arrive out of order), cancelled (with "Book a new time"), past, invalid, expired.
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
| `CAL_WEBHOOK_SECRET` | Convex | The secret of the Cal.com webhook. Without it every delivery is refused and pages stay "confirming". |
| `PUBLIC_FORM_SECRET` | Vercel + Convex | Already used: the page's server actions. |
| `SELESTIAL_RECRUITER_CREDITS` | Convex **and** `billing/` push | The Recruiter monthly allowance. **Not approved yet**: no value is invented; until set, the plans aren't pushed and checkout stays closed. |
| `RECRUITER_CHECKOUT=on` | Convex | Opens the $29 checkout. Off by default; turn on only after both plans exist in Autumn (`cd billing && npx atmn push`). |

Cal.com setup, on the demo event type (no Cal.com API involved):

1. **Redirect on booking** (Advanced): `https://<public site>/demo/confirmed`. Cal.com adds `uid`, the
   attendee's name and email to that address; the server turns `uid` into a confirmation key and redirects to
   `/demo/confirmed#<key>` before anything renders, dropping the rest. The embed's own booking event does the
   same, whichever arrives first.
2. **Webhook** (Webhooks tab): `https://stoic-gazelle-731.convex.site/webhooks/cal`, a secret equal to
   `CAL_WEBHOOK_SECRET` on the production backend, for Booking Created, Requested, Rescheduled, Cancelled and
   Rejected. The redirect only says a booking id; the signed webhook is what confirms it. Without the webhook
   the page shows "confirming", then "We couldn't confirm this booking yet".
3. Optional: a booking question whose answers are exactly the five call-prep options; the page then starts
   from the answer given.

The Recruiter landing page (/recruiter) also sells Recruiter directly: its buttons say "Start Recruiter — $39/month"
and lead through sign-up to /app/recruiter-start, which offers the $29 month when a verified booking is linked
and $39 otherwise (`recruiterOffer.startRegular`). The hero keeps "Book a call" beside it.

## The videos

All in `src/lib/demo/video.ts`:
- `DEMO_WELCOME_VIDEO` (this page): Wistia media `liyugmddy3`, under "Before we meet". `{ kind: "none" }`
  shows a written introduction instead. For Wistia set `{ kind: "wistia", mediaId, title }` (captions are added in Wistia); for a file put
  it in `public/videos/` and set `{ kind: "file", src, poster, captions: [{ src: ".vtt", srclang, label }] }`.
  Add `transcript: [...]` to show one.
- `RECRUITER_VIDEO` (/recruiter): Wistia media `2er6m6dxoj`, under the page's hero.

## Analytics

Through the consented tools only (`trackDemo`), path only, no fragment: confirmation viewed, video started /
completed, offer selected, checkout started, purchase verified (once per browser), Recruiter onboarding started /
completed, call-prep answer saved. "Attended" comes only from the host (Staff › Setup funnel › Demo bookings).

## Staff

Staff › Setup funnel › **Demo bookings**: time and time zone, attendee, what they want help with (and whether it
came from the booking form), the company, Recruiter status, attribution source, and Attended / No-show.

## Before launch (not verified against the real services)

1. A real Cal.com booking: the webhook header and payload (`x-cal-signature-256`, `payload.uid`,
   `payload.rescheduleUid`), the embed's `bookingSuccessfulV2` `data.uid`, and that `app.cal.com/reschedule/<uid>`
   and `app.cal.com/booking/<uid>?cancel=true` open the right booking. These come from Cal.com's issue tracker and
   third-party write-ups, not its reference docs.
2. Autumn sandbox: push both plans, buy at $29 with a test card, advance a test clock and confirm the second
   invoice is $39 (the same unverified `end_of_cycle` behavior as the early-user move).
3. The Wistia player could not be loaded from the build environment (its host is blocked there); check playback,
   captions and the start/complete events on a preview deployment.
4. Approve the Recruiter credit allowance and the cancellation wording.
