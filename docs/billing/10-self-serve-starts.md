# Self-serve starts: Recruiter Free, the card check, and the free trial

The Owner's decisions of December 10, 2026, for companies that sign up on their own (paid ads, the landing pages)
rather than through a demo. Paid plans and their prices are unchanged.

**December 18, 2026, the Owner's decision:** the Operate trial is retired, the holiday offer ends with it, and **every
plan start needs a card on file that takes a $1.00 hold** before anything is attached, Recruiter Free and Founding
Partner included. See "The $1.00 card check before every plan" below.

## Recruiter Free

- **What it is:** Autumn plan `recruiter_free`, no price. It is Recruiter in every respect (the app reads it as
  `recruiter`), with **150 Selestial Credits a month** (`RECRUITER_FREE.credits` in `convex/lib/billing/catalog.ts`)
  that reset monthly and never roll over.
- **15 companies at most** (the Owner's decision of December 22, 2026; `RECRUITER_FREE.places`,
  `convex/lib/billing/freePlaces.ts`). A place is held when the Owner confirms, claimed for good once Autumn shows the
  plan, and given back if the start fails or is abandoned for 24 hours. Upgrading or leaving never frees a place.
  Companies already on the plan count; companies marked `excludeFromCounts` don't. The landing page's counter reads
  `recruiterOffer.freePlaces` through `/api/recruiter/status`; once full, the page shows the paid offer. Deploy
  Convex before (or with) the site.
- **Where it starts:** `/app/recruiter-start`, "Verify card and start free" (`recruiterOffer.startFree`). Since
  December 19, 2026 it is previewed and confirmed like every start, then the card check, then Autumn
  (`offer: "recruiter_free"`; docs/recruiter/14-activation-repairs.md). Since December 18, 2026 it needs
  a card on file and the $1.00 hold, like every plan; nothing is charged. Billing sync then moves Recruiter's guided
  setup from `purchase` to `in_progress`, the same as after a purchase.
- **At the cap:** AI work stops with `FREE_CAP_WORDS` (upgrade to Recruiter or try Operate; free credits come back next
  month). Credit packs are refused on the free plan and not listed on Plan & Usage.
- **Upgrades:** to Recruiter at the $29 first month (still offered, since Free is not a purchase) or $39, or to
  Operate. Each is an upgrade of the same subscription.
- **Leaving:** a free plan has no billing cycle, so a cancel is sent as `cancel_immediately` (Autumn refuses
  `cancel_end_of_cycle` on a free plan; seen in production on December 9, 2026).
- **Switch:** `RECRUITER_FREE=on` in Convex (the app) and in Vercel (the landing page's "Start free" note). Off by
  default. **On in production since December 10, 2026** (Convex and Vercel), after `recruiter_free` was created in Autumn. Turn it on only after `recruiter_free` is in Autumn's catalog (catalog `2026-12-10.1`, pushed with the
  process in 09-catalog-process.md).
- `SELESTIAL_RECRUITER_FREE_CREDITS` overrides the allowance for the sandbox catalog only.

## The $1.00 card check before every plan (since December 18, 2026)

`convex/billingCardCheck.ts`, called from `convex/billing.ts` `runIntent` once the Owner has confirmed a plan start and
just before Autumn's attach. A move to a cheaper plan at renewal charges nothing now and isn't checked; top-ups aren't
plan starts.

- **No card, or an expired one:** the purchase waits in stage `card_needed`. The purchase dialog shows Selestial's own
  card form, with Autumn's hosted add-card page (`setup_payment`) as the fallback. The billing sync that reads the new
  card (`storeAccount` → `resumeCardWaits`) sends the purchase on. After an hour (`CARD_WAIT_MS`) it closes as failed,
  and whatever it reserved (an early-user place, the introductory month, a Founding Partner activation) is given back.
  The card step counts as the checkout opening (InitiateCheckout).
- **A card:** stage `checking_card`. One `billingCardChecks` row per purchase: a $1.00 hold placed off-session on the
  card Autumn will charge, on Selestial's own Stripe account (manual capture, keyed `card-check:<check>`), released at
  once. Nothing is captured; the bank may show it as pending for a few days.
  - Approved: released (`passed`); the plan is attached and its first payment taken from the same card.
  - Declined (Stripe 402): nothing is attached or charged. The purchase fails with the reason and the Owner gets a notice
    on Plan & Usage.
  - The bank wants 3-D Secure (`needs_authentication`): a paid plan goes on, because its first payment asks the bank
    itself; a free plan (Recruiter Free, Founding Partner) is refused, since there is no payment to prove the funds.
    **A new Recruiter start** (Free, the first month, or Recruiter) is checked on-session instead: the Owner approves
    the hold in their bank's window, and nothing starts until Stripe says the bank approved it
    (docs/recruiter/14-activation-repairs.md).
  - A bank account, or no saved method (`skipped`): refused, a card is needed. Stripe unreachable: retried with the
    same key, then refused for now (`unverified`). A card that can't be read at all: refused, try again.
- **Where it runs:** only where the card can be read (a Stripe key in Autumn's mode). `PLAN_CARD_CHECK=off` (or the
  older `TRIAL_CARD_CHECK=off`) turns it off; on by default. A new Recruiter start is never started without it: with the
  check off or the card unreadable, it is refused, recoverably. A retried intent is checked like a first attempt.
- A $1.00 hold proves the card is real and open with at least $1.00 available. For a paid plan the first payment,
  taken right after, is the real proof of funds.

## The free trial of Launch and Operate (since December 25, 2026)

The Owner's decision of December 25, 2026: **7 days, on Launch and Operate only.** It supersedes December 18's "no trial
on any plan". `FREE_TRIAL` in `convex/lib/billing/publicCatalog.ts`, the rule in `convex/lib/billing/trial.ts`.

- **Who:** once per company, across both plans, for a company that never paid for Launch, Operate or Expand and isn't
  paying for Recruiter (that upgrade stays prorated). Recruiter Free can start one.
- **How it is charged:** a card first, with the $1.00 hold below; `free_trial` goes with the attach, so Autumn's catalog
  doesn't change. The first payment is taken on day 8 unless the plan is cancelled before then.
- **Operate's early-user price** follows the trial: the place is held through it and claimed by the first payment, and
  the 12 months count from there. Founding Access sells the same purchase (offer version `2026-12-25.1`).
- **Checked twice:** at the preview and again at confirmation. A second trial confirmed at the same moment on the other
  plan is refused before anything is sent to Autumn (`runIntent`).
- **Switch:** on by default. `FREE_TRIAL=off` in Convex stops it for plan cards, purchases and the pricing page. The
  site's "Start free trial" buttons are fixed copy (`PRIMARY_CTA`, `src/lib/marketing/content.ts`): change them too.
- Not yet exercised against live Autumn for Launch.

## The Operate trial (retired December 18, 2026)

From December 10 to December 18, 2026 a first Operate purchase could carry a card-required 14-day trial (7 days during
the holiday offer), with a $1.00 check once the trial was running. Retired by the Owner: the old `operateTrialOn` and
`holidayOfferOn` (`convex/lib/billing/trial.ts`) were fixed off, whatever `OPERATE_TRIAL` or `HOLIDAY_OFFER`
say, so no plan card, purchase or public page offers a trial. A trial Autumn had already started keeps running to its
end. `billingIntents.trialDays` and the `trial_ended` check status stay for those older rows.

## Scheduled agent work needs a plan

`agentMayAct` (`convex/lib/billing/access.ts`) now refuses a company with no plan when billing is live
(`planRequired()`: a production Autumn key, or `AGENT_PLAN_REQUIRED=on`). Dispatch's offers and Recruiter's inbox reading
check it now, as Sales, Retention, Customer Care and Quality already did. The sandbox and local development keep the
old behaviour.
