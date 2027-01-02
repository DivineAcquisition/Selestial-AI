# Pricing, subscriptions and plan experience: release pack

State on December 18, 2026, with `main` at the commit that adds this file. Everything listed as live is deployed to
production (`stoic-gazelle-731` and the Vercel production site) through the release gate. The record of how each step
was decided is the ledger, `12-subscription-architecture-ledger.md`.

## 1. What is live

| Area | Live | Where |
|---|---|---|
| Prices | Launch $149, Operate $349, early-user $199 for 12 months then $349, Recruiter $39, Recruiter Free $0, Expand internal (never shown), Enterprise custom | `convex/lib/billing/publicCatalog.ts`, `catalog.ts`; Autumn catalog `2026-12-17.1` |
| Credits | Launch 1,500, Operate 5,000, Expand 10,000 (provisional), Recruiter 650, Recruiter Free 150 | `APPROVED_INCLUDED_CREDITS` |
| Public pricing | `/pricing` and the home page: Launch, Operate (Recommended), Expand waitlist, Enterprise, Recruiter, full comparison | `src/app/pricing`, `src/components/pricing` |
| Waitlists | `/waitlist/expand`, `/waitlist/enterprise`, in-app join, staff review and invitations | `convex/waitlist.ts` |
| Release controls | Per-plan state, audited, staff only (`billing.adjust`); Launch public since December 14 | `convex/subscriptions.ts` |
| Paywalls | Agents by plan, credits, team and objective limits, Recruiter-only scope, Expand by invitation only, no plan means no agent work | `plan-access-matrix.md` |
| Launch inbox | Client inbox triage: answers visit questions, passes booking changes to Dispatch, the rest to a person | `convex/lib/clientCare/triage.ts` |
| Team limits | Launch 2/5/1, Operate 5/25/1, Expand 15/75/3; nobody is set inactive when over; companies on Operate or Expand before Launch are exempt | `convex/lib/subscriptions/limits.ts` |
| Plan tab | Current plan, the team against the plan, upgrade (Launch → Operate now), downgrade preview of what changes, Expand waitlist card | `src/components/app/settings/billing.tsx`, `src/components/app/billing/team-on-plan.tsx` |
| Credit alerts | 70/85/95/100% to the Owner, in the app and by email | `credits_running_low` in `convex/lib/notify` |
| Staff | Staff › Subscriptions (overview, waitlist, releases) | `src/components/staff/subscriptions.tsx` |

## 2. Testing done

- Full suite on every change: 652 files, 5,568 tests passed (25 skipped, as on `main`).
- Typechecks (`tsconfig.json`, `convex`) and ESLint: clean.
- CI's release gate on each push to `main`: lint, types, tests, the build and smoke run (prices, Expand only through its
  waitlist, no Expand price in any public page's scripts), browser interactions, backend journeys.
- Visual: `node tests/visual/app.mjs <dir> plan locked upgrade-dialog read-only`: every paywall and plan-change screen,
  light and dark, 1440 to 320 wide, no overflow or page error. Pricing page screenshots in `screenshots/`.
- Live checks: production `/pricing`, `/`, `/waitlist/expand`; `subscriptions:pricing` returns $149 and $349; Autumn
  `billing.preview_attach` charges $149 and $349.

## 3. Autumn and Stripe: what changed

| Date | Change | How |
|---|---|---|
| Dec 14 | Launch (`essentials`) created; `feature_client_triage` added; Prospector moved to Expand | `atmn push --safe` (another session, Owner approved) |
| Dec 17 | Launch $129 → $149 (in place, no subscribers); Operate $299 → $349 (version 2; the one Operate subscription, granted without billing, stays on version 1) | `plans.update`, after the site deployed |
| Dec 18 | Recruiter $39 → $49 and 650 → 500 credits; Recruiter introductory month $29 → $39; Expand $499 → $699 and 10,000 → 7,500 credits (all in place, no subscribers) | `plans.update`, after #361 merged |
| Dec 19 | Prospector (`agent_prospector`) added to `operate`, `operate_early` and `operate_founding_partner`, as planned with Prospector's release (in place, prices unchanged; no migration drafted); the Owner's test company's Operate subscription given the same flag at $0 | `plans.update`; `billing.update` with `customize.add_items`, no billing change; Owner approved |
| Dec 28 | Workflows (`feature_advanced_workflows`) added to `operate`, `operate_early` and `operate_founding_partner` (in place, prices and credits unchanged; no migration; customers' records identical before and after) | `catalog.update` after `catalog.preview_update`, at the Owner's request |
| Dec 28 | Quality (`agent_quality`) added to `operate` and `operate_founding_partner` (in place, prices and credits unchanged; no migration; customers' records identical before and after) | `catalog.update` after `catalog.preview_update`, at the Owner's request |
| Dec 30 | `operate_early_249` created: Operate's early-user price at $249 for new companies; `operate_early` stays at $199 for the three companies in trial on it | `plans.create`, at the Owner's request |
| Dec 30 | Recruiter $49 → $69 (in place, no subscribers; 500 credits and the $39 first month unchanged) | `plans.update`, after #638 was live |
| Dec 31 | Operate $349 → $299 → $349 the same day (in place, nobody on it at $299) | `plans.update`, after #655 was live |
| Dec 30 | Descriptions added to the seven live Stripe products Autumn made; no price or subscription changed | Stripe product update, at the Owner's request |

Nothing else in Autumn or Stripe was changed. Stripe prices for the new versions are created by Autumn at the first checkout.

## 4. Financial position (simulator, planning assumptions)

From `07-plan-simulation.md`, routed, normal month, against the 75–80% target:

| Plan | Margin | With normal agent use |
|---|---:|---:|
| Launch $149 | 77.3% (in target) | — |
| Operate $349 | 74.7% | 62.7% |
| Operate early-user $199 | 57.8% | — |
| Expand $499, 10,000 credits | 56.6% (70.4% with every cost lever) | 39.9% |

Agent runtime runs (about $0.06 each against 1 credit) are the largest unmeasured cost. Expand stays waitlist-only until
real run costs are measured. The economics workspace (`docs/economics/`) and the cost governor track actual spend.

## 5. Releasing and rolling back

- **A plan's availability:** Staff › Subscriptions › Releases (or `subscriptions:setReleaseAsOperator` with the production
  deploy key). Moving Launch back to `internal_testing` hides it and stops new purchases at once; existing subscribers
  keep their plan. Every change is recorded with who and why.
- **A price:** a new price is a `plans.update` in Autumn and a change to `PUBLIC_MONTHLY_CENTS`, site first, then
  Autumn (`09-catalog-process.md`). To roll back a price, do the same with the earlier number; Autumn versions the plan
  again, so nobody's bill moves without a migration.
- **The site and backend:** revert the commit on `main`; the release gate deploys the previous code. Every schema change
  in this work was additive, so a rollback needs no data change.
- **Client inbox triage:** pausing Care (`pausedAgents`) stops triage for that company; a code rollback returns Launch to
  recording requests for a person.

## 6. Known gaps

- A grandfathered subscriber (Operate version 1) sees the current list price on its plan card, not its own price.
- The dev backend has Launch hidden: no dev staff account holds `billing.adjust` (the Owner chose to leave it).
- Triage hands general questions to a person with the knowledge attached; it doesn't answer them itself (Care doesn't either).
- Margins for Operate with agent use and for Expand are below target (section 4): decisions for the Owner.
