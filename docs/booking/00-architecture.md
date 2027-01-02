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
   prices or times; the visitor may ask about future service when the Owner allows it. Every home is asked its square feet, as a
   range: the union of the offered services' price bands or, when none has its own, the usual ranges (`DEFAULT_SIZES` in
   `lib/booking/logic.ts`, from Novara Cleaning's own site), which change no price. Bedrooms and bathrooms, beds for a rental and an
   exact size for a service priced by the square foot (otherwise the top of the range is priced) are asked on the same step.
   A new form then takes the payment, and asks for the address after it, until the Owner chooses "Before payment"
   (`detailsTiming`). A company that serves a distance says yes to a ZIP code whose middle is inside a circle
   (`zipPlace`); one further out gives its address before any money.
   Every price shown comes from `quote()` on the server with the published service version. A service priced by the unit
   has its count asked here too. Choosing a service is followed by a date and a time and nothing else: no extras,
   condition, frequency or question is asked there.
3. **Quote kinds.** A firm price books instantly. Hourly pricing is an estimate. A walkthrough answer,
   a condition that needs a walkthrough, a size above the custom-quote size, a custom-quote service, a
   recurring schedule or a package sends a request instead: nothing is reserved or charged.
4. **Time.** Slots come from ready cleaners' weekly windows minus time off, exceptions, what the Calendar or Jobber has
   them on (training, inspections, Jobber's visits), active
   assignments, open crew on existing jobs and live holds: the ones taken here (`bookingHolds`) and the ones the office
   and the Sales agent take for their bookings (`capacityHolds`), and theirs count these the same way
   (`lib/sales/capacity.ts`). Choosing one acquires a hold inside the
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
| Illustrated home-size cards | Implemented; built from the services' own price bands, or the usual square-foot ranges (`DEFAULT_SIZES`) |
| Stacked offer cards, featured card, "most popular" | Implemented; badge and order editable |
| What's-included comparison | Implemented; rows from published scope |
| Frequency choice with discounts | Not asked, unless the Owner lets this service's plan start online (section 14). A schedule set up by the team is still a request |
| Add-ons with quantities | Implemented from published add-ons |
| Calendar and arrival windows | Implemented from Dispatch supply with atomic holds |
| Single-column checkout, order summary, deposit | Implemented; deposit %, fixed, full or none |
| Property details, access, agreement | Implemented; agreement from approved templates |
| Confirmation and next steps | Implemented; states shown separately |
| Mobile bottom bar | Implemented |
| Memberships, bundles of visits, focused-area pricing | See sections 11 and 12 |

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

## 10. One booking says one thing (January 2027)

**One price path.** `quoteService` in `lib/booking/session.ts` is the only way from a service to an amount: the engine, on
the company's own calendar day, with that day's demand, the approved promotion, tax and the payment policy. The card of
the service that is chosen shows the session's own saved quote, which is what is accepted, invoiced and charged. The
other cards are worked out the same way for the same day, and `Loaded.fullness` reads how full a day is once per read.
Nothing is worked out in React.

**One outcome.** `lib/booking/outcome.ts` names what finishing a choice does and what is due today. The badge, the split,
the calendar, the bar at the bottom of a phone, the review, the confirmation and the messages all read it
(`view.offers[].outcomeFor`, `view.outcome`), and the builder shows the Owner the same facts per card with where to change
them (`readiness.ts` `offerNotes`, in `bookingExperiences.get` as `offers`).

| Kind | When | Due today |
|---|---|---|
| `request` | Nobody ready has said when they work (unless the Owner takes paid bookings without a cleaner, which holds opening hours), preferred-time rules, an estimate, a walkthrough, terms not approved, an address still being checked, a repeating schedule or plan | Nothing, ever |
| `book` | A time is held and the policy asks for nothing | Nothing, with the company's own balance terms |
| `book_and_pay` | A time is held once chosen, with a deposit or full payment | The split. Before a time is held it says it is charged only once one is |
| `processing`, `paid`, `recovery` | Money is on its way or here | Nothing more |

A day that is staffed but full is not a request: its times are shown as taken. A crew is counted as a pool, so no cleaner
has to be named, or to have accepted, before a time is held.

**A price that only waits for a date** (`awaitingDate` from the engine: demand pricing with no visit date and nothing else
missing) is not a reason to become a request. `chooseTime` prices the candidate day first, then decides. An hourly price, a
walkthrough or an unsupported plan stays a request whatever the date.

**The time follows the choice** (`lib/booking/holding.ts` `settleTime`, called from `recalc`). A choice that makes the booking
a request lets go of the crew at once and keeps the time as a preference; undoing it takes the same time again. A visit that
became longer, needs another crew or is another service is held again at its new length, or let go with a sentence saying so.

**What is accepted** is the total, what is due today, the scope, service, cadence and balance terms (`termsHash`), and the
arrival time. A change to any of them asks again and says which (`view.changed`). A day that got busier without moving the
price asks nobody. The page sends what it was showing; `acceptQuote` refuses a different time, a time no longer held, or none.
Older pages and acceptances without the new fields are matched as before.

**The day on screen is not the time that is reserved** (`src/components/booking/schedule-state.ts`). The picker's button and
the phone's bar read one state. Looking at another day moves nothing and lets go of nothing.

**How often** (`Cadence` in `lib/booking/summary.ts`) keeps visits and billing apart: one visit, a repeating visit charged each
time, a monthly plan on a schedule, or a monthly plan with a number of visits. Only one visit is called "One time". It is on
the review, the confirmation, the Sales task and the customer's email.

**Compatibility.** Every new field is optional (`awaitingDate`, `termsHash`, `accepted.startsAt`, `schedule.wasHeld`,
`bookingHolds.serviceKey`). Published versions, drafts and open sessions are read as they are; an open session's quote gets the
new fields the next time it changes. Nothing is migrated.

**Verified by** `convex/bookingOffers.test.ts`, `src/components/booking/schedule-state.test.ts`, `checkout.test.tsx`, and in a
browser `tests/booking/offers.e2e.ts`.

## 11. What an Owner can set for each offer (January 2027)

Everything here is optional and off, or the same as before, until an Owner sets it. A form or a rule saved earlier has none
of these fields and behaves as it did.

**Payment, per service** (`services.offered[].paymentPolicyId`, on the card in the builder). Absent: the form's policy.
Otherwise one from the booking rules, by id, which can be "pay after the visit" once the Owner allows it. A choice that names none
takes the company's deposit, like the form itself (`paymentFor`). `paymentOf` in `lib/booking/logic.ts` is the only place it is
resolved, and it also decides whether the opening hours are booked without a team for that choice, so the card, the acceptance, the invoice, readiness and the provider's minimum agree. A policy a
published form's service uses can't be removed from the rules. One lost some other way blocks publishing, names the card, and
stops only that service. A request collects nothing whatever is chosen.

**Savings.** A card shows a lower price beside the old one only when the engine took an approved discount off that very quote.
The old price is the engine's for the same scope without it. A code, a campaign or a claim is never a saving.

**Focused cleaning** (pricing method `spaces` in Services, `lib/services/spaces.ts`). Each space has a price, a time, the most per
visit, whether the condition changes it, and the scope section whose tasks go with it. At least one has to be chosen. There is
no base for the whole home, and a space can't also be sold as an extra. The condition, the minimum charge and everything after
follow the engine's usual order. The spaces chosen decide the scope on the review, the invoice lines, the agreement's areas, the
visit's time and the crew's checklist. Looking at another service and coming back keeps them. The size of the home doesn't stop
a focused clean.

**Same-day visits** (`scheduling.sameDay`, `lib/booking/sameDay.ts`). The Owner chooses the services, the cutoff on the company's
clock, the words a customer accepts, and, only if they want it, a shorter notice for today. The charge is the service's rush charge
from Services, added once. Today is offered only as a time a crew is really held for, never as a request. The rule is checked
when the time is chosen, when it is accepted (with the version of the words) and before paying. Something accepted before the
cutoff can still be paid while its time is held. Another date drops the charge and the acceptance. A visit chosen before midnight
for the next day doesn't become a same-day one when the clock passes it.

**The size.** Bedrooms go from a studio to 5 as buttons, and any other number is typed, up to 20. Bathrooms count by halves. Zero
and half baths are kept. A home past what is priced online gets a short form (about how large, a note) instead of a price, a
calendar and an address: `askForQuote` opens one Sales task. Coverage and contact details are still asked first.

**Questions.** Type of home, floors, pets, parking and access can be added with one press. Each keeps one id, so none is asked
twice. Parking and access go to the crew alone.

**Links** (`lib/booking/entry.ts`). `?service=`, `?size=` and `?every=` open the page with a choice already made (`?every=` only
where that schedule starts a plan online). The card in the builder writes them. Each is checked against the published version when the ZIP code is; anything not offered there is left out.
Nothing else in an address is read, so a price, a discount, a promise or a name can't arrive that way. A booking already open in
the browser is not changed by a link.

**Policies** (`content.policies`). Links to the company's own https pages, shown at checkout. One marked as required must be ticked
before paying or confirming; the name, address and time are kept on the session. The signed agreement is separate and unchanged.

**The waitlist** (`behavior.waitlist`, table `bookingWaitlist`). Outside the area, a visitor can leave an email for that ZIP code. It
makes no customer, task or booking and is not marketing permission. Booking Forms shows the Owner and Managers who is waiting.
Nothing is sent from it: telling people is still a person's job.

**Verified by** `convex/bookingOfferRules.test.ts`, `convex/lib/services/engine.test.ts`, and in a browser `tests/booking/choices.e2e.ts`.

## 12. Two visits sold as one purchase

A form can sell a first visit and a second one within a number of days as one offer (`services.pairs`, at most six,
`lib/booking/pairs.ts`): two published services, what comes off each, the days between, and its own payment policy. It is
shown while **Two visits sold together** is on in the booking rules (`capabilities.pairs`). Nothing about one visit changes.

**One price from two.** Each visit is priced by the same path as any service, on its own day, with the offer's discount
in place of the form's promotion, inside the service's own discount limit and above its minimum. `pairQuote.ts` joins them:
one total, tax worked out once the way the invoice does, one amount due today, one hash to accept. The session's `quote`
holds both amounts, with each visit's share in `quote.pair`. A second visit is never asked anything of its own, so a service
priced by the hour, by a count, by the spaces or after a walkthrough can't be the second one (`pairBlocker`), and the form
can't be published with it.

**Two times, one transaction.** `schedule` is the first visit's time and `followUp` the second's, each with its own hold
(`bookingHolds.visit`), length, crew and skills. `acquireHolds` takes every time asked for or none, and both end at the same
moment. The second calendar offers only the company's calendar days inside the offer. Moving the first keeps the second
while it is still inside them, and lets it go with a sentence when it isn't. `capacityState` is as sure as the less sure of
the two, so nothing is accepted, charged or confirmed with one.

**One invoice, two visits.** `makeVisit` makes both jobs in one transaction, each marked `purchase { visit, of, invoiceId }`,
with its own price, checklist and crew. The one invoice lists both (`coveredJobIds`) and says which line bills which visit
(`coveredLines`), so Finance never offers either to be invoiced again, and `purchase.ts` `sharesOf` always adds up to the
invoice. It falls due with the last visit. One confirmation names both dates, and the calendar file has two events.

**When a time is lost after the money arrived**, both are taken again if both are free. Otherwise neither is booked, the
payment stays as recorded, and one task asks the office to agree both times; **Confirm time** takes the two together.

**When one visit is cancelled**, the other keeps its price, time and crew. One task says the share to credit, what to refund
if it was already paid, and what is then left. Nothing is credited or refunded by itself.

**Verified by** `convex/bookingPairs.test.ts` and in a browser `tests/booking/pairs.e2e.ts`.

## 13. Charging the rest after the visit

By default the rest of a booking is asked for with the invoice's pay link, as before. A company can also offer to charge it to
the card the customer pays with: **Charge the rest after the visit** in the booking rules (`capabilities.auto_balance`), then
**Offer to charge the rest to their card** on a deposit policy (`offerAutopay`). It needs the company's own Stripe account.

**Permission** (`paymentAuthorizations`, `lib/finance/savedCard.ts`). Paying a deposit is never permission. The customer ticks a
box of its own beside exact words: the company, what for, when, and the most it can be. The words are hashed; a changed amount
unticks it. It is optional, and nothing is lost by leaving it empty. The permission belongs to one company, customer and booking.
Stripe saves the card with the deposit (`setup_future_usage`) to a customer on the company's account, and Selestial keeps
Stripe's ids and "Visa ending 4242", never a card number. The customer or the Owner can take it back.

**When.** After a person reviews and closes the finished visit (`jobs.reviewCompletion`), for two visits after both. A visit
closed without a review isn't charged by itself; the Owner can press **Charge it now** on the invoice. Cancelled work, an open
concern about the visit, a disputed payment, an uncredited cancelled share, more than the customer agreed to, or a Stripe
account that changed all leave it to a person.

**Once.** `collect` works out what is owed now, after part payments, credits and refunds, and writes the payment as `processing`
before Stripe is asked. The pay link, a payment recorded by hand and a second completion all read the same invoice in
serializable transactions and find nothing left to ask for. A customer who has the pay link open is left to finish. Each invoice
is charged automatically once. Every try carries the payment's own request key, so a lost answer is asked again and never
charged again; the hourly sweep and `financeStripe.reconcile` finish what a lost job or notice left.

**A declined card**, or a bank that wants the customer, moves the invoice to its pay link and opens one task. The card isn't
tried again by itself.

**Real money is off until it is checked.** On a live Stripe account nothing is saved or charged unless the deployment sets
`BOOKING_AUTOMATIC_CHARGES=live`. Until then live companies' customers see no box and pay by link; test accounts work.
`BOOKING_CAPABILITIES_OFF` (`pairs`, `plans`, `auto_balance`, `credits`, `referrals`) stops any of these for every company at once. Turning one off never
touches a visit, an invoice or a payment that already exists: a balance is then paid by link.

**Verified by** `convex/bookingBalance.test.ts`, against a stand-in for Stripe. Not verified against Stripe itself.

**Holding it before the visit** is a separate choice with its own words and its own switch: `docs/finance/payment-protection.md`.

### Paid another way before there is a visit

A customer who stops at the card form may pay the company in cash instead. Recording it on the invoice in Revenue finishes the
booking as a card payment would (`finance.recordPayment` → `bookingOps.recorded` → `bookingPaymentChanged`), and the window says so
before it is recorded.

- **It covers what is due today:** the visit is made and confirmed to the customer, and the card form is closed.
- **It doesn't yet:** nothing is booked, one task says what is missing, and the page takes no card meanwhile. Parts add up.
- **The time was taken, or has passed:** a person agrees another with the customer and presses Confirm time. A visit is never made
  in the past.
- **The record is voided before there is a visit:** the booking goes back to where the customer left it. After there is one, the
  visit stays and the money is owed again.
- **A plan paid for this way** is paid by link, because no card was saved.

Verified by `convex/bookingCash.test.ts` and, in any order with everything else, `convex/bookingOffersFuzz.test.ts` and
`convex/bookingJourneyFuzz.test.ts`.

## 14. Plans that start from the booking page

A repeating schedule or a monthly package is still a request by default. An Owner can let a service start a plan online:
**Recurring visits and monthly plans** in the booking rules (`capabilities.plans`), then **Start it online** on the service's card
(`offered[].repeat`): how later amounts are paid, the cancellation terms customers agree to, and, for visits charged one by one,
another service they may start with. What still stands in the way is on the form's checklist, and until it is settled customers
send the same request as before: no payment policy to save a card with, no Stripe account that may charge one, a package with a
number of visits but no schedule, extras on a package, or an agreement template written for one visit.

**What a card asks.** Choosing a service is followed by a date and a time, and nothing else. Two offers have no meaning without an
answer, so only their cards ask one: which rooms, for a clean sold by the room (section 11), and how often, for a service whose
plan starts online. Extras, condition and the service's own questions aren't asked on the card for any of them.

**Two schedules, two prices.** Charged by the visit (`per_visit`): each finished visit at the price agreed. Charged by the month
(`monthly`): one fee on the plan's own date, the same whether the month has 4 or 5 visits. A visit under a monthly fee carries its
yearly average part of it, only as the basis for the crew's pay, and is never invoiced (`ledger.paidByFee`). Every 14 days is 26 visits a year, never two a
month. The first visit's reset, extras, rush, date and promotion are in today's amount and in no later one.

**What the customer agrees to** is written from the plan they are choosing (`lib/booking/repeat.ts` `planTerms`): the service, the
schedule, the first day, what is left of today's booking, each later amount with tax and when, how it is paid, and the company's
cancellation words. Nothing can be paid or confirmed until the box is ticked, and any change to those words unticks it. The words
are kept on the plan (`servicePlans.billing.words`).

**One enrollment, one plan, one first visit.** `lib/booking/enroll.ts` writes the same `servicePlans` row a manager's form does, in
the transaction that confirms the paid booking. The first visit is made on it with its day of the series, so the scheduler, which
skips days that have a visit, never makes it again. A repeated notice, finalize or page changes nothing. No manager's function is
called for a customer. The next visits are booked in a step of their own: a day that can't be booked asks a person once and
never undoes a booking that was paid for. If Stripe kept no card, the plan runs, is paid by link, and the office is told.

**Later amounts** (`lib/finance/planBilling.ts`) are ordinary invoices: one per finished visit, or one per month from `servicePlans.billMonths`,
which moves the plan's date on in the same transaction. They are settled by section 13's rules: once, up to the amount agreed, and
by pay link after a decline. A declined renewal opens one task; the plan goes on until a person pauses or ends it. A month whose
date falls in a pause isn't billed, and an ended plan has no more. Visits already finished are still charged.

**Plans a manager sets up** are unchanged, except that a monthly package is no longer priced as if its fee were each visit's. Its
month is drafted for the Owner on the plan's date. A package plan made before this keeps the visit price it was given: check those by
hand in Clients.

**Verified by** `convex/bookingPlans.test.ts` and in a browser `tests/booking/plans.e2e.ts`, against a stand-in for Stripe.

## 15. Credit, referrals and the finished booking

**Four things that are never each other.** A campaign says which link or ad brought somebody (`attribution`). A referral says who
sent them (`bookingSessions.referral`). A discount is an approved promotion in Services, with its dates and limits, and the engine
decides whether it takes anything off. Credit is money the company owes a customer (`customerCredits`). A code alone saves nothing:
a saving is shown only as a line of the price the server worked out.

**Credit** (`capabilities.credits`, `lib/booking/credit.ts`). The Owner gives it on a client's Billing tab, or a referral earns it.
Typing an email address never shows a balance. The page asks for a code, the answer is the same whether or not there is any credit,
and a code goes only to the address on the customer's own record. It works for ten minutes, for that booking, for five tries; only
its hash is kept, and the code is never in the stored message. Changing the email lets the credit go. Without a way to send email
credit isn't offered.

Credit comes off what is paid, not off the price: the price, its tax, the crew's pay and the revenue stay what they were. The
payment policy is worked out on what is left, and never leaves an amount the provider would refuse. A booking *reserves* what it
uses in the transaction that prices it, for two hours at a time and for as long as a payment is on its way, so two bookings can't
use the same dollar. It is *applied* once, as a credit on the booking's invoice (`invoiceCredits.customerCredit`), when the booking is
made, and *released* when the booking is left, becomes a request, or its invoice is voided or its credit reversed. Refunding a card
payment doesn't give credit back by itself: reverse the credit on the invoice for that. No total is stored; what is left is
always worked out from the credits and their uses.

**Referrals** (`capabilities.referrals`, `bookingSettings.referrals`, `lib/booking/referral.ts`). After a confirmed booking a customer can get a
public link: the booking page with `?ref=` and a random code that says nothing about them. It counts for somebody who has never had a
visit, not for the person it belongs to (by email, phone or home), and once for each new customer. The new customer's discount is a
promotion chosen by the Owner; with the form's own promotion, the larger one counts, never both. Whoever referred them earns
credit once their first visit is finished and reviewed, with nothing in dispute and not wholly refunded; a daily job settles what
had to wait. The reward is what was promised when the new customer booked. Because a discount for new customers is, by its nature,
absent for existing ones, starts and code tries are limited per visitor.

**The finished booking.** Confirmed, requested, payment on its way, details still needed and with the staff stay separate states. A
confirmed one shows its visits from the calendar itself, so a visit the office moved or cancelled is right here too; Google and
Outlook links and the `.ics` file, one event per visit, with only a title and the time; the invoice's own figures, with a pay link once the company asks for the rest;
the card kept for later and the way to stop it; and the agreement exactly as signed. Nothing but a confirmed visit gets a calendar
action. No second receipt is sent.

**Results** count requests, confirmed bookings and the visits in them apart, with two-visit offers and plans beside them, which kind of
offer was chosen, why a request was one, and times really held. Rows hold our own words and amounts, never a customer's details,
access notes, a code or a token, and tests are left out.

**Verified by** `convex/bookingCredit.test.ts` and in a browser `tests/booking/after.e2e.ts`.
