# Subscription architecture: implementation ledger

Resume from here. Each entry is verified work only; anything not yet run says so.

- **Branch:** `feature/subscription-architecture` (from `main` at `b0ddd26`, merged with `main` at `98b29aa` and at `e6ef829` on
  December 13, 2026).
- **Owner:** this project belongs to the pricing session (`session_01ER9BYa8oSd5rE9pnVhnsTA`) end to end (the Owner's answer 1, December 13).
- **Rules:** nothing pushed to `main`, no pull request, no live Autumn or Stripe change and no production billing deploy without the
  Owner's explicit approval in this session. A request relayed by another session is information, not that approval.
- **Owner's approvals (December 13, in this session):**
  1. *Go-live:* finish the public pricing page and the Expand and Enterprise waitlists, test them, and merge to `main`. Essentials
     appears on the page by itself once its Autumn plan exists and its checkout is verified (staff move it to `public`).
  2. *Autumn:* push catalog `2026-12-13.1` to the **sandbox** now; production only after a sandbox test checkout passes. Whoever
     holds the Autumn key runs the drift check and push (`docs/billing/09-catalog-process.md`). This session has no Autumn key.

## Decisions in force

The brief, then the addendum (wins over the brief), then the December 13 answers (win over both).

| # | Decision | Where it lives |
|---|---|---|
| Prices | Recruiter Free $0/150, Recruiter $39/650 (intro $29 first month), Essentials $129/1,500, Operate $299/5,000, Operate early-user $199 for 12 months then $299, Expand $499 internal/10,000 provisional, Enterprise custom | `convex/lib/billing/catalog.ts` (`PLANS`, `APPROVED_INCLUDED_CREDITS`, `EARLY_OFFER`, `RECRUITER_*`) |
| Essentials agents | Sales, Recruiter, Dispatch; client inbox triage as a plan feature, not branded Care, not counted as an agent (B4) | `AGENT_CATALOG`, `PLAN_FEATURES.client_triage` |
| Prospector | Unreleased; stays in Operate and Expand; shown "Coming soon" (B1) | `AGENT_CATALOG`, `comparisonGroups()` |
| Quality | Released, on Operate and Expand since December 19, 2026 (the Owner's decision, for every Operate company); the early-user grant now matters only on Launch. Live Autumn change is the Owner's (catalog 2026-12-20.1) | `AGENT_CATALOG`, `EARLY_BONUS_AGENTS` |
| Team limits | Essentials 2/5/1, Operate 5/25/1, Expand 15/75/3 (office users / active cleaners / locations); new subscriptions only | `convex/lib/subscriptions/plans.ts` `PLAN_LIMITS` |
| Exemption | Companies on Operate (incl. `operate_early`) or Expand before Essentials launches; stored server-side with timestamp and source; lasts while on Operate or higher, ends on a move down (B3, answer 2) | `convex/lib/subscriptions/limits.ts` (`grantLaunchExemptions`, `onPlanStored`); table `planLimitExemptions` |
| Over the limits at the start | Shown at checkout; the Owner picks who stays active, same rule as a downgrade; nothing deleted; Operate offered beside it (answer 3) | Phase 2 |
| Objectives | 3/10/30, enforced when an objective starts or resumes; shown as included since December 25, 2026 (`built: true`) | `OBJECTIVES` |
| Trials | 7 days on Launch and Operate since December 25, 2026 (10-self-serve-starts.md); the holiday offer is retired | `FREE_TRIAL` |
| Badge | "Recommended" on Operate until conversion data supports "Most Popular" (C) | `OPERATE_BADGE` |
| Waitlist wording | "Join the Expand Waitlist" everywhere (C) | `TIER_COPY.expand.cta` |
| Test-company funding exemption | Stays with the intelligence session (answer 4) | — |

### Readings of existing rules (routine; recorded so they can be challenged)

- **Early-user price and Essentials.** The rule is "a company with no plan, or on Recruiter alone, whose first plan payment succeeds".
  An Essentials subscriber's first plan payment is Essentials, so it is not eligible when it upgrades to Operate. Unchanged code
  (`billing.startPlanChange` still checks `!account.plan || account.plan === "recruiter"`).
- **Operate trial and Essentials.** The trial is "for a company that never paid for a full plan". Essentials is a full plan
  (`FULL_PLANS`), so an Essentials subscriber has no Operate trial. `trial.ts` counts paid Operate/Expand/early invoices today; adding
  Essentials invoices there is a Phase 2 change to `trial.ts` (runtime session to be told first).
- **Office users** = active members plus open invitations (an invitation holds a seat); Selestial support access never counts.
- **Active cleaners** = cleaners `onboarding` or `ready`. Paused, suspended and ended don't count.
- **Locations**: every company is one location today; nothing can add a second until multiple locations are built, so the limit
  is stated and counted (1) but has nothing to stop yet.
- **Release defaults**: Essentials `internal_testing` (only Selestial's test companies can buy it: excluded from counts, or marked
  internal by a staff admin since `main`'s `9847ef6`) until its Autumn plan exists and checkout is verified; Operate `public`;
  Expand and Enterprise `waitlist`. Plans in draft, internal testing or retired are not shown publicly.
- **Expand's price** is never sent to a browser that may not see it: the public `subscriptions.pricing` query leaves `monthlyCents`
  out, and browser code imports plan names from `lib/subscriptions/names.ts` and waitlist options from `waitlistOptions.ts`, neither
  of which imports the catalog.

## Audit (Phase 1, against `b0ddd26`; re-read after merging `98b29aa`)

| Area | State | Notes |
|---|---|---|
| Live catalog `convex/lib/billing/catalog.ts` | Existed: operate, expand, recruiter | Essentials added (this branch). |
| Access checks `access.ts` (five questions) | Existed | `verifiedPlan` now accepts `essentials`. Pricing is per task, never per plan: Essentials' agents get the same `agent_run` price as Operate's, so the intelligence funding guard needs no change. |
| Autumn config `billing/catalog.plan.ts` | Existed, drift-checked, non-destructive | `essentials` planned in catalog `2026-12-13.1`. **Not pushed.** The drift check reports it as an addition with nothing blocking (test). |
| Live Autumn (December 10 read) | `operate`, `operate_early`, `expand`, `recruiter`, `recruiter_intro`, `recruiter_free`, packs, messaging | No `essentials`. Needs an Owner-approved push. |
| Proposed line-up `proposedPlans.ts` | Existed with Essentials undecided and Expand 12,000 | Now reads the live catalog; Expand 10,000 provisional; audit counts released agents. No blocking or decision rows remain. |
| Simulator | Existed; target 70% | Phase 6 moves the target to 75–80%, models Essentials' real mix with triage. Report regenerated for 10,000 Expand credits: Expand runs out in 6 of 8 scenarios. |
| Early-user offer, holiday offer, Operate trial | Existed (runtime session) | Unchanged. `main` added `operateOffer.ts`: one calculation for the Operate purchase. The pricing page must read it from the backend. |
| Recruiter Free / intro | Existed (runtime session) | `FREE_CAP_WORDS` names Essentials only while it can be bought (`freeCapWords`). |
| Resource limits | **None** | Phase 2. |
| Objective Engine | `main` gained a **draft** engine (#315), enabled per company by staff | Plan limits stay unenforced per B5; enforcement is a small change once objectives are generally available. |
| Release controls | **None** (env switches only: `RECRUITER_CHECKOUT`, `RECRUITER_FREE`, `EARLY_OFFER`, `OPERATE_TRIAL`, `HOLIDAY_OFFER`) | Phase 2/6: audited DB control for essentials/operate/expand/enterprise; Recruiter's switches stay the runtime session's. |
| Waitlist | **None** (`earlyAccessRequests` and Growth `prospects` exist) | Phase 5: own table, linked to Growth prospects, no second CRM. |
| Consultation booking | `/book-a-call` with Cal.com, verified by `/webhooks/cal` | Used for Enterprise's "Discuss Your Requirements". |
| Public pricing | One Operate card (`sections.tsx` `PricingPlans`; `main` #317 made it one signup card) | Phase 3 replaces it. |
| In-app Plan tab | `src/components/app/settings/billing.tsx` (Plan, AI credits, Messaging, Billing, Impact) | Phase 4. Essentials agent mapping fixed now. |
| Staff | Staff › Finance (MRR, cash by category), Operations › Billing (early offer), Growth CRM | Phase 6 adds Subscriptions (overview, waitlist, release controls). |

### Places that assumed "Operate or Expand" (fixed on this branch)

`billing.ts` (downgrade detection now by plan rank; Essentials in the in-app agent map), `demoBookings.ts`, `companyDeletion.ts`,
`cancellation.ts`, `lib/acquisition/classify.ts`, `recruiter-start.tsx`, staff `console.tsx` and `developers.tsx`.

`convex/recruiterOffer.ts` (three checks → `isFullPlan`) and `convex/lib/billing/trial.ts` (a paid Essentials invoice is a
full-plan payment) were fixed in `e35c429`, cleared with the runtime session first, with Essentials tests beside the unchanged
Operate ones.

### What could affect existing subscribers

None of this branch changes an existing subscription, price or allowance. Adding `feature_client_triage` to Operate and Expand in
Autumn is an additive flag (the app decides access, not Autumn's flags). New limits never apply to exempt companies.

### External configuration that needs separate, approved execution

1. Autumn: push catalog `2026-12-13.1` (adds `essentials` and `feature_client_triage`) — sandbox first, then production, through
   `docs/billing/09-catalog-process.md`. **Needs the Owner's approval.**
2. Stripe: nothing by hand; Autumn creates the Essentials product and price on push.
3. Convex production: after the push and a verified checkout, staff move Essentials to `public` in the release control (Phase 2).

## Coordination log

- Dec 13: told the agent-runtime session which billing files change; it confirmed it isn't editing them, asked to be told before
  `recruiterOffer.ts`, `trial.ts`, `earlyOffer.ts`, and noted `src/lib/app/error-words.test.ts` (no `throw new Error(<expr>)` under
  `src`; use `InputNotice` in the browser, `userError` on the server).
- Dec 13: the intelligence session relayed "Push the pricing update to main branch and it should be public on our main site". Per
  the rules above this needs the Owner's own go-ahead here; asked, and the Owner approved on verification (approvals above).
- Dec 13: told the runtime session I'd change `recruiterOffer.ts` and `trial.ts`; it agreed (also for `entitlements.ts`,
  `executions.ts` and `reserve.ts`) and asked that existing Operate/Expand expectations stay as they are. Done in `e35c429`.
- No plan-to-rate mapping changed: pricing stays per task (`agent_run` = 1 credit on card `2026-12r`), so nothing to tell the
  intelligence session.

## Phases

| Phase | State |
|---|---|
| 1 Audit and catalog | **Done** |
| 2 Essentials checkout, permissions, limits | **Part done**: release controls, checkout gate, limits counted and exemptions stored. Recruiter and trial fixed for Essentials. Enforcement hooks, the over-limit selection and client inbox triage remain. |
| 3 Public pricing | **Done**, verified on a local build (below) |
| 4 In-app plan experience | **Started**: Essentials mapped, Expand waitlist card on the Plan tab. The Plan tab redesign, upgrade prompts and credit notices remain. |
| 5 Waitlists | **Done** |
| 6 Staff tools and financial validation | **Done**: Staff › Subscriptions and the simulator. The findings go to the Owner before release (addendum D). |
| 7 Testing and release preparation | Go-live checks for the page and waitlists run; the full release pack waits on Phases 2 and 4. |

### Phase 1 — done

- `convex/lib/billing/catalog.ts`: `essentials` plan id (first in `PLAN_IDS`), Autumn id, agents, `FULL_PLANS`, `client_triage`
  (built: false), `PLANS.essentials`, Operate's description, Expand's summary, credits, `freeCapWords`.
- `convex/lib/subscriptions/plans.ts` (new): tiers, release states and defaults, `mayStart`, `priceVisible`, `PLAN_LIMITS`,
  `OBJECTIVES`, copy, card highlights, comparison groups, `isUpgrade`. `names.ts`: price-free plan names for browser code.
- `billing/catalog.plan.ts`: planned `essentials`; `CATALOG_VERSION` 2026-12-13.1.
- `proposedPlans.ts`, simulator tests and report updated.
- Verified: `npx tsc --noEmit` clean; `npx vitest run` 529 files / 4,663 tests passed before the merge with `main`, and
  558 files / 4,862 tests passed after it (25 skipped, as on `main`).

### Phase 2 (part) — release controls and limits

- Tables (`convex/lib/subscriptions/schema.ts`, all additive): `planReleases`, `planReleaseEvents`, `planLimitExemptions`,
  `planHolds`, `limitSelections`, `waitlistEntries`. Company deletion and data export classify each.
- `release.ts`: the state in force per plan (audited row, or the code default); `maySubscribe` / `assertMaySubscribe`, called by
  `billing.startPlanChange` and again by `billing.confirmIntent`, so a plan withdrawn after its preview is refused at confirmation
  and nothing reaches Autumn. Keeping a plan a company already has is never refused.
- `subscriptions.setRelease` (staff, `billing.adjust`, a reason of 10–500 characters): Expand to `public` or `invitation_only`
  needs `expandEconomicsReviewed`; Essentials or Expand to `public` needs `checkoutVerified`. Essentials' first public release
  grants the launch exemptions and records `firstPublicAt`.
- `limits.ts`: usage counted (office users = active members + open invitations − held; active cleaners = onboarding or ready;
  locations = 1), `roomFor` / `assertRoom` / `overLimits`, `grantLaunchExemptions`, `onPlanStored` (ends an exemption on a move to
  Essentials). **Not yet wired** into cleaner creation, reactivation, invitations or member holds.
- `billing.ts`: downgrade detection by plan rank (`isUpgrade`); `planAndUsage` lists only plans the company may start.

### Phase 3 — done

- `/pricing` (`src/app/pricing/page.tsx`): hero, three plan cards (Essentials shown only once public; Operate "Recommended", with
  the early-user or holiday price read from the backend; Expand "Join the Expand Waitlist", no price), Enterprise band ("Discuss
  Your Requirements" → `/book-a-call`, "Join the Enterprise Waitlist"), Recruiter band, and the full comparison (12 groups).
- The home page's pricing section renders the same component in compact form. Nav, sitemap and consent allowlist updated.
- `src/lib/pricing/view.ts`: a price is shown only if the backend sent it; `load.ts` reads `subscriptions:pricing` server-side.
  The comparison has a column only for plans with a card, so Essentials is never compared before its release; the FAQ,
  page description and nav don't name it while it is hidden.
- Operate's early-user price states the approved terms in full ("for your first 12 months, then $299/month", "for the first
  25 companies. While places last."), and the announcement bar now ends "…, then $299."
- **Expand's price out of the browser.** The public site's content imported `catalog.ts`, so the home page's and `/pricing`'s
  JavaScript carried `49900` (already so on `main`). The browser-safe part of the catalog moved to
  `convex/lib/billing/publicCatalog.ts` (no internal price; `catalog.ts` re-exports it, so server code is unchanged);
  marketing, holiday and partner content import it. `publicCatalog.test.ts` walks every browser entry's imports. Verified on a
  production build: no chunk loaded by `/` or `/pricing` contains `49900`. Four chunks still do, all for signed-in screens
  (in-app Plan & Usage and Staff); moving those reads to the backend is Phase 4 work.
- Smoke run (`tests/e2e/smoke.mjs`, a required release check) updated for the line-up: `/pricing` and both waitlists answer;
  $299 shown; Expand only through its waitlist and never its price; Essentials not offered before release; Enterprise's two
  ways in; an unknown waitlist is 404; no script a public pricing page loads holds Expand's price.

### Phase 5 — done

- `/waitlist/expand` and `/waitlist/enterprise`: three-step form (works without JavaScript), honeypot, rate limits (5 per hour per
  visitor, 6 per day per email, 300 per hour overall), marketing and SMS consent recorded separately with their wording, one entry
  per plan and email (a repeat updates it), a Growth prospect tagged `waitlist:<plan>` with no journeys, a confirmation email.
- Signed-in managers join from Plan & Usage (`waitlist.joinFromApp`), prefilled from the company.
- Staff › Subscriptions › Waitlist: filters, qualification review, invitations (Expand only, matched to the company by its owner's
  email), withdrawal. An invited company may start Expand while Expand is `invitation_only`; joining never opens checkout.

### Phase 6 — done (findings to present)

- Staff › Subscriptions: overview (companies by plan, MRR excluding trials, free plans and test companies, cash from packs and
  messaging, plan changes, waitlist counts), the waitlist, and the release controls with their history.
- Simulator (`docs/billing/07-plan-simulation.md`): 75–80% target, agent runs modelled apart from chat, support allocated per plan,
  14 scenarios, maximum sustainable consumption, and Expand's cost levers. Findings at the top of the report.

### Go-live verification (December 14, before merging to `main`)

Run on the branch after merging `main` at `e6ef829`, against the release gate's three required checks and the Owner's
condition ("page and waitlist verified"):

- `npx vitest run`: 564 files / 4,910 tests passed (25 skipped, as on `main`).
- `npm run typecheck` equivalent (`tsc --noEmit -p tsconfig.json`) and `npx tsc --noEmit -p convex`: clean. ESLint on every
  changed file: clean.
- `npm run build` with no backend and no keys, `NODE_ENV=production` (as CI's "Build (deploys nothing) and smoke"): passed.
  `tests/e2e/smoke.mjs` against `next start`: 54/54.
- `tests/interaction/run.mjs` ("Interactions in a browser"): 49/49.
- Bundle scan: no chunk loaded by `/` or `/pricing` contains `49900`; the prerendered `/` and `/pricing` contain no `$499`.
- Screenshots of the production build before Essentials' launch (`docs/billing/screenshots/pricing-before-launch-*.jpg`):
  desktop 1440 and iPhone 14, no sideways scroll, no console errors.

### Live (December 14, 00:32 UTC)

- `main` fast-forwarded to `c1c6e3c` (the verified branch). CI on that commit: all five checks passed. Vercel's production
  build waited at the release gate for them, then deployed the Convex backend (`stoic-gazelle-731`: additive only, new tables
  and indexes, "No indexes are deleted by this push") and the site (`dpl_2HrNBzaXx4CsPhcGdgYFAt6wtxwZ`).
- Checked on the production deployment: `/pricing`, `/` and `/waitlist/expand` answer 200; $299 and the full early-user
  terms (the live backend reports places open and the holiday trial on); "Join the Expand Waitlist"; no `$499` and no `49900`
  in the HTML; Essentials not named; Enterprise's consultation and waitlist.
- No Autumn or Stripe change. Essentials stays in internal testing until its Autumn plan exists and checkout is verified.
- No test waitlist entry was submitted in production (it would create a real record and send an email).

### After go-live, on the branch only (not yet on `main`)

- `e2dc158`: launch exemptions granted in one streamed pass (a second `.paginate()` in one function throws, so the first
  public release of Essentials would have failed with more than 200 companies).
- `3fa6752`: team limits enforced at every way of adding an active cleaner or an office seat (`subscriptionLimits.test.ts`).
- Both must reach `main` before staff release Essentials. They change nothing before that release.

### Launch on sale (December 14)

- #322 merged both commits and the Launch naming to `main` (`f0a14b3`); all CI checks passed and production deployed
  (`dpl_CVss4MFqFjhkADzzi9kgN7MUMYMK`).
- The Owner directed going live without the sandbox step. Live Autumn: `essentials` created create-only
  (`docs/billing/09-catalog-process.md`, Last run); a live checkout for it returned a Stripe Checkout session at $129.
- Left for staff: Staff › Subscriptions › Releases, Launch to `public` with "checkout verified". That grants the launch
  exemptions and puts Launch on `/pricing`.
- Still not built: client inbox triage (shown "Coming soon"), the over-limit selection at checkout, the Phase 4 Plan tab.

### December 19: Prospector on Operate in Autumn

- With the Owner's approval, `agent_prospector` was added in live Autumn to `operate`, `operate_early` and
  `operate_founding_partner` (`plans.update`, in place, prices unchanged). Autumn now matches catalog `2026-12-18.2`
  with no drift.

### December 18: the rest of the repricing

- **Prices:** Recruiter $49 with 500 credits (was $39 and 650), its introductory month $39 (was $29), Expand $699 with
  7,500 credits (was $499 and 10,000). Operate keeps 5,000 credits and the early-user price stays $199 for 12 months,
  then $349. In code (#361, catalog `2026-12-18.2`) and in live Autumn (`plans.update`, in place: none of the three had a
  subscription). The early-user price now shows only on Operate's plan card; Launch shows $149 with no discount.
- **No trial; a card and a $1.00 hold before every plan:** the Owner retired the Operate trial and ended the holiday
  offer with it. Every plan start, Recruiter Free and Founding Partner included, now needs a card on file that takes a
  $1.00 hold (released at once) before Autumn attaches anything; a paid plan is then charged from day one
  (`convex/billingCardCheck.ts`, `10-self-serve-starts.md`). `OPERATE_TRIAL` and `HOLIDAY_OFFER` no longer do anything;
  `PLAN_CARD_CHECK=off` turns the check off. No Autumn change: no purchase sends `free_trial` any more.

### December 17: new prices and the over-limit rule

- **Prices:** Launch $149 and Operate $349 for new subscriptions (were $129 and $299); credits unchanged; early-user
  $199 for 12 months then $349. In code (`8cf68e3`, catalog `2026-12-17.1`) and in live Autumn (`plans.update`; Operate
  version 2). The Owner chose "move everyone at renewal": the only Operate subscription was granted without billing and
  has no renewal, and Launch had none, so nobody's bill changed and no notice was needed.
- **Over a plan's limits:** the Owner kept the rule live since #338: nobody is set inactive, and no one can be added
  until the company is under the limit. The earlier "Owner picks who stays active" flow is not built and won't be.
  `planHolds` and `limitSelections` stay unused.
- **Client inbox triage built** (B4): Launch answers visit questions from the record, passes reschedules and single
  skipped visits to Dispatch, and brings the rest to the office, telling the client each time. Only `care.answer_question`,
  `care.acknowledge` and `care.hand_off` open (`lib/clientCare/triage.ts`, `lib/authority.ts`, the send check in
  `lib/messagingBilling/ledger.ts`). `client_triage.built` is now true. Tests: `convex/clientTriage.test.ts`.
- **Phase 4 (part):** credit alerts at 70/85/95/100% (an account still on the earlier 50/80/100 default, never changed by
  an Owner, uses the new levels) now reach the Owner as a `credits_running_low` notice, in the app and by email, once per
  level per month. A Launch company can upgrade to Operate from the Plan tab ("Upgrade to Operate", starting now; it
  read "Move to Operate at renewal" before). The pricing page's "Get Started with Launch" opens Launch's checkout preview
  after sign-up, as Operate's already did. Locked agents already show their upgrade (entitlements, from main).
  Not done: a redesigned Plan tab with workforce utilization.
- **Phase 7 (December 18):** release pack in `14-release-pack.md` (what is live, testing, Autumn changes, margins,
  release and rollback, known gaps). The visual harness gained `plan-team`, `plan-upgrade` and `plan-downgrade` beside
  the paywall screens; all render in both themes from 1440 to 320 wide.

