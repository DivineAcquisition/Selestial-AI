# Self-serve starts: Recruiter Free and the Operate trial

The Owner's decisions of December 10, 2026, for companies that sign up on their own (paid ads, the landing pages)
rather than through a demo. Paid plans and their prices are unchanged.

## Recruiter Free

- **What it is:** Autumn plan `recruiter_free`, no price. It is Recruiter in every respect (the app reads it as
  `recruiter`), with **150 Selestial Credits a month** (`RECRUITER_FREE.credits` in `convex/lib/billing/catalog.ts`)
  that reset monthly and never roll over.
- **Where it starts:** `/app/recruiter-start`, "Start Recruiter free" (`recruiterOffer.startFree`). No card, nothing to
  preview: the intent goes straight to Autumn (`offer: "recruiter_free"`). Billing sync then moves Recruiter's guided
  setup from `purchase` to `in_progress`, the same as after a purchase.
- **At the cap:** AI work stops with `FREE_CAP_WORDS` (upgrade to Recruiter or try Operate; free credits come back next
  month). Credit packs are refused on the free plan and not listed on Plan & Usage.
- **Upgrades:** to Recruiter at the $29 first month (still offered, since Free is not a purchase) or $39, or to
  Operate (with the trial below). Each is an upgrade of the same subscription.
- **Leaving:** a free plan has no billing cycle, so a cancel is sent as `cancel_immediately` (Autumn refuses
  `cancel_end_of_cycle` on a free plan; seen in production on December 9, 2026).
- **Switch:** `RECRUITER_FREE=on` in Convex (the app) and in Vercel (the landing page's "Start free" note). Off by
  default. **On in production since December 10, 2026** (Convex and Vercel), after `recruiter_free` was created in Autumn. Turn it on only after `recruiter_free` is in Autumn's catalog (catalog `2026-12-10.1`, pushed with the
  process in 09-catalog-process.md).
- `SELESTIAL_RECRUITER_FREE_CREDITS` overrides the allowance for the sandbox catalog only.

## The 14-day Operate trial

- **What it is:** a first Operate purchase is sent with Autumn's attach `free_trial: { duration_length: 14,
  duration_type: "day", card_required: true, on_end: "bill" }` and `long_lived_checkout: true`. The card is collected on
  Autumn's payment page; nothing is charged until the trial ends, then Operate's $299 a month unless cancelled first.
  No catalog change.
- **Who gets it** (`convex/lib/billing/trial.ts`): a company not on Operate or Expand, with no paid Operate, Expand or
  early-user invoice, and no trial Autumn accepted before. Autumn also keeps each customer to one trial. It is not
  combined with the $199 early-user price.
- **While it runs:** Autumn reports the subscription as `trialing` with `trial_ends_at`; the app treats it as the plan
  and stores `subscription.trialEndsAt`. Plan & Usage says when the trial ends and what is charged then.
- **Switch:** `OPERATE_TRIAL=on` in Convex. Off by default. **On in production since December 10, 2026.**

## Scheduled agent work needs a plan

`agentMayAct` (`convex/lib/billing/access.ts`) now refuses a company with no plan when billing is live
(`planRequired()`: a production Autumn key, or `AGENT_PLAN_REQUIRED=on`). Dispatch's offers and Recruiter's inbox reading
check it now, as Sales, Retention, Customer Care and Quality already did. The sandbox and local development keep the
old behaviour.
