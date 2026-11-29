# Meta conversion tracking: ad click to first paid subscription

Selestial's own advertising measurement for its Facebook and Instagram ads. It covers the path from an ad
click, through sign-up and checkout, to the company's first successful subscription payment. It is not a
feature for customers.

Meta's documentation was read on November 29, 2026. The current Graph API version is v27.0 (introduced
November 4, 2026). The facts this design relies on are in `convex/lib/meta/capi.ts`.

## The event contract

| Event | Where it fires | Channel | When exactly | Uniqueness (event id) |
|---|---|---|---|---|
| `PageView` | Public marketing pages on the consent allow-list | Pixel (browser) | Once per page path per page load. A re-render or a query-string change does not count. | Browser only. Meta deduplication is not needed. |
| `ViewContent` | `/recruiter` (product `recruiter`), `/founding` and the access host (product `platform`) | Pixel (browser) | Once per page load | Browser only |
| `CompleteRegistration` | `companies.create` | Conversions API (server) | A new company is created by its Owner, for that person's first company only | `registration_<companyId>` |
| `InitiateCheckout` | `billing.intentAnswered` | Conversions API (server) | Autumn returned a real payment page for a plan purchase, and the company has not paid before | `checkout_<billingIntentId>` |
| `Purchase` | `/webhooks/stripe-billing` → `acquisition.invoicePaid` | Conversions API (server) | The company's first successful, non-zero plan payment, verified as described below | `purchase_<revenueEventId>` |
| RecruiterActivated | event log: `hiring_need.public_apply_on` | Internal only, never sent to Meta | First time a company whose plan includes Recruiter opens a role for applications | `acquisitionJourneys.recruiterActivatedAt` |

**Why sign-up, checkout and purchase are server-only.** All three happen inside the signed-in workspace
(app.selestial.io). The workspace never runs third-party trackers, and that rule predates this work.
Because no browser copy exists for these events, Meta has nothing to deduplicate. Each event id is still
fixed when its row is made, so a browser copy could be added later without double counting.

**Purchase is never sent for:**

- clicking a purchase button (that only starts a preview);
- visiting the billing page after checkout;
- creating an account;
- a trial or a $0 invoice;
- a failed, pending or open invoice;
- a subscription record alone;
- anything a browser says.

**Uniqueness.**

- **Registration:** one per sign-in identity. A second company made by the same person does not count. People who join through an invitation never count.
- **Purchase:** one per company, ever. A company that cancels and comes back is not a new customer. Neither is a company that moves from Recruiter to the full platform.

## How a first payment is verified

1. Stripe sends `invoice.paid` for Selestial's own account to `/webhooks/stripe-billing`. The signature is
   checked with `STRIPE_BILLING_WEBHOOK_SECRET`. An unsigned or wrongly signed event is refused.
2. The invoice is read back from Stripe (`GET /v1/invoices/:id`). Its status must be `paid` and
   `amount_paid` must be above 0. Whatever the event claims, Stripe's own record wins.
3. The company comes from the Autumn customer id that Autumn put on the invoice or on the Stripe customer.
   That id is checked against Selestial's own billing record.
4. Autumn's record is refreshed, so the product is the plan that was just bought:
   - `recruiter` and `recruiter_intro` count as Recruiter;
   - `operate`, `operate_early` and `expand` count as the full platform.
5. If Autumn hasn't caught up, the check runs again after 1, 5, 15 and 60 minutes. Events that arrive out of
   order are handled this way.
6. The invoice is a first payment only when **both** of these hold:
   - the company has no earlier `first_payment`;
   - Autumn's invoice list shows no earlier paid plan invoice. This covers companies that paid before these records existed.
7. It is recorded once per invoice (`revenueEvents`, unique per environment and invoice). Repeated and
   duplicate deliveries change nothing.

**Value.** The value is `amount_paid` minus the invoice's tax, in the invoice's currency. Discounts and
introductory prices are therefore reported as what was actually paid. For example:

- the $29 introductory Recruiter month reports $29;
- standard Recruiter reports $39;
- a full-platform plan reports what was charged.

**Tax.** Tax is excluded, because it is not Selestial's revenue. Nothing projected or annualized is ever
sent.

## Other billing activity (internal only)

`revenueEvents.kind` takes these values:

- `first_payment`: the only kind sent to Meta.
- `renewal`
- `upgrade`: a Recruiter company moving to the full platform. This is expansion of a customer already acquired.
- `plan_change`
- `credit_purchase`
- `messaging_purchase`
- `refund`: kept against the payment it refunds. Partial refunds are counted once each, never as a negative purchase.
- `cancellation`: recorded when Autumn shows the plan has ended.

## Attribution

**Accepted parameters:** `utm_source`, `utm_medium`, `utm_campaign`, `utm_id`, `utm_term`, `utm_content`,
`placement` and `fbclid`. All are checked as untrusted (`convex/lib/attribution/model.ts`):

- each value is bounded in length;
- only printable characters are kept;
- anything that looks like an email or phone number is dropped;
- Meta placeholders that were never filled in are dropped.

**Ad URL convention.** This matches the parser:

```
utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign=selestial_recruiter_39&utm_id={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}&placement={{placement}}
```

**Where it is kept.** A first-party cookie, `selestial_attr`, on `.selestial.io`, so the public site and the
workspace read the same record:

- it lasts 90 days;
- it is set with `SameSite=Lax; Secure`;
- it is written only on allow-listed public pages;
- it is written only while the visitor's choice allows analytics or advertising;
- it is removed when both are off;
- `fbclid` is kept only while advertising is allowed.

The first campaign visit is kept forever. The latest is replaced only by another campaign visit, so a direct
visit never erases the source.

**Carried into the backend.**

- At sign-up, as the `journey` argument of `companies.create`, into `acquisitionJourneys`.
- At checkout, through `acquisition.noteJourney`, called when the Owner confirms a plan purchase. Support staff acting in a company never update it.
- At the first payment, copied into `revenueEvents.first` and `revenueEvents.last`, so later visits cannot rewrite it.

**The advertising choice travels with the record.** The consent cookie lives on www only, and the workspace
cannot read it. So the cookie notes the choice and its time, and the backend sends a server event only when
the newest choice it has says advertising was allowed. The choice is checked again at the moment of sending:
a later "no" wins, and Meta's ids are cleared.

## What Meta receives

Every server event carries:

- the event name and id;
- the original time of the event (a retry never changes it);
- `action_source: "website"`;
- the Selestial page as a path only, never a query string;
- `em`: the Owner's email, trimmed, lowercased and SHA-256 hashed. It is checked against Meta's published example;
- `external_id`: SHA-256 of `selestial:company:<id>`;
- `fbp` and `fbc`: Meta's own browser cookies, or `fbc` built from a real `fbclid` (`fb.1.<first seen ms>.<fbclid>`). They are never invented, never hashed, and present only under an advertising choice;
- `client_user_agent`: from the Owner's own browser at sign-up or checkout. It is never the webhook sender's;
- for a purchase only: `value`, `currency`, and `content_ids` naming the product (`recruiter` or `platform`).

No IP address is sent, because the Convex mutation never sees the browser's.

**Never sent:**

- applicant, cleaner, customer or employee data;
- application answers, screening findings or hiring decisions;
- inbox contents, documents or chat messages;
- meeting links, credentials;
- tokenized URLs;
- company names.

**Pixel settings.**

- The Pixel loads only on allow-listed public pages (`src/lib/consent/pages.ts`). That list now includes
  `/recruiter`, `/agents`, `/agents/*` and `/integrations`.
- It never loads on applicant forms, `/c`, `/b`, `/n`, sign-in, invitations, `/app` or `/staff`.
- It never loads on any address carrying a token, handoff, claim, email or phone parameter.
- The Pixel runs in manual-only mode (`fbq('set','autoConfig',false,…)`). It does not collect button clicks
  or page metadata.

## Delivery (`convex/metaConversions.ts`, table `metaEvents`)

- **Outbox.** A row is written in the same transaction as the business fact, then sent in the background.
  A Meta failure never fails, delays or repeats a checkout, a payment or access.
- **Retries.** Retryable failures are retried after 1 min, 5 min, 30 min, 2 h and 6 h, with the same event
  id and time. Retryable means network errors, 429, 5xx, and Meta's transient codes.
- **Permanent failures.** A refusal from Meta (for example code 100, or 190 for a bad token) fails at once.
- **Too old.** An event more than 7 days old is settled as failed without being sent. Meta rejects a whole
  request if any event in it is that old.
- **Sweep.** A cron runs every 10 minutes. It resumes interrupted sends, runs due retries, and releases held
  rows once delivery is switched on.

**States:** `pending`, `sending`, `accepted`, `retry`, `failed`, `held`, `suppressed_consent` and
`suppressed_duplicate`. "Accepted" means Meta answered `events_received`. It does not mean Meta matched the
event to a person or credited an ad.

**Diagnostics.** These keep a sanitized message with no token, email or hash, plus Meta's HTTP status and
trace id. The payload itself is never stored: it is rebuilt from `acquisitionJourneys` at send time.

## Staff › Tracking (`/staff/tracking`, admins only)

**Delivery state:**

- on or off, and why;
- whether the dataset id is set;
- whether the token is set (its value is never shown);
- test mode;
- the last accepted event;
- counts of pending, held, failed and suppressed events.

**Recent events:** event, product, actual value and currency, state, tries, sanitized error, and whether a
browser copy exists. "Send again" is offered only for failures that weren't Meta refusing the event, and only
within 7 days.

**Acquisition report**, from `revenueEvents`:

- new paying companies;
- first-payment revenue;
- Recruiter and full-platform first purchases;
- upgrades;
- activated Recruiter customers;
- refunds, cancellations and renewals;
- first-touch campaign breakdown, with unattributed companies counted honestly.

The report has no CAC or ROAS, because ad spend isn't connected. The labels are Selestial's UTM records, not
Meta's attribution.

## Settings

| Variable | Where | Secret | Purpose |
|---|---|---|---|
| `META_PIXEL_ID` | **Convex** (production `stoic-gazelle-731`; test `terrific-avocet-835` for testing) | No | The dataset (Pixel) id the Conversions API sends to |
| `META_CONVERSIONS_API_ACCESS_TOKEN` | **Convex only** | **Yes** | The system-user token for the Conversions API. Never in Vercel, never `NEXT_PUBLIC_`. |
| `META_CONVERSIONS_API_ENABLED` | **Convex** | No | `1` switches delivery on. Anything else holds events. |
| `META_GRAPH_API_VERSION` | **Convex**, optional | No | Defaults to `v27.0` |
| `META_TEST_EVENT_CODE` | **Convex**, testing only | No | Sends with Meta's Test Events code. **Required on any non-production backend**: without it nothing is sent from there. Remove it on production for normal delivery. |
| `NEXT_PUBLIC_META_PIXEL_ID` | **Vercel** (Production) | No | Loads the browser Pixel on allowed pages, under an advertising choice. The same id as `META_PIXEL_ID`. |
| `NEXT_PUBLIC_ATTRIBUTION_COOKIE` | **Vercel** (Production) | No | `1` writes `selestial_attr`. Turn on only after the cookie page lists it (below). |

Setting a variable on Vercel does not make it available on Convex, or the other way round. Each one goes
where the table says.

**The access token shared earlier in chat must not be used.** Revoke it in Meta Business Settings. Then
generate a new system-user token and enter it directly in the Convex dashboard: Settings › Environment
Variables on `stoic-gazelle-731`. It is never typed into chat, code, docs or logs.

## Before switching on (owner)

1. **Cookies and Tracking page.** Publish a new version (Staff › Trust) that adds this row:
   "Campaign attribution · Selestial · Analytics or Advertising · `selestial_attr`, kept for 90 days ·
   Remembers which campaign brought you here so we know which ads lead to customers; the ad click id is kept
   only if you allow advertising."
   Also add one line: "When you allow advertising and then sign up or subscribe, we also tell Meta about that
   from our servers, using a hashed email address and Meta's own cookies."
   The privacy notice may need the same sentence (counsel).
2. **Meta Events Manager**, on the dataset:
   - turn **off** Automatic advanced matching;
   - turn **off** automatic event setup (Event Setup Tool) and any "track button clicks" or "track URL" events;
   - verify the domain `selestial.io`;
   - under Aggregated Event Measurement or event priority, put `Purchase` first.
3. **Vercel (Production):**
   - `NEXT_PUBLIC_META_PIXEL_ID=<dataset id>`;
   - after step 1, `NEXT_PUBLIC_ATTRIBUTION_COOKIE=1`;
   - redeploy.
4. **Convex test backend (`terrific-avocet-835`):** set `META_PIXEL_ID`, `META_CONVERSIONS_API_ACCESS_TOKEN`,
   `META_CONVERSIONS_API_ENABLED=1` and `META_TEST_EVENT_CODE` (from Events Manager › Test Events). Then run
   the checks below.
5. **Convex production (`stoic-gazelle-731`):** set `META_PIXEL_ID`, `META_CONVERSIONS_API_ACCESS_TOKEN` and
   `META_CONVERSIONS_API_ENABLED=1`, with no test code.
6. **Stripe** (Selestial's account, the `/webhooks/stripe-billing` endpoint): make sure `invoice.paid` and
   `charge.refunded` are among its events. They already drive unpaid-plan handling and refunds.

**Campaign event.** Optimize the Sales campaign for **Purchase**. It fires only for a company's first
successful subscription payment.

## Testing

Meta's warning: events sent with `test_event_code` are still processed and counted in Events Manager. So test
from the test backend with Stripe test mode and Autumn's sandbox. Never send fabricated purchases to the
production dataset, and never make live charges.

**Automated (`convex/acquisition.test.ts`, `convex/lib/attribution/model.test.ts`,
`src/lib/meta/pixel.test.ts`):**

- one registration per new Owner;
- no registration for a second company or an invited member;
- consent suppression, and a later "no" wins;
- InitiateCheckout only when a payment page opens;
- an abandoned checkout is not a purchase;
- the $29, $39 and full-platform values are right, and tax is excluded;
- repeated webhooks do not duplicate;
- a forged signature is refused;
- Stripe's record overrides the event;
- failed and $0 invoices are not purchases;
- Autumn arriving late is handled;
- earlier customers are not counted again;
- renewal, upgrade and top-up stay separate;
- refunds and cancellations are recorded;
- delivery works with no browser open;
- a Meta outage is retried with the same id and time, and access and revenue are unaffected;
- a permanent refusal is not retried;
- an event older than 7 days is never sent;
- held while switched off;
- Recruiter activation is not sent;
- the staff views are for admins only and never show the token;
- exactly the expected payload fields, with no raw email;
- Meta's example email hash matches;
- attribution: first, latest and direct visits behave as described;
- the allow-list blocks applicant, token, workspace and staff pages.

**With Meta Test Events (owner, after step 4):**

1. Open `https://<test site>/recruiter?utm_source=fb&utm_medium=paid_social&utm_campaign=test&fbclid=TESTCLICK123` and allow advertising.
2. Check that Test Events shows `PageView` and `ViewContent`.
3. Sign up and confirm `CompleteRegistration` (server).
4. Open checkout and confirm `InitiateCheckout`.
5. Pay with Stripe's test card `4242 4242 4242 4242` and confirm `Purchase` with value 29 or 39 USD.
6. Retry with advertising declined and confirm nothing reaches Test Events. Staff › Tracking shows "Suppressed: consent".
