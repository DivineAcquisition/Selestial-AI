# In-app checkout and payment verification

State on December 20, 2026, on branch `claude/adoring-wozniak-5u83m7`. The baseline is `main` at `9df7e50` (the commit
named for the audit; nothing has landed on `main` since). **Nothing here is deployed.** Production billing, prices,
balances and subscriptions are unchanged. Every flow below ran only against the stand-in for Autumn
(`tests/fakeAutumn.ts`) and synthetic companies. See §7 for what that leaves unverified.

## 1. What an Owner saw before

Buying credits took three hops. From Usage ("Buy credits") or the low-credit notice ("Add credits"), the Owner was
sent to Settings → Plan & Usage → Billing → *Buy credits*. There they picked a pack, and an inline panel opened at the
top of the page, away from the pack they had clicked. Screenshots: `screenshots/checkout/before-*.png`.

Findings (code at `9df7e50`):

| # | Finding | Where | Effect |
|---|---|---|---|
| 1 | **Premature success.** `runIntent` set a top-up to `done` as soon as Autumn's attach answered without a `payment_url`, before any sync. The panel then said "Done." | `convex/billing.ts` runIntent, `IntentDialog` | "Done" could show while the invoice was unpaid and the credits not granted. |
| 2 | **Messaging "paid" was inferred from a missing payment page** (`paid: !payment_url`). | `runIntent` → `messagingFunds.purchaseAnswered` | Funds could be credited before Autumn's invoice was paid. |
| 3 | **Ambiguous invoice matching.** A paid invoice was matched to a purchase by plan id, time and minimum amount, oldest first. | `closePaidIntents` | Two identical packs bought close together could take each other's invoice. A late invoice could close the wrong purchase. |
| 4 | **Silent default-card change.** "Use a different card" opened `CardForm` with `makeDefault = true`. | `IntentDialog`, `card-form.tsx` | One purchase silently moved every future charge (renewals, messaging, automatic reloads) to the new card. |
| 5 | **Closing hid an unresolved purchase.** Closing called `dismissIntent`, and `pendingIntent` skips dismissed rows. | `IntentDialog`, `planAndUsage` | A charge still in progress disappeared from the page. |
| 6 | **Tax not confirmed.** The panel said "Any sales tax is added on the invoice"; the total shown might not be the amount charged. | `IntentDialog` | |
| 7 | **The method shown may not be the one charged.** The account card is Stripe's default method, else the best method listed, else a subscription's method. Autumn charges the customer's default. | `lib/billing/card.ts` | Low risk once a default exists; noted in §7. |

## 2. Transaction inventory

"Merchant" is Selestial's own Stripe account throughout: Autumn bills on it. Cleaner payouts and customer Stripe
Connect processing are outside this work. Card setup (a SetupIntent), the $1.00 card check and invoice retries are
separate events, **never sales**, and are not counted as purchases anywhere.

| Transaction | Entry point | Who | Billing source | Payment method | Final action | Payment evidence | Fulfillment evidence | Failure recovery | Here |
|---|---|---|---|---|---|---|---|---|---|
| Public signup, Recruiter start | `/pricing`, sign-up, Recruiter guided start | New Owner | Autumn attach `recruiter` / `recruiter_intro` / `recruiter_free` | Default card after the $1.00 check (released, never captured); Autumn's page when no card | Plan on Autumn | Autumn invoice paid (sync) | Plan on Autumn's record (`planObserved`) | Intent `failed` / `payment_needed`; unpaid-plan lock (`04-unpaid-plan.md`) | Fake only |
| Full plans (Launch, Operate) | Plan tab → Comparison | Owner | Autumn attach `essentials` / `operate` | As above | Plan on Autumn | As above | As above | As above | Fake only |
| Special offers (early-user Operate, Recruiter intro, founding partner) | Plan tab, offer notes | Owner | Autumn attach with the offer's plan; terms re-checked at confirm (`sameOffer`) | As above | Plan and discount | As above | As above | Re-preview when the offer changed | Fake only |
| Upgrades | Plan tab, team limits, agent paywalls | Owner | Autumn attach, prorated now | Default card; $1.00 check as today (unchanged) | New plan now | Invoice paid | Plan on Autumn's record | As above | Fake only |
| Renewal | None (automatic) | Autumn and Stripe | Stripe subscription | Subscription or default method | Next period | Invoice paid (webhook, sync) | Plan stays active | Stripe's retries; unpaid-plan lock; pay in Billing (`payInvoice`) | Not run |
| Scheduled downgrades | Plan tab | Owner | Autumn attach `plan_schedule: end_of_cycle` | Nothing charged now | Plan at renewal | None now | `scheduledPlan` on Autumn's record | Cancel the schedule | Fake only |
| Enterprise offers | Enterprise card | Owner | Autumn attach with the company's own plan | Default card | Enterprise plan | Invoice paid | Plan on Autumn's record | Offer re-checked at confirm | Fake only |
| **Manual AI credits** | **Usage, low-credit notice, Billing → Buy credits (this work)** | Owner | Autumn attach `credit_pack_*` with `metadata.selestial_order` | **Default method shown, with consent before a new default** | Credits on the balance | **Autumn invoice matched by order id, or Stripe invoice id, else uniquely** | **Purchased-credit grant grown by the pack since confirm** | Checking state, retries with one key, Open purchases list, support reference, staff incident on ambiguity | Fake only |
| Automatic AI credits | Usage → automatic top-ups (opt-in, authorization wording) | System, after the Owner's opt-in | Autumn attach `automatic: true` | Default card | Credits | Same as manual | Same as manual (baseline set at auto-confirm) | Off after failures; notices | Fake only |
| Manual messaging funds | Messaging tab → Add funds | Owner | Autumn attach `messaging_top_up` | Default card, consent before a new default | Messaging balance | **Invoice matched (no longer inferred)** | `messagingTopUps` row `paid`, then held messages released | `confirming` status until evidence | Fake only |
| Automatic messaging funds | Messaging tab (opt-in, authorization wording) | Autumn `billing_controls` | Autumn auto top-up | Default card | Messaging balance | Autumn's `billing.auto_topup_succeeded` webhook with the invoice | `messagingTopUps` row per invoice | Notice on failure | Unchanged, not run |
| Overdue invoices | Billing → invoices, payment warning | Owner | Stripe invoice (Autumn's) | Saved method, or bank step (3-D Secure) | Invoice paid | Stripe invoice `paid` | Account unlocks on sync | "Check payment status" only reads again | Unchanged, not run |
| Refunds | Staff › Finance (messaging), Stripe dashboard | Staff | Stripe refund | n/a | Funds taken back | Stripe refund webhook | Messaging clawback | Dispute handling | Messaging: unchanged. **Credit packs: no refund handling exists** (§7) |

Additional billable routes found: team-limit upgrade prompts and agent paywalls, which both start the same plan change,
and the Enterprise card. None of them sell credits.

## 3. The checkout

One experience is built from shared parts (`src/components/app/billing/checkout/`):

- `parts.tsx`: `OrderSummary` (label and amount rows, tabular figures), `PaymentMethodRow` (the method billing charges,
  with brand, last four and expiry; **Change** asks first: "A card you add here becomes the default for renewals, messaging
  funds, texting fees, automatic reloads and future purchases"), and `CheckoutStatus` (announced progress and outcome).
- `credit-checkout.tsx`: **Buy AI credits.** A 512px dialog on desktop and a full-height sheet on a phone, with
  safe-area padding and a labelled Close. Its sections, in order: title and "[Company] · One-time purchase"; the pack
  (editable until Pay); Available now; Selected pack; Estimated available after purchase; Subtotal; Tax (a number only
  when billing confirmed it, otherwise "Not calculated"); Total due today (USD); Payment method; **Pay $50.00**; "One-time
  purchase. Your plan stays the same." With no usable method, Stripe's Payment Element opens at once and Pay stays off.
- `provider.tsx`: one checkout for the workspace (mounted in `gate.tsx`). Usage, the low-credit notice and Billing open
  it in place. The purchase is kept in the address (`?checkout=<id>`), so a refresh, Back or a bank's redirect brings
  the same purchase back. A credit purchase still in progress is shown instead of starting another. **Open purchases**
  on Billing and Usage list every purchase where money may be moving, even after its dialog was closed.
- `IntentDialog` keeps its props. It hands credit purchases to the checkout, and its "Use a different card" now asks
  for consent first (messaging funds and plans too).

States (`convex/lib/billing/checkout.ts` `checkoutState`), and what the Owner reads:

| State | Shown | Evidence needed |
|---|---|---|
| preparing | "Getting your total…" | — |
| ready | Summary, method, **Pay [total]** | Autumn's preview |
| submitting | "Processing payment…" | Pay accepted by the server |
| bank_action | "Your bank needs confirmation", then pay in place or continue to the bank | Autumn asked for a payment step |
| checking | "Checking your payment. Please don't buy again." with the support reference `SEL-XXXXXXXX` | Outcome unknown, or two purchases could own one payment |
| paid_pending | "Payment received. Updating your credits…" | Autumn's invoice for **this** order, paid |
| fulfilled | "1,000 credits added", then the receipt | Paid invoice **and** the credits on Autumn's balance |
| failed | "Payment didn't go through" and Try again | Billing refused it; nothing charged |
| refunded | "Refunded" | Messaging ledger refunded |

The receipt shows credits added, the refreshed balance, the amount on the paid invoice, the method confirmed at Pay,
the date, the purchase reference, **Return to [Usage/Billing/your work]**, and **View paid invoice**. That button opens
the invoice in Billing (`?tab=billing&invoice=in_…`), or Stripe's hosted invoice when no id is known. There is no
"Download receipt": no real receipt URL is read today. Automatic reload is shown as off, and buying never turns it on.

## 4. One charge, verified

- **Consent is checked against the purchase.** Pay sends the total and the method key (`visa:4242`) shown. The server
  refuses a mismatch with "Nothing was charged". It also re-checks that the pack is still on sale, the plan is active
  and not free, and that the price is under 30 minutes old.
- **The total is asked for again at submission** (manual purchases, first attempt). A different amount, currency or
  tax returns the purchase to the Owner with the new total (`totalChanged`), before anything is sent. The approved
  pack price is compared before tax, so confirmed tax on top never refuses a pack.
- **One request, one key.** The attach carries `Idempotency-Key: intent:<id>` (unchanged) and now
  `metadata.selestial_order = <intent id>`. Per Autumn's docs, Autumn copies that metadata onto the invoice.
- **Matching** (`matchInvoices`): the order id on the invoice first, then the Stripe invoice id from the attach answer.
  An invoice tagged for one order is never given to another. Untagged invoices are matched only when exactly one
  purchase could own exactly one invoice. Otherwise the purchase is marked `reconcile: "ambiguous"`, stays "checking",
  records `billing.reconcile_ambiguous`, and raises a high-severity staff incident `purchase_reconcile_ambiguous`
  (Operations, `plan_payments` check). It is never guessed.
- **Fulfillment** (`allocateGrants`): the purchased-credit grant on Autumn's balance must have grown by the pack's size
  since it was confirmed (a per-purchase baseline), after packs confirmed earlier. Two identical packs with one grant
  visible show one added and one still updating.
- **Messaging funds** stay `confirming` until the invoice is matched. Only then is the funds row marked paid and held
  messages released.
- **Closing never hides money in motion.** Unresolved purchases are not dismissed. They stay in Open purchases and
  reopen on Billing.
- **Funnel** (`billing.checkout_*` events, once per purchase): opened, preview_ready, method_needed, submitted,
  bank_action, payment_verified, fulfilled, failed, recovered. Each carries kind, env (sandbox and live apart),
  automatic and origin. No amounts, card details or customer identifiers. A refund step is not emitted yet (§7).
- No agent action is restarted because credits arrived. Nothing here touches agent runs.

## 5. Changed paths

- `convex/lib/billing/checkout.ts` (new), `convex/lib/billing/checkout.test.ts` (new), `convex/billingCheckout.test.ts` (new)
- `convex/billing.ts`, `convex/lib/billing/{autumn,returns,schema}.ts`, `convex/messagingFunds.ts`,
  `convex/lib/messagingBilling/{schema,wording}.ts`, `convex/lib/operations/{catalog,detectors}.ts`
- `src/components/app/billing/checkout/{format.ts,parts.tsx,credit-checkout.tsx,provider.tsx}` (new)
- `src/components/app/settings/billing.tsx`, `src/components/app/billing/{usage,credits-notice,workspace}.tsx`, `src/components/app/gate.tsx`
- `tests/fakeAutumn.ts` (invoice metadata and Stripe ids, tax, deferred settlement), `tests/interaction/*`, `tests/visual/*`
- Stripe-native checkout (§8): `convex/lib/billing/checkoutForm.ts`, `convex/billingCheckoutForm.ts` and its test (new),
  `convex/lib/finance/stripe.ts` (read a Checkout Session), `convex/lib/keyHealth.ts`, `checkout/session-form.tsx` (new),
  `billing/{card-form,pay-invoice,hosted-card}.tsx`, `tests/fakeStripe.ts`, `tests/visual/mocks/stripe-{checkout,pure}.ts*` (new)
- `card-form.tsx` and `pay-invoice.tsx` import `@stripe/stripe-js/pure`. Every app page now imports the checkout, and
  the main entry would load Stripe.js on import. Stripe.js now loads when a payment form is shown.

Schema changes are additive and optional: new optional fields on `billingIntents` and invoices, the index
`by_reconcile`, the purchase fields `payInForm` and `form`, and a new messaging status `confirming`. No migration is needed.

## 6. Tests

| Check | Result |
|---|---|
| `convex/lib/billing/checkout.test.ts`: states, matching, grant allocation | 16 passed |
| `convex/billingCheckoutForm.test.ts`: Stripe's embedded form for Autumn's Checkout Session (§8) | 7 passed |
| `convex/keyHealth.test.ts`: Stripe's keys and Autumn's key in different modes | passed |
| `convex/billingCheckout.test.ts`: happy path with order metadata; **premature success**; stale total or method refused; tax change at submission; pack switch; **ambiguous matching** with staff incident; tagged twins matched; **messaging not inferred**; cross-company | 10 passed |
| `convex/billing.test.ts`, `messagingBilling.test.ts`, `billingAllowance.test.ts`, `reliabilityChecks.test.ts` | passed |
| Full Vitest suite | 680 files, 5,838 passed, 25 skipped (same skips as `main`) |
| Browser (`tests/interaction/run.mjs`): dialog named and described, Tab stays inside, **no card call before consent**, Pay sends the total and method shown, Escape closes; 320×640 full-screen sheet, no sideways scroll, reduced motion, keyboard pack choice | 2 passed; full browser run 89 of 89 |
| Browser: no card on file with the embedded form available. The Payment method region names Stripe's form and the new default; Continue sends `payInForm` with the total and method shown; "Save a card first instead" opens the card form, and Pay waits for it | passed |
| Visual (`VISUAL_SIZES=all tests/visual/app.mjs checkout-`): every state including the embedded form, light and dark, twelve widths 320–2560 | no overflow, no page error |
| `npm run lint`, `npm run typecheck`, `npm run build` (local, deploy keys unset) | 0 errors (15 warnings, all in files not changed here), clean, built |

One unrelated browser check ("builder canvas: a phone gets the Outline…") counted the hidden, lazily loaded canvas and
so raced its chunk; this branch's new imports changed the test bundle's chunking and exposed it. It now checks that no
canvas is *shown*, which is what it asserts in words.

Screenshots: `screenshots/checkout/before-*.png` (the old inline panel and notice) and `after-*.png` (the dialog and
sheet in each state, 1440, 768, 390 and 320 wide, and dark). All use made-up companies and the synthetic test card 4242. The invoice id is redacted.

## 7. Not verified

- **Stripe's embedded form (§8)**: `redirect_mode: "elements"` on Autumn API 2.6.0, the real Payment Element for the
  session, and `checkout.confirm` with a bank step were not run. The form screenshots use a labelled stand-in.
- **No Autumn sandbox or Stripe test keys exist in this environment.** Nothing ran against Autumn or Stripe test mode.
  There is no sandbox evidence: no real invoice, PaymentIntent or webhook was observed.
- **Autumn echoing attach `metadata` on the invoice**, and the attach answer's `invoice.stripe_id`, are from Autumn's
  documentation, not observed. Selestial pins API `2.6.0`; the docs describe `2.8.0`. If 2.6.0 doesn't echo them,
  matching falls back to the unique rule, and identical concurrent packs go to support instead of being guessed.
- **Units of the attach answer's `invoice.total`** (cents per one page of the docs, dollars elsewhere): not relied on.
- **Tax**: `preview_attach.tax` is read only when `status: "complete"`. Whether Stripe Tax is on for this account, and
  whether Autumn's `total` includes tax, is not known. Until it is, the dialog says "Not calculated".
- **The method charged**: Autumn charges the customer's default method. The method shown is Selestial's best reading of
  it (finding 7). `payment_method_id` on attach (charge a chosen card without changing the default) is documented but
  unverified on 2.6.0, so it is not used. A new card therefore becomes the default, with consent.
- **"Payment method" on the receipt** is the method on file when the Owner confirmed. It is not read from the Stripe charge.
- **Credit-pack refunds**: no handler takes credits back or marks a credit purchase refunded. The `refunded` state
  is reached only by messaging funds. No refund funnel event is emitted.
- **Rollover**: an intent attached before deploy and retried after it is resent under the same Idempotency-Key with a
  body that now has `metadata`. Autumn may answer 409 (handled as a replay).

## 8. Stripe-native checkout

Every payment form in the checkout is Stripe's own: Stripe.js with the publishable key the server hands out, the
Payment Element, and Stripe's customer portal. Autumn stays the billing authority. Selestial never creates a Checkout
Session, PaymentIntent or invoice for a purchase, so there is one session, one invoice and one charge.

| Requirement | How it is met | Where |
|---|---|---|
| Payment Element shown automatically when there is no valid method | With no card on file, the checkout opens Stripe's Payment Element at once: the card form (a SetupIntent on Autumn's Stripe customer) by default, or Stripe's embedded Checkout form where that is switched on (below). Pay is not offered without one. | `checkout/parts.tsx` `PaymentMethodRow`, `checkout/session-form.tsx` |
| A new payment method can be entered in every applicable checkout | "Change" on the method row opens the Payment Element after the Owner agrees that the new card becomes the default (credit packs, plan changes, messaging funds, "Use a different card" on a payment that needs action). | `parts.tsx`, `settings/billing.tsx` |
| Embedded Stripe Checkout Sessions, where Autumn supports them | Autumn's attach takes `redirect_mode: "elements"`: Autumn creates the Checkout Session itself and returns its `client_secret` in place of a hosted link. The checkout mounts Stripe's Checkout Elements (`CheckoutElementsProvider` and `PaymentElement`) for that session. It is used for a credit pack with no card on file. A returning customer is charged to the saved card, with no form. | `convex/lib/billing/checkoutForm.ts`, `convex/billingCheckoutForm.ts`, `billing.ts` `runIntent` |
| "Manage billing in Stripe" | A link in the checkout and the button under Billing open Stripe's customer portal through Autumn (`billing.open_customer_portal`). The portal shows only the controls configured for it in Stripe. Selestial adds none. | `parts.tsx` `ManageBillingLink`, `settings/billing.tsx` |
| Saved-card purchasing for returning customers | Unchanged. A card on file is charged by Autumn with one click. The embedded form is refused for a customer who has a card, so a returning customer never re-enters it. | `confirmIntent` (`payInForm` check) |
| Bank authentication and payment recovery | Autumn's own invoice is confirmed in place with Stripe.js `handleNextAction` (3-D Secure) or on Stripe's hosted invoice page. In the embedded form, Stripe asks the bank itself. A declined card is reported in words, and the Owner can change it and pay again in the same form, or retry the purchase from "Payment didn't go through". | `pay-invoice.tsx`, `session-form.tsx`, `credit-checkout.tsx` |
| Publishable and backend keys in the same Stripe environment | A publishable key is handed out only if its mode matches the secret key's (`stripeConfig`). In-app forms need Stripe's mode to match Autumn's (`cardReadable`). Key health now also warns when Stripe's keys and Autumn's key differ in mode. The embedded form needs all three to be the sandbox's. | `lib/finance/stripe.ts`, `lib/billing/card.ts`, `lib/keyHealth.ts`, `checkoutForm.ts` |
| No duplicate charges, invoices or subscriptions | One attach per purchase under `Idempotency-Key: intent:<id>`. The form is Autumn's session, never a second one. An open form is an open purchase, so a second click shows it instead of buying again. Paid is read from Stripe's session (complete and paid, for this customer and this mode) and then from Autumn's invoice. The browser's word is never used. | `billingCheckoutForm.ts` `check` |

### The embedded form, step by step

1. No card on file, and the form is available: the checkout says the card will be entered in Stripe's secure form and
   saved as the default (there is no earlier default to change). "Save a card first instead" keeps the card form.
2. "Continue to payment" confirms the total and method shown (`confirmIntent` with `payInForm`). The server re-checks
   eligibility, the approved pack price and the total before it sends one attach with `redirect_mode: "elements"`.
3. Autumn answers with the session's client secret. It is stored on the purchase and handed only to its Owner's
   checkout while the session is open (23 hours, under Stripe's 24). It is cleared as soon as Stripe answers, and never
   written to events or logs.
4. The Owner pays in Stripe's form (`checkout.confirm`). The browser then only asks the server to check:
   `billingCheckoutForm.check` reads `GET /v1/checkout/sessions/:id` every 15 seconds for up to 10 minutes, and once more when
   Stripe would expire it. A complete, paid session for this customer moves the purchase to "Checking payment". The
   credits are "added" only after Autumn's paid invoice and the grant are read back, as for every purchase. An expired
   session ends it with "Nothing was charged". A session for another customer or the other mode is withdrawn
   (`billing.checkout_form_mismatch`) and is never treated as paid.

**Switch:** `BILLING_CHECKOUT_FORM=sandbox` on a sandbox backend (Autumn `am_sk_test_`, Stripe `sk_test_`/`pk_test_`).
It is ignored with any live key. It is off by default, so the default experience (card form, then a one-click charge)
does not change.

### Limits, and the Stripe-native alternative used

- **Autumn API version.** Autumn documents `redirect_mode: "elements"` and `client_secret` for the current API. Selestial
  pins `2.6.0`. If 2.6.0 ignores the mode, Autumn returns its hosted link as before, and the checkout shows "Continue to
  confirm with your bank" (Stripe-hosted Checkout made by Autumn). Nothing is charged twice either way. This is why
  the switch is sandbox-only until a sandbox run proves the answer.
- **Fully embedded Checkout (`ui_mode: embedded`)** is not offered by Autumn. Autumn documents no `ui_mode` pass-through, and
  a Selestial-made session would be a second chargeable object. Stripe's Checkout Elements (custom UI) on Autumn's own
  session is the supported embedded path.
- **Autumn's `setup_payment`** can also return an Elements client secret. Selestial keeps its existing SetupIntent card form,
  which already uses the Payment Element and makes the card the default only after Stripe confirms it.
- **The customer portal** is Stripe-hosted (a redirect), as Autumn provides it. Which subscription controls it shows
  (cancel, switch plan, update card) is configured in Stripe's portal settings. That configuration was not read or changed.
- **3-D Secure on a saved-card charge** comes back from Autumn as `required_action` with a hosted invoice link that
  expires after about 10 minutes. The in-place `handleNextAction` path is used when Stripe's invoice can be read with
  the platform key, and the hosted link otherwise.

### Evidence

Screenshots: `after-form-choice-{desktop,mobile}.png` (no card, form available), `after-form-{desktop,mobile,320,dark-desktop}.png`
(the form open), and every other `after-*` state with the "Manage billing in Stripe" link. **In the form screenshots,
Stripe's Payment Element is a labelled stand-in** (`tests/visual/mocks/stripe-checkout.tsx`). Stripe draws that frame
only with a real sandbox publishable key and an open session, and neither exists in this environment.

Sandbox transaction evidence: **none yet.** The Stripe account connected to this workspace (live and test mode) was
listed, read-only. No Autumn sandbox key exists here, so no purchase could go through Autumn. Creating test objects
directly in Stripe would not prove the Selestial flow, so nothing was created. Backend behaviour is covered against
the stand-ins (`convex/billingCheckoutForm.test.ts`, 7 tests: the Elements attach and form hand-out, fulfilment only
after Autumn's paid invoice, **an open session never reported as paid**, expiry with nothing charged, a session that
isn't this purchase's, a returning customer kept on the saved card, and the switch and key-mode checks).

To produce sandbox evidence, on a sandbox backend with Autumn's sandbox key, Stripe test keys and
`BILLING_CHECKOUT_FORM=sandbox`: buy a pack with no card using 4242 4242 4242 4242; again with 4000 0025 0000 3155 (bank
step); once with 4000 0000 0000 9995 (declined, then a good card in the same form); then a returning purchase with the saved
card. Record the redacted session, invoice and `billing.checkout_*` events for each.

## 9. Rollout and rollback

Stop before production. After review:

1. Merge with `BILLING_TOP_UP_PACKS` unchanged. The checkout sells only packs already switched on.
2. On the sandbox backend with Autumn's sandbox and Stripe test mode: buy each pack with test card 4242, then
   4000 0025 0000 3155 (bank step) and 4000 0000 0000 9995 (declined). Confirm the invoice carries
   `metadata.selestial_order`, and that the dialog moves preparing → submitting → paid → fulfilled only after the
   invoice and the grant. Capture redacted evidence.
3. Turn on `BILLING_CHECKOUT_FORM=sandbox` there and run the §8 evidence script. If Autumn 2.6.0 answers with a
   hosted link instead of a client secret, leave it off until the API version is raised and reviewed.
4. Watch `billing.checkout_*` and `billing.reconcile_ambiguous` for a week before any live switch. The embedded form
   stays sandbox-only in code. Using it live is a separate change and review.

Rollback: revert the code but **keep the schema additions** (`convex/lib/billing/schema.ts`,
`convex/lib/messagingBilling/schema.ts`). Convex refuses a schema that existing rows no longer match. Once a purchase
has written `paidAt`, `origin` or a `confirming` messaging row, reverting the schema too would fail the deploy. Older
code ignores the optional fields. A `confirming` messaging row left behind becomes `paid` at the next sync that matches
its invoice; check for any that stay `confirming` after a rollback. No data migration is needed in either direction.

## 10. Production fix: purchases stuck at "Checking payment", and the portal link

**What Owners saw after the release.** Open purchases (credit packs and messaging funds) stayed at "Checking
payment" with a support reference, and "Manage billing in Stripe" opened a Stripe page that did not look like
Selestial's own billing portal.

**Why purchases stayed at "Checking payment".** A purchase is called paid only when Autumn's own paid invoice for it
is read back (§4). That evidence never arrived:

- The sync read invoices from Autumn's customer record (`customers.get_or_create`). Autumn includes invoices there
  only when asked for (`expand: ["invoices"]`), and it never was. With no invoices to match, no purchase could ever
  be confirmed. Before this release that went unnoticed, because "done" was shown as done without evidence.
- Only Autumn's invoice list (`invoices.list`) carries the attach `metadata`, the order id the exact match uses.
- Purchases were matched only for 24 hours, but Billing lists open purchases for 7 days. A purchase whose invoice
  appeared after a day stayed open for the rest of the week.
- After the purchase there was one read of Autumn's record. Autumn writes the invoice only after Stripe reports the
  payment, which can come later than that read.

**The fix.**

| Change | Where |
|---|---|
| The sync reads Autumn's invoice list (with order ids) and asks the record for its invoices as a fallback | `convex/lib/billing/reserve.ts`, `convex/lib/billing/autumn.ts` |
| Purchases are matched for as long as they are listed (7 days) | `convex/billing.ts` (`OPEN_PURCHASE_WINDOW`) |
| After a purchase is sent, Autumn's record is read again at 1, 3, 10, 30 and 120 minutes, until it is confirmed. These are reads only, and nothing is sent again. | `convex/billing.ts` (`checkPurchase`) |
| Open purchases read billing again when shown, and offer "Check again" for packs and messaging funds alike | `src/components/app/billing/checkout/provider.tsx` |

None of these changes infers payment. A purchase with no matching paid invoice stays "Checking payment" and keeps
its support reference. The purchases already stuck close at the next sync once their invoices are read. Opening
Billing is enough to trigger that sync.

**The portal.** The link went to whatever page Autumn's `billing.open_customer_portal` returned. It now opens Stripe's
customer billing portal directly. The session is created on Selestial's own Stripe account for the company's verified
Stripe customer (`POST /v1/billing_portal/sessions`, the same customer the card on file is read from), with the secret
key whose mode matches the billing environment. Only a `https://billing.stripe.com/` link is followed.

Autumn's portal stays as the fallback in three cases: the Stripe customer isn't known yet, the keys are for the other
mode, or Stripe refuses. The usual refusal is that no portal configuration has been saved for that mode.
`STRIPE_PORTAL_CONFIGURATION` (optional, `bpc_…`) names a configuration made in Stripe's dashboard, and both routes
use it.

What the portal looks like comes from Stripe's own settings on Selestial's account:

- Dashboard → Settings → Billing → Customer portal (the features offered).
- Settings → Business → Branding (the name, icon and colours).

Tests: `convex/billingOpenPurchases.test.ts`. They use stand-ins that answer as the real APIs do: the record has
invoices only on `expand`, and only the list carries metadata. No sandbox transaction has been run.
