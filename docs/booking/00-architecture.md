# Booking Experiences

Customers book a cleaning online, with no account, on a page the company builds in
**Sales › Booking Forms** (titled "Booking Experiences"). The layout follows the reference booking flow
(sticky branded header with progress, centered step headings, illustrated size cards, stacked offer
cards with a featured one, comparison, calendar with arrival windows, single-column checkout, details
and agreement, confirmation, a bottom bar on phones). None of the reference company's content is
carried over: no phone number, branding, claims, payment account, membership names or policy text.
Every word, price and rule on a Selestial page comes from the company's own settings.

The public booking page is separate from a customer portal. A guest gets one private link for one
booking; there is no login, no saved card and no booking history. A portal is a later, higher-plan
product and nothing here depends on it.

## 1. How it fits together

```
 Owner / Manager                           Visitor
 ───────────────                           ───────
 /app/agents/sales/booking-forms           /b/<handle>/<slug>          (also /embed for an iframe)
   home.tsx  rules.tsx                     /b/resume#bk_…              (link from an email)
   builder.tsx  inspector.tsx                     │
        │      (same renderer, preview mode)      │ server action (HMAC visitor key, rate limit)
        ▼                                         ▼
 bookingExperiences.ts  ──publish──▶  bookingExperienceVersions   bookingPublic.start  → session + token (once)
   draft (revisioned)                      (frozen definition)    bookingSessions.*    → steps, by token only
        │                                                                 │
        └──── lib/booking/definition.ts (typed, versioned, plain text, no HTML or script)
                                                                          │
          lib/booking/session.ts  recalc(): answers · quote · agreement · payment · capacity · confirmation
          lib/booking/logic.ts    pure rules shared with the browser (size plan, steps, gate)
          lib/services/engine.ts  the one pricing engine (server-side quote for every price shown)
          lib/booking/capacity.ts supply from Dispatch, holds acquired and released in one transaction
          lib/booking/payments.ts Finance invoice + payment, company's own Stripe, verified by webhook
          lib/booking/agreement.ts approved agreement templates, rendered with the booking's facts
          lib/booking/handoff.ts  customer, property, job, Dispatch coverage, confirmation message
          lib/booking/funnel.ts   funnel events without personal data; test sessions kept apart
```

Three layers stay apart:

- **Presentation** is the experience's `Definition` (`convex/lib/booking/definition.ts`): theme, header,
  step order and words, sections, which published services to offer and how to name them, size card
  labels, content (trust statements, FAQs, next steps), behavior (instant / estimate request /
  walkthrough request, which payment policy and agreement rule apply). It is validated and normalized
  on every save: plain text only, length limits, location first and confirmation last, size before
  service before checkout. There is no way to put HTML or script in it.
- **Business rules** live where they already lived and are only referenced: prices, scope, add-ons,
  questions and recurring options in Services; service ZIP codes and hours in Business
  details; cleaners, time off and assignments in Dispatch; tax and Stripe in Finance; agreement
  templates in Agreements; sending policy in Messaging. Booking rules (`bookingSettings`) add only what
  is new: the public handle, the public profile, scheduling (notice, horizon, slot length, hold length,
  arrival window), payment policies (none, deposit %, fixed deposit, full) and agreement rules.
  Every form that books instantly takes a payment: the policy it names, or the company's first that takes one, or a
  25% deposit until the Owner sets their own (`DEFAULT_DEPOSIT`, `paymentFor` in `lib/booking/settings.ts`). "Pay after
  the visit" is a policy of its own (`none`). It exists only once the Owner allows it in Booking rules, and applies only
  to a form where a person chooses it. A form that needs a payment can't be published until Stripe or Square is ready;
  Launch publishes a page that takes estimate requests until then, and says so.
- **Booking state** is `bookingSessions`, one row per visitor, with separate states that are never
  inferred from one another: `answersState`, `quoteState` (firm / estimate / walkthrough / incomplete),
  `agreementState`, `paymentState`, `capacityState`, `confirmationState`, plus `blockers` in words.
  "Paid", "confirmed" and "crew accepted" are different facts and are shown differently.

The editor preview and the public page are the same React tree (`src/components/booking/renderer.tsx`).
In the builder it renders the draft against a test session; on `/b/…` it renders the published version.

## 2. Publishing and versions

A draft has a revision. Every save names the revision it started from; a stale save is refused with who
saved last, and the builder offers to reload or to keep its own copy. Publishing freezes the draft into
`bookingExperienceVersions` after the readiness check passes (`lib/booking/readiness.ts`): an active
plan, a handle, published services that can actually be offered, an approved promotion, a payment
policy that Stripe can take, an agreement that fills completely from the booking's facts, and trust
statements a person has confirmed. A visitor who started on version 3 finishes on version 3 even if
version 4 is published meanwhile. Rollback publishes an earlier version again; restore copies one into
the draft. Unpublishing closes the page to new visitors without breaking links already sent.
Publish, rollback, unpublish and booking rules are the Owner's; drafts are Owner and Manager. Removing a
draft that was never published (Remove draft, in the form's menu) archives it and is Owner and Manager;
archiving or restoring a form that has been published is the Owner's. Archived forms leave the list and
the 100-form limit, and are restored from Archived forms below it.

## 3. One booking, start to finish

1. **Start.** The ZIP code is posted through a Next server action that signs a visitor key with
   `PUBLIC_FORM_SECRET`; Convex refuses a start without it and rate-limits per visitor and per page.
   A random 256-bit token (`bk_…`) comes back once. Only its SHA-256 is stored. The browser keeps it
   under `selestial.booking.v1.<handle>.<slug>`; nothing else about the visitor is kept in browser
   storage. Campaign words and the referring site are kept; any other query string is dropped.
2. **Area, size, service.** See section 9 for the service area rule. Out-of-area ZIPs stop here, before contact,
   prices or times; the visitor may ask about future service when the Owner allows it. Size cards are built from the union
   of the offered services' price bands, or bedrooms/bathrooms, or square footage, or beds for a rental.
   Every price shown comes from `quote()` on the server with the published service version. A service priced by the unit
   has its count asked here too. Choosing a service is followed by a date and a time and nothing else: no extras,
   condition, frequency or question is asked there.
3. **Quote kinds.** A firm price books instantly. Hourly pricing is an estimate. A walkthrough answer,
   a condition that needs a walkthrough, a size above the custom-quote size, a custom-quote service, a
   recurring schedule or a package sends a request instead: nothing is reserved or charged.
4. **Time.** Slots come from ready cleaners' weekly windows minus time off, exceptions, active
   assignments, open crew on existing jobs and live holds. Choosing one acquires a hold inside the
   mutation that re-checks supply; a second visitor at the same moment is refused. Holds expire (15
   minutes by default, 20 while a payment is in flight and at most two hours in all, 24 hours once paid while the
   customer adds details) and are swept every five minutes. A company
   can choose request-only scheduling instead. Without a ready cleaner who has said when they work, or with
   request-only scheduling, a chosen time is only a preference: nothing is reserved, and the booking is sent as a
   request that takes no payment. **Take paid bookings when no cleaner is active** (`scheduling.payForPreferred`) is on
   unless the Owner turns it off, for forms that take a payment (`opensHours`). While it is on and no ready cleaner has
   said when they work, the company's opening hours are offered instead, one visit at a time (`Supply.openTeam`): a time overlapping any visit or live hold
   is taken. It is held, paid and confirmed like any open time, and Dispatch raises the visit as one that needs a cleaner.
   A ready cleaner's own hours take over as soon as there is one. The same holds for a visit the ready cleaners could
   never do, whatever the day (`canStaff`: too few for its crew, or none with its skills, ZIP code or a long enough
   window): it is offered as with no cleaner at all, never as a calendar that is full for good. If a paid booking's time was taken after its hold
   ended, the booking needs attention with `timeToConfirm`: an Owner or Manager presses Confirm time in Recent bookings
   (`bookingExperiences.confirmTime`) with a time they agreed, and the visit is made on the invoice already paid toward.
   Any booking whose payment is refunded in full before it has a visit is closed (`bookingOps.refunded`): it can't be
   finished or confirmed, its time is let go, its invoice is voided, the office's tasks about it are done, and the
   customer's page says the payment was refunded.
5. **Accept.** The accepted quote (total, lines, engine version, tax, amount due now) is frozen. If the
   price changes before payment the visitor is asked to accept again; the amount charged is always the
   amount accepted, checked against the invoice before an intent is created.
6. **Details and agreement.** Address, access and the form's own questions (with conditions), then any required question
   of the chosen service that the size step didn't answer (`detailQuestions` in `lib/booking/logic.ts`). An answer that
   means a walkthrough turns the booking into a request.
   When the agreement rule applies, the approved template is rendered with the booking's facts and
   accepted inline by typed name (optionally drawn), with the content hash, time and IP hash kept as
   evidence. There is no production e-signature provider yet, so this is click-to-accept evidence.
   With only a distance set, the address is looked up on the map (seconds; ten at most). One the map doesn't know
   doesn't stop a form that takes a payment: it counts as served unless the middle of its ZIP code is more than five
   miles past every circle (`currentArea`). The customer is asked to check it before paying, the crew's instructions
   say so, and Sales gets a task to confirm it or refund. A form that takes no payment sends a request instead.
7. **Payment.** Started by itself when the customer reaches checkout with nothing else missing, so Stripe's card form
   (or the button to Square's page) is there without a button to load it. A Finance invoice (with `depositCents`) and payment are created idempotently
   (`clientKey`), and Stripe is called on the company's own connected account with the payment's own
   idempotency key. The return redirect proves nothing: only the verified `payment_intent.succeeded`
   webhook (deduplicated by `providerReceipts`) moves `paymentState` to succeeded. From then on nothing
   priced can be changed on the page, and a payment only counts for the booking it paid for: the same
   invoice total and at least the amount due now.
8. **Confirmation.** `confirmationGate` checks answers, quote, agreement, payment and capacity
   independently. If the money arrived but the time can no longer be held (the hold expired and the
   slot is gone, a cleaner took time off), the session becomes `needs_attention` and a Sales task
   `booking-recovery:<id>` is opened instead of a silent double-booking.
9. **Handoff** runs once per session: customer matched by email or created (a match never changes the
   existing record from what the visitor typed; a different name or phone is written on the visit instead), property matched or
   created, a job inserted the way `jobs.create` inserts one with a service snapshot priced from the
   saved quote, Dispatch coverage started, the invoice linked, and a confirmation email queued through
   the messaging outbox with a dedupe key. A request creates a Sales task `booking-request:<id>`.
10. **Managing it.** The confirmation email carries a fresh link token in the fragment
    (`/b/resume#bk_…`), so it never reaches a server log or a referrer. The link lasts 30 days past
    the visit and can be rotated or revoked by the customer or by the company. Changes are requests.

Logos and hero images are registered to the uploading company in `bookingImages` the first time they are
used; a page shows only its own company's images, and never SVG.

`/b` responses send `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`, `Cache-Control: no-store`
and a `Permissions-Policy` that allows payment; only `/embed` may be framed.

## 4. Company Chat

`convex/lib/chat/bookingTools.ts` gives Chat bounded tools: list and read experiences (with what blocks
publishing and what keeps each service from an instant firm quote), create a draft of a kind from the
company's published services, and edit a draft (feature, order, hide or show services; colors or the
company's colors; step words; instant or request; a comparison built from the services' published
scope; trust statements, which stay unconfirmed until a person confirms them). Edits go through the
builder's revision-checked save, attributed "Selestial, asked by <name> in Chat", and answer with what
changed, the settings used, effects on price, payment and booking, and readiness. Chat never publishes
and never changes a price, deposit or agreement. These are workspace tools; the Sales agent is not
released, so nothing acts on its own.

## 5. Plans

Booking pages are in both plans (the owner's decision of November 18, 2026): Operate and Expand each
build, publish and take bookings on `link.selestial.io/b/<handle>/<page>`, with instant booking,
deposits, agreements and requests. Expand adds, when built, the company's own domain for booking pages
(`custom_domain` in `convex/lib/billing/catalog.ts`) and the customer portal (`customer_portal`). Without
an active Operate or Expand plan, the publish checklist blocks publishing.

## 6. Settings this uses

| Need | Comes from | Shown in the builder as |
|---|---|---|
| Prices, scope, add-ons, questions, recurring options | Services (published versions) | "Price comes from Services" |
| ZIP codes, business hours, timezone | Business details | "Hours come from Business details" |
| Cleaners, availability, time off, assignments | Dispatch | Capacity in the test booking and the checklist |
| Tax, invoices, Stripe connection | Finance | Payment policy and checklist |
| Agreement templates | Agreements (approved versions only) | Agreement rule and its missing answers |
| Sending policy, quiet hours, consent | Messaging | Confirmation and recovery messages |
| Roles | Members | Owner-only actions are disabled with the reason |
| Plan | Billing | Checklist blocker |

Deployment settings: `PUBLIC_FORM_SECRET` (Next and Convex), `ACTION_LINK_SECRET`, `LINK_ORIGIN`,
`STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_CONNECT_WEBHOOK_SECRET` for companies on Stripe,
`SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET`, `SQUARE_WEBHOOK_SIGNATURE_KEY` and `MAILBOX_TOKEN_KEY` for
companies on Square (docs/finance/square.md), and an email provider.

## 7. Feature parity with the reference flow

| Reference behavior | Selestial |
|---|---|
| ZIP gate, out-of-area handling | Implemented; out-of-area becomes a request |
| Sticky branded header, help links, progress | Implemented; links and colors from booking rules |
| Illustrated home-size cards | Implemented; built from the services' own price bands |
| Stacked offer cards, featured card, "most popular" | Implemented; badge and order editable |
| What's-included comparison | Implemented; rows from published scope |
| Frequency choice with discounts | Not asked: a chosen service is followed only by a date and a time. A schedule set up by the team is still a request |
| Add-ons with quantities | Implemented from published add-ons |
| Calendar and arrival windows | Implemented from Dispatch supply with atomic holds |
| Single-column checkout, order summary, deposit | Implemented; deposit %, fixed, full or none |
| Property details, access, agreement | Implemented; agreement from approved templates |
| Confirmation and next steps | Implemented; states shown separately |
| Mobile bottom bar | Implemented |
| Memberships, bundles of visits, focused-area add-on pricing | Not carried over (see section 7) |

## 8. Status

### Implemented and verified

Verified by `convex/booking.test.ts` (30 tests), `convex/bookingChat.test.ts` (3 tests), the whole suite
(898 tests), typecheck, lint and a production build, and by driving the public pages and the builder in
Chromium at desktop and phone widths against the real Convex functions (screenshots in
`docs/screenshots/booking/`).

- Building, saving with revision conflicts, publishing, version pinning during a session, rollback,
  unpublish, archive (an archived experience can't be republished, by rollback either), duplicate; readiness blockers with links to the setting to fix.
- Company isolation; Office cannot edit; Owner-only publishing and rules.
- A booking matched to an existing customer by email leaves that customer's record as it was.
- Email permission: a new customer's operational email permission is recorded from the booking page, with
  the exact words shown under the email field ("<Company> will email your booking details, confirmation
  and updates to this address.") and the booking reference; the confirmation goes out under it. Nothing
  is recorded for an existing customer matched by email. The "finish your booking" reminder is marketing:
  it needs separately recorded marketing permission, counts toward the weekly marketing limit, prints the
  company's mailing address, carries a one-click unsubscribe link (`/b/unsubscribe#<token>`, signed per
  message, in the fragment) that adds a marketing suppression and withdraws the permission, and never
  creates a customer record for an abandoned booking.
- Logos and hero images: PNG, JPEG or WebP only (no SVG), registered to the company that uploaded them
  (`bookingImages`); another company's file, or an old unregistered one, is refused.
- Residential instant booking without payment, with a deposit through the fake Stripe including
  duplicate webhooks, and a redirect without a webhook not counting as paid.
- Simultaneous visitors at one time; confirmed visits and holds both counted (an overbooking bug found
  in the browser run is fixed and covered); live holds read by their own index, so released holds piling up
  on a busy day can't hide one; hold expiry; payment after the time was lost becoming a
  recovery task.
- Price changed after acceptance requiring a new acceptance.
- Once a payment is processing or received, the ZIP, size, service, time and acceptance are locked (the
  customer is sent to the company); an unfinished card form is cancelled when the choice changes; a
  received payment that doesn't match the booking as it stands (another total, too little, or the booking
  became a request) never confirms it and opens the recovery task instead, and is never dropped.
- Commercial walkthrough requests, short-term rental turnovers, recurring requests.
- Test bookings never charge and are kept out of live analytics.
- Links: expiry, revocation, rotation; tokens only hashed; start only through the server with rate
  limits; attribution trimmed.
- Chat: create, edit, read quote blockers, refusals by role and for unpublished services, no publishing.

### Works, but needs configuration on a deployment

- Taking money: the company connects Stripe in Finance; the deployment sets the Stripe keys and webhook
  secret. Without them a page can still book with "no payment online" or send requests.
- Sending the confirmation and recovery emails: an email provider for the messaging outbox, and the
  company's sending address in Settings › Messaging. Until then messages are recorded as not sent, with
  the reason, on the booking.
- Reminders to finish a booking (marketing email): the company's mailing address in Booking rules, and
  `ACTION_LINK_SECRET` for the unsubscribe link. Without either, a reminder is refused with the reason.
- `PUBLIC_FORM_SECRET` on both Next and Convex (starts are refused without it), `ACTION_LINK_SECRET` and
  `LINK_ORIGIN` for links.
- The company's own agreement templates approved in Agreements, if an agreement rule is turned on.

### Not built yet, and what each waits on

| Remaining | Depends on |
|---|---|
| Booking a recurring schedule or package instantly | Recurring billing and visit generation in Finance and Dispatch |
| Bundles of several visits priced together | A multi-visit price in the services engine |
| Legally stronger signatures | An e-signature provider adapter in Agreements |
| Calendar sync for cleaners | A calendar integration |
| Custom domains for booking pages (Expand, `custom_domain` in the plan catalog) | Domain verification, attaching the domain on Vercel, and routing it to the company's pages |
| Customer portal (history, saved cards, self-serve reschedule) | The higher-plan portal product |
| Charging the balance off-session after the visit | Saved payment methods in Finance |
| Sales agent following up on requests and recoveries on its own | The Sales agent's release; today these are tasks for people |

## 9. The rules a first customer depends on (December 2026)

**Service area** (`lib/booking/area.ts`, `currentArea` in `lib/booking/session.ts`). Online booking and staff
booking use the same saved coverage by different rules:

| Saved | Online booking | Staff booking |
|---|---|---|
| ZIP codes (with or without a distance) | Only listed ZIP codes. A distance never adds one. | Listed, or inside a distance, or an Owner's or Manager's approval |
| A distance only | The exact address, once it is located. Until then nothing is payable or booked. If it can't be located: a request the team answers | The same, or an approval |
| Nothing | Every ZIP code but the exclusions | Every address but the exclusions |
| Never-serve list | Always refused | Refused without an approval |

Coverage is worked out again, from what is saved now, by every change to a session, by `checkPayment` just before a
card is charged, and by the final commit. Leaving the area lets go of the time, the accepted price, the signature and
the unpaid checkout. A ZIP change also clears the address, its property and access notes. Money already received is
never dropped: that booking becomes `needs_attention` with one task.

**Payment** (`lib/booking/payments.ts`, `src/components/booking/payment.tsx`). The company's chosen provider only,
never the other one. A policy a form names but the rules no longer have stops the booking; it never becomes "invoice
later", and `saveRules` refuses to remove a policy a published form uses. Accepting covers the total **and** the amount
due today. The page calls `checkPayment` before confirming a card or opening Square; a refusal closes that attempt. When
one attempt succeeds, every other open one for the booking is canceled at the provider. A checkout the provider never
answered for is asked for again under the same key (`paymentReturned`). An amount under the provider's minimum is
refused before the customer tries. Once paid, the quote is the one accepted, whatever Services or the rules change to.
An unpaid checkout's invoice is voided when the booking changes, leaves the area or is abandoned, and is never chased.

A policy is read live, not frozen with the form: saving a policy changes what new customers of published forms pay at
once, and anyone part-way through accepts the new amount first. Which policy a form uses is frozen when it is published.

**What was bought** (`lib/booking/summary.ts`). One summary, from the quoted service version, is drawn in the review, the
confirmation, the visit's scope and the request task. Access answers are never in it.

**Browsers that keep nothing.** The private token then stays in the tab's own address after the `#`, so reload and Back
work, and Square opens in a second tab. The page Square returns to can't open the booking: it says so and never invites a
second payment. The token is never in a return address given to Stripe or Square.

**Shared links** (`src/app/b/[handle]/[slug]/{layout,public-preview,share}`). Title, words and picture come from the
published page, read per request. Unpublished forms and private links say "Online booking" with no picture. On the link
host, `robots.txt` lets link-preview programs read `/b/` and nobody else (`src/lib/seo/crawlers.ts`).

**Names in customer messages.** `customerFacingName` (Booking rules' public name) and `greetingName` (`lib/greeting.ts`).

**Verified by** `convex/bookingStabilization.test.ts`, `convex/customerTexts.test.ts`,
`src/components/booking/checkout.test.tsx`, and in a browser `tests/booking` (customers, real site) and
`tests/journey/booking.journey.ts` (the Owner). Stripe, Square and Quo are stand-ins in all of them; a real provider's
sandbox still has to be run by hand.

**Against the providers' own test systems.** `tests/sandbox` runs the same booking functions against Stripe's test mode:
a paid deposit, a declined card, a bank check, a changed deposit, two tabs, a lost answer and Stripe's own event. It makes
real requests, so it is run by hand before a release and never in CI (`tests/sandbox/vitest.config.ts` says how). A live
key stops it before anything is made. It doesn't draw Stripe's card form or prove that a webhook is delivered.
Square's Sandbox the same way, paid on Square's own test page; only the company's authorization is a stand-in. It found
that Square refuses a whole checkout over an email it doesn't accept ("dana@gmail.con"), so the checkout is asked for
again without it (`convex/financeSquarePay.ts` createLink).
