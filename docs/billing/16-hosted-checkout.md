# Hosted checkout: paying on the provider's own page

State on December 23, 2026, from `main` at `01a1d77` (also what production serves: the live Vercel deployment is that
commit, and Convex is deployed in the same build). **Update, December 24, 2026:** merged and deployed, and
at the Owner's instruction `BILLING_HOSTED_CHECKOUT` is set in production for all five kinds, before the sandbox run in §9.
The first real purchases are therefore the first evidence: watch §10's numbers. The rest of this report is as written
before that; with the flag unset, every purchase is sent exactly as it was before this work.

**What is proven and what isn't.** Everything below ran against stand-ins for Autumn and Stripe
(`tests/fakeAutumn.ts`, `tests/fakeStripe.ts`). No Autumn sandbox key or Stripe test key exists in the environment this
was built in, so **no real hosted page has been opened**. §8 lists what is missing, and §9 the run that would prove it.
Hosted checkout must not be switched on in production before that run.

## 1. How a purchase moves

There is one choke point on the server (`convex/billing.ts`: `startIntent` → `confirmIntent` → `runIntent`) and one in the
interface (`IntentDialog`, `CreditCheckout`). Plan & Usage, setup, Recruiter start, founding links, team limits, locked
agents, low-credit notices and messaging all go through both, so the route is decided there and nowhere else.

| Owner action | Provider call before | When money moves before | With the flag on | Destination | Proof it worked | Returns to |
|---|---|---|---|---|---|---|
| First paid plan (`first_plan`) | $1.00 check, then `billing.attach` `if_required` | On Confirm: the saved card is charged, no page | Card page if there is no card → $1.00 check → `attach` `always` | Stripe Checkout (setup), then Autumn Checkout | Autumn's paid invoice for the order **and** the exact plan on its record | Plan tab, or setup |
| Paid Recruiter start (`recruiter_start`) | Strict $1.00 check, then as above | As above | As above, its own switch | As above | As above | `/app/recruiter-start` |
| Upgrade, Enterprise over a paid plan (`upgrade`) | $1.00 check, `attach` prorated now | As above | `attach` `always`, same subscription | Autumn Checkout | As above | Plan tab |
| AI credit pack (`credits`) | `attach` `if_required` | On Pay | `attach` `always` | Autumn Checkout, or Stripe Checkout with no card | Paid invoice for the order **and** the grant | Usage or Billing |
| Messaging funds (`messaging`) | `attach` `if_required` | On Pay | `attach` `always` | As above | Paid invoice for the order, then the ledger row | Messaging tab (was: Plan tab) |
| Move to a smaller plan, cancel, undo | `attach` `end_of_cycle`, `billing.update` | Not now | Unchanged | None | Autumn's schedule | Plan tab |
| Recruiter Free, Founding Partner grant | Card check, `attach` | Never | Unchanged | None | Plan on Autumn's record | As before |
| Automatic top-ups, renewals, offer moves | Background | As agreed | Unchanged | None | Webhooks, sync | None |
| Card, portal, invoices | Stripe's portal, hosted invoice | n/a | Unchanged | Stripe | Stripe | Billing |

Only an Owner can start or confirm any of these. Membership, company, billing customer, plan and price are read on the
server for every call; the browser sends an id and the total it was showing.

Two kinds of trial wording in the brief no longer apply: every free trial, the holiday offer included, was retired on
December 18, 2026. The zero-due path is kept and tested for purchases made earlier.

## 2. What Autumn documents, and what it doesn't settle

- **`redirect_mode: "always"`.** The payment-flow guide and the March 2026 changelog say a customer with no payment method
  is sent to **Stripe Checkout**, and one with a saved method to **Autumn Checkout**, "a hosted confirm-before-charge
  flow". The parameter reference says it "returns a URL **even if payment succeeds**". Those two disagree about the case
  that matters most, so neither is trusted (§3).
- **API version.** Selestial pins 2.6.0; the documentation describes 2.8.0. The changelog mentions no difference in attach.
- **`preview_attach`** answers `redirect_to_checkout` and `checkout_type` for the same request, without charging.
- **`checkout_session_params`** is merged into the Stripe session Autumn creates.
- **`long_lived_checkout`** makes a link that creates a fresh Stripe session whenever it is opened. It is not sent on the
  hosted route: such a link would outlive the hour it is offered for.
- **Not documented:** the host and lifetime of Autumn Checkout, whether it lets the customer change cards, a way to close
  one, and whether its invoice carries the attach `metadata`.
- **Stripe portal `subscription_update_confirm`: not used.** It would change the Stripe subscription outside Autumn, needs
  every price in the portal's configuration, handles only single-item subscriptions, and has nowhere to put
  `carry_over_usages`. Autumn would learn of the plan afterwards, with a fresh credit allowance.

| Name in this report | What it is |
|---|---|
| Stripe Checkout | A Checkout Session on `checkout.stripe.com`, created by Autumn |
| Autumn Checkout | Autumn's own confirm page for a saved payment method, on a `useautumn.com` host |
| Hosted invoice | `invoice.stripe.com`: a payment that was already attempted and needs the bank or another card |
| Portal | `billing.stripe.com`, for managing cards and invoices. Never a purchase here |

## 3. Not being charged by "Continue"

1. **The page is promised before the review.** The preview asks for `always`. Only `redirect_to_checkout: true` with a known
   `checkout_type` makes a purchase hosted. Otherwise it goes back to being paid in Selestial, says so, and shows the
   existing button with the amount on it. The Owner never presses "Continue" and gets charged.
2. **It is asked again just before sending**, along with the total. A pack or funds must match to the cent. A plan change may
   drift by up to $1.00, because proration runs by the second. Anything else goes back for review.
3. **The answer is read before anyone is sent on.** No page, or a paid invoice beside it, means money may have moved: no page
   opens, nothing is sent again, the record is read until it settles, and `billing.hosted_charged_early` is recorded.
4. **Only known hosts are followed:** `https`, Stripe's Checkout and invoice hosts, or `useautumn.com`, and never a Stripe
   session of the other mode. Only the host is recorded, never the address.

## 4. One purchase, whatever the browser does

- One attach per purchase under `Idempotency-Key: intent:<id>`, with `metadata.selestial_order`. A retry after a lost answer
  sends the identical request.
- While one is on its way, starting another of its kind (a double click, a second tab, another pack) returns the open one,
  to finish or start over. A second tab that already reviewed one is refused at Continue. This holds after a rollback too.
- **Start over** asks Stripe and Autumn first. If it was paid, the payment is found instead. If billing can't be reached, the
  page isn't let go.
- A page is offered for an hour. Stripe is asked to close its page at the same moment. Autumn's can't be closed from here,
  so a payment made on it later is still matched to its order for 7 days.
- Coming back, a success address or a Back link prove nothing: they choose words. The browser leaves only right after a
  click. Refresh and Back show a link.
- Buying the same pack again on purpose is a new purchase once the first is finished or let go.

**Reading back.** Autumn's webhook, the Owner returning, and scheduled reads (2, 5, 10, 20, 40, 62 minutes) all lead to the
same idempotent sync. After payment is seen: 1, 3, 10, 30, 60 minutes, then `reconcile: "stuck"` and a high-severity staff
incident, **Payment made, plan or credits not applied**. `npx convex run billingHosted:recheck '{"intentId":"…"}'` reads
again after staff put Autumn right. It sends nothing.

**What the Owner reads.** "Payment received, updating your plan" needs the paid invoice. "You're on Operate" needs the
invoice and the plan. Current access stays throughout. A pack paid at less than its price, or in another currency, is never
marked paid: it goes to staff.

## 5. The $1.00 check

Scope is unchanged: every plan start and upgrade, free starts included; not moves down, packs or funds. It is still a hold
on Selestial's Stripe account, released and never captured, and never counted as revenue. On the hosted route it runs
**before** Autumn is asked for a page.

- **With no card, this takes two visits:** Stripe's card page, then the page to confirm on. The card is typed once. One visit
  can't guarantee the check, because Autumn's checkout would start the plan before a hold could be placed. This is the
  smallest option that keeps the policy.
- The Owner reads what it is before continuing, apart from the amount due, with no promise about when the bank drops it.
- One hold per purchase, kept through refreshes, retries and a second review.
- **If they pay with a different card**, the check covered the wrong one. The card then on file gets its own hold, once
  (`followUp`). The plan has already started, so a decline only tells the Owner. Only a change of the card *on file* can be
  seen: a one-off card typed on Stripe's hosted invoice can't be, which is true today too.

### One page for a free trial (December 26, 2026)

A trial of Launch or Operate used to take the same two visits. The first live one showed what that meant: Stripe's card
page at 13:30:24 UTC, the $1.00 hold placed and released at 13:30:52, then at 13:30:55 a second, full Stripe Checkout for
$0.00. Autumn's guide says a customer with a card on file goes to Autumn's own confirm page for `always`. In production it
was Stripe Checkout, it asked for a card again, and the trial was put on that second card instead of the checked one.

So a trial with nothing due today has one page now (`trialStartsHere` in `convex/lib/billing/hosted.ts`):

1. The review in Selestial shows $0.00 today, the first charge and its date, and the $1.00 check.
2. Stripe's card page, only if there is no card.
3. The $1.00 hold, placed and released. A declined card starts nothing.
4. `attach` with `redirect_mode: "if_required"`, which starts the trial on the checked card.

- "Your trial has started" still needs the plan on Autumn's record. If it never shows, staff are told, as for any purchase.
- **Not yet seen in production:** that `if_required` skips the page for a trial. The guide says it does. If Autumn answers
  with a page all the same, the Owner is sent to it, as before. `billingHosted:monitor` counts both: `trialsHere`, and
  `trialsSentToPage`, which should be 0.
- Anything due today (a first plan without a trial, a Recruiter start, an upgrade) keeps its page to confirm on.
- A trial already past its review when this shipped finishes on the page it was promised.

## 6. Decisions for Malik

1. **A paid plan whose second card fails its check.** Built: the plan stays, the Owner is told to update the card.
   Alternative: staff are alerted, or access is limited. For a Recruiter start this is a real softening of "never started
   unchecked", which is why `recruiter_start` is a separate switch. Suggest leaving it off until the sandbox shows whether
   Autumn Checkout lets a customer change cards.
2. **Refunded credit packs.** The purchase now reads "Refunded" once Stripe reports it in full. The credits are **not** taken
   back: nothing did that before, and doing it is a policy choice (messaging funds do claw back).
3. **Autumn Checkout and Stripe Checkout accept promotion codes.** If any code exists in Autumn or Stripe, an Owner could use
   it on a plan. A pack bought that way goes to staff rather than counting as paid.

## 7. Tests

MOCKED means the provider was a stand-in. **No scenario has a real provider result.**

| Scenario | Start | Method | Due | Subscriptions made | Outcome | Where |
|---|---|---|---|---|---|---|
| Upgrade, paid | Launch | Visa 4242 | $100.00 prorated | 0 (changed in place) | Operate, 1 invoice, hold released | `billingHosted.test.ts` |
| Upgrade, opened and left; then paid late | Launch | saved | $100.00 | 0 | Launch and no invoice; late payment applied once | same |
| Two tabs, double click | Launch | saved | $100.00 | 0 | 1 attach, 1 page, 1 hold | same, `run.mjs` |
| Terms changed after review | Launch | saved | $100 → $166.66 | 0 | Reviewed again, no second hold | same |
| Paid, plan never arrives | Launch | saved | $100.00 | 0 | Launch kept, staff, recheck settles it | same |
| Charged before the page (two ways) | Launch | saved | $100.00 | 0 | No page, 1 attach, reported | same |
| Autumn promises no page, before or after review | Launch | saved | $100.00 | 0 | Paid in Selestial, after saying so | same |
| Unknown host; other mode; lost answer; outage | Launch | saved | $100.00 | 0 | Nothing opened, nothing charged | same |
| First plan, no card | none | card added on Stripe | $349.00 | 1 | Operate, 1 hold | same |
| Declined check; lost hold answer; bank approval ignored | none | declining, 3-D Secure | $349.00, $39.00 | 0 | No page, no charge | same |
| Paid with another card | none | Visa, then Mastercard | $349.00 | 1 | Second card checked once | same |
| Stripe's page expires; browser never returns | none, Operate | none | $349.00, $50.00 | 0 | Closed; found by scheduled read | same |
| Early-user price | none | saved | $199.00 | 1 | Place held, claimed once | same |
| Pack: duplicate webhooks; twice on purpose; wrong amount; refund | Operate | saved | $50.00 | 0 | Added once; twice; staff; refunded | same |
| Messaging funds | Operate | saved | $75.00 | 0 | 750,000 units once, credits untouched | same |
| Automatic top-up; move down, cancel, undo; Expand closed | Operate, Expand | saved | as before | 0 | No page, as before | same |
| Not the Owner; another company's link; changed total; another Stripe customer | Launch | saved | n/a | 0 | Refused, nothing shown | same |
| Rollback with a page open; embedded form across the switch | Launch, Operate | saved, none | n/a | 0 | Both finish, no second purchase | same |
| Meta: page opened, left, card check | none | saved | n/a | 0 | One InitiateCheckout, no Purchase | same |
| Browser: one redirect, Back, refresh, 320px, no card form | n/a | n/a | n/a | n/a | Passed | `tests/interaction/run.mjs` |

Forged and duplicate Autumn webhooks were already covered (`billing.test.ts`) and that code is unchanged.

**Runs on the final code** (December 23, 2026, all keys unset):

| Run | Result |
|---|---|
| Before any change: billing suites | 270 of 271; the one failure (`billingLock.test.ts`) was a 5-second timeout with a type check running beside it, and passes alone (17 of 17) |
| Full Vitest suite | 727 files: 6,497 passed, 25 skipped (the same 25 as `main`), 0 failed |
| Of those, new here | `billingHosted.test.ts` 44, `lib/billing/hosted.test.ts` 16 |
| Browser interactions (`tests/interaction/run.mjs`) | 116 of 116, 5 of them new |
| Visual sweep of the 15 new screens, five widths from 320 to 1440, light and dark | No overflow, no page error |
| `tsc --noEmit` | 0 errors |
| `eslint .` | 0 errors, 15 warnings, none in files changed here (the same 15 as `main`) |
| `npm run build` with no backend and no deploy key | Built |

Reviewing the finished code found two faults the first tests had missed, both fixed with tests that fail without the fix: an
attempt that was left would have been marked done, then sent to staff, when a later one succeeded; and a finished upgrade
would have read "updating your plan" again after the next change of plan.

## 8. Missing configuration

By name only. None of it should be pasted into a chat.

| Where | Name | For |
|---|---|---|
| Sandbox Convex (`terrific-avocet-835`) | `AUTUMN_SECRET_KEY` (starts `am_sk_test_`) | Any provider evidence |
| | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` (test mode, the Stripe account linked to Autumn's sandbox) | The $1.00 check, reading Stripe's page |
| | `SANDBOX_ALLOWED_HOSTS` including `api.useautumn.com`, `api.stripe.com` | The sandbox firewall blocks both by default |
| | `AUTUMN_WEBHOOK_SECRET`, `STRIPE_BILLING_WEBHOOK_SECRET` | Signed callbacks |
| | `BILLING_RATE_CARD`, `BILLING_TOP_UP_PACKS=on`, `BILLING_HOSTED_CHECKOUT` | Selling anything |
| Autumn sandbox | The catalog (`billing/`), a webhook to the sandbox's `/webhooks/autumn` | Plans and callbacks |

The sandbox sets `MOVED_TO` to production (`docs/environments/02-sandbox.md`), which forwards provider webhooks there.
**Remove it before testing callbacks**, or the sandbox's events go to the live backend. Until then only scheduled reads and
"Check again" can be tested.

## 9. Sandbox run

Test cards and made-up companies only. For each step, write down Autumn's customer, invoices and balance and Stripe's
subscription count at three moments: **before opening the page, after leaving it, after confirming.**

1. Read-only first: `preview_attach` on 2.6.0 with `redirect_mode: "always"`, with and without a card. Does it answer
   `redirect_to_checkout` and `checkout_type`? If not, stop: Selestial will keep paying in place until the API version is
   raised.
2. Launch with 4242 saved → Operate. **Before opening the page: no new invoice, no charge, still Launch.** This one result
   decides whether hosted checkout can be used at all. Record the page's host.
3. Leave it. Still nothing. Open it again after an hour and a day: how long does it live?
4. Confirm. One subscription, a prorated invoice, credits used carried over, `metadata.selestial_order` on the invoice.
5. Can the card be changed on Autumn's page? Is a promotion code offered? Does Back return to Selestial?
6. No card → first plan: card page, one $1.00 hold, released, then the page. The card is typed once.
7. Pack and funds, with and without a card. Two identical packs. `checkout_session_params` honoured (closing time, Back link).
8. 4000 0025 0000 3155 (bank step), 4000 0000 0000 9995 (declined), then a good card.
9. Early-user price: $249 for 12 paid months on the page. Recruiter: $39, then $69.
10. `npx convex run billingHosted:monitor '{"days":1}'` shows `chargedEarly: 0`, `attemptedEarly: 0`.

## 10. Rollout

`BILLING_HOSTED_CHECKOUT` on the Convex deployment: a comma-separated list of `first_plan`, `recruiter_start`, `upgrade`,
`credits`, `messaging`. Unset means none; an unknown word turns nothing on.

1. Merge with it unset. The schema change is additive; no migration. Backend and site ship in the same build.
2. Do §9 in the sandbox and add the evidence here.
3. Production, one at a time, a few days apart: `credits`, `messaging`, `upgrade`, `first_plan`, and `recruiter_start` after
   decision 1.

**Dashboard work (nothing was changed):** Stripe → Settings → Business → Branding: logo, icon and Selestial violet, used by
Checkout, invoices and the portal. Autumn → organization settings: name and logo for its checkout, the default success
address, and whether any promotion code should exist.

**Watch** `billingHosted:monitor` daily and Operations:

| Number | Expect | If not |
|---|---|---|
| `chargedEarly`, `attemptedEarly` | 0 | **Turn the flag off.** Autumn touched a saved card before the Owner confirmed |
| `paidNotApplied`, `withStaff` | 0 | The incident says what to compare; then `recheck` |
| `medianPaidToFulfilledMs` | Under a minute | Check Autumn's webhook deliveries |
| `opened` against `paid`, `abandoned` | A baseline | A jump in abandoned: check the page itself |
| `paidAfterClosing` | Rare | Autumn's page outlives the hour: consider offering it longer |
| `billing.hosted_not_offered` | 0 | Autumn stopped promising a page; purchases are being paid in Selestial |

Duplicate subscriptions show in Stripe as a customer with two active plan subscriptions. No request here can ask for one
(`new_billing_subscription` is never sent), so any is a provider fault.

**Rollback:** unset the variable. New purchases take the old route at once. Open pages keep their route, stay payable, and
are read and settled by the same code. To revert the code as well, wait until no purchase has a page open and keep the
schema additions: Convex refuses a schema that existing rows no longer match.

## 11. Changed paths

- New: `convex/lib/billing/hosted.ts` (rules), `convex/lib/billing/hostedPurchase.ts`, `convex/billingHosted.ts`,
  `src/components/app/billing/checkout/hosted.tsx`, and their tests
- `convex/billing.ts`, `convex/billingCardCheck.ts` (follow-up check), `convex/messagingFunds.ts` (returns to Messaging)
- `convex/lib/billing/{autumn,checkout,returns,schema}.ts`, `convex/lib/operations/{catalog,detectors}.ts`
- `src/components/app/settings/billing.tsx`, `billing/payment-return.tsx`, `billing/checkout/{credit-checkout,provider}.tsx`,
  `recruiter-start.tsx`, `setup/flow.tsx`

Screenshots, over made-up answers: `screenshots/hosted/`.

## 12. Moving to a smaller plan (December 24, 2026)

Plan & Usage's plan cards have a button for every plan the company can move to, and the current plan has **Change plan**,
which opens them (`?tab=plan&view=plans`). A larger plan starts now, on a hosted page. A smaller one, Launch or Recruiter from Operate and Operate
too from Expand, waits for the renewal.

- **Rules** (`convex/lib/billing/planMoves.ts`): checked when it is asked for, again when it is confirmed, and once more on
  the plan Autumn reports just before it is sent. A move down whose larger plan has ended is dropped: it can never start or
  charge a plan. It is refused while the plan is set to end, another change is scheduled, a payment failed or a trial runs,
  and always on an Enterprise, complimentary or free plan.
- **Launch** follows its release switch and **Recruiter** follows `RECRUITER_CHECKOUT`.
- **What the Owner reads:** nothing due today, the date, the new price, every agent, feature and limit that changes, that
  Recruiter leaves client, job and invoice records view-only, and that the early-user price is given up for good.
- **Undo:** "Keep the current plan" until the renewal.
- The month-12 early-user price move no longer replaces a smaller plan the Owner scheduled. A company that moved down to
  Recruiter keeps its workspace instead of being taken into Recruiter's guided setup.
- **MOCKED**, as in §7: that Autumn holds a move to Recruiter or Launch until the renewal is documented (`plan_schedule:
  end_of_cycle`), not observed. If its preview would charge anything today, the move is refused.

Tests: `convex/billingPlanMoves.test.ts` (13) and "smaller plan" in `tests/interaction/run.mjs`.
