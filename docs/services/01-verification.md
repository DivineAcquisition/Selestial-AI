# Services: verification and status

What was checked, how, and what is and is not end to end. Date: November 17, 2026 (property prices added the same day; their scope and extras, and Customers & Properties, on November 18).

## Automated tests

| File | What it covers |
|---|---|
| `convex/lib/services/engine.test.ts` (49) | Determinism (same inputs in any order give the same quote); totals equal the lines shown across a grid of inputs; half-away-from-zero rounding and float noise; sub-cent area rates; band boundaries (999.99 vs 1000, top band to walkthrough); overlap, gap, drop and jump checks; hourly per cleaner vs per crew, minimums and increments; priced extras' time never billed hourly; included extras never charged; quantity caps; best-only vs stacked discounts; discount limit; unapproved or out-of-date promotions; discounts on cleaning only; minimum then rounding; recurring schedules (52.18 a year, months of 4 and 5, month-end clamping); monthly package per-visit average; demand (larger trigger, cap, off means off, needs a cap and a trigger); walkthrough and incomplete outcomes; turnover laundry, restocking billed later, window and laundry capacity warnings; profitability (margin vs markup, each pay model, floor solve with proportional costs, missing costs never zero, overhead); a starting price only for methods that have one; a property's own base price replacing only the base line (extras, rush, discounts, minimum and rounding unchanged), its time, and how it settles a size or walkthrough, an hourly service and a monthly package; an extra included at a property is free but its time is planned, one at the property's own price is charged per unit, and one the service already includes is never charged |
| `convex/lib/services/templates.test.ts` (26) | Every category has at least three templates; each template validates, prices once questions are answered, is marked illustrative and blocks publishing until confirmed; specialized work lists its requirements unconfirmed; the move-out template never charges included extras; the prices still exactly the template's are named and drop out once changed, and included extras are never listed |
| `convex/lib/services/imports.test.ts` (6) | CSV quoting; price reading to the tenth of a cent; hourly never assigned to cleaner or crew; source references; duplicate and existing-name flags; pasted text; unclear values held as illustrative |
| `convex/propertyPrices.test.ts` (9) | A property price prices visits only once the Owner approves it, replaces only the base, and the visit form reads the same price; Office cannot propose, Managers cannot approve or end; bad amounts, dates and reasons refused; it keeps its price through a catalog change, whose impact and review list it; a newer proposal replaces an older one for the same property only; approval refused when the property's price changed since; an archive request leaves proposals alone; a visit on the end date uses it and the day after does not; one reminder task two weeks before, never twice, and the price marked ended after its end date; a draft service or another company's property refused; Customers & Properties lists it under its customer; the property's tasks added to each visit's scope and checklist (also with a typed price), its extras priced its own way, unknown or unpriced extras refused, the same terms refused; a long scope kept within its limit with the property's tasks whole |
| `convex/services.test.ts` (27) | Company isolation; Office cannot draft; Managers cannot approve; costs and profitability only for the Owner; autosave revisions and stale-save conflict naming who saved; recovery at the saved step; malformed amounts refused; blockers stop submission; editing after approval returns the change; approval refused when the live version moved; scheduled publish at the start date, and cancelled by a later edit; rollback writes a new version; specialists' notes and applying a suggestion; visits priced from the live version, keeping their version, quote and price after a new version is published; stale screen price refused; missing facts and walkthroughs refused unless a price is typed; archived services refused for new visits; Settings migration once, keys kept, visits still resolve; Chat edits the same draft and a stale tab is refused; Chat submits only after approval in chat and never publishes; Office is not offered drafting tools; failed imports create nothing; drafted rows carry their source into review; free research brief with a range only from three comparable prices; web research blocked without a model says why and charges nothing; web research (with a stand-in for the search call) drops a claim citing a page it did not retrieve and charges exactly one brief; setup research starts on its own; every Chat reply carries the business, the person and the conversation's first question, still there after 44 more messages push it out of the history; a Manager's prompt leaves out the Owner's margins; research started from Chat waits for approval, links to the conversation, posts "Research ready" when it finishes, and is read with `read_research_brief`; Office can read research but not start it; Chat proposes a property price only after the person approves, never approves it, and quotes at the property with its approved price while a price the model makes up is refused as input |
| `src/components/app/services/services.test.tsx` (55) | Each page as a test backend really answered it (`tests/fixtures/serviceScreens.json`, recorded by `convex/serviceScreens.test.ts`), for each role: see "The pages" below |
| `src/lib/app/service-words.test.ts` (20) | The sentences: a card's price and unit, whether a price is a good one, what an agent's doubt says, the steps of a change, how a service runs, before and after |
| `src/lib/app/navigation.test.ts`, `settings.test.ts` | The new Company entry and its pages; every page accounted for; the old Settings page is a written-down redirect; the Settings catalog without services |

Full suite: `npx vitest run`, 77 files, 889 passed, 19 skipped (the same 19 as before this change: live-provider evaluation tests that need API keys).

`npx tsc --noEmit` passes. `npx eslint .` shows no errors; its four warnings are in existing files
(`convex/googleBusiness.ts`, `convex/portal.ts`, `src/components/app/cleaners/crews.tsx`). `next build` compiles every route.

## In a browser

This is what was checked on the pages before December 30, 2026. For today's pages see "The pages" below.

The screens in `docs/screenshots/services/` were rendered from the real components in Chromium at
1440 × 2 and as an iPhone 13. A temporary page fed them fixture data through a stand-in Convex client,
because this environment has no Convex deployment or sign-in service; the page was not committed. These
checks were scripted in that browser:

- No page errors on any screen.
- No horizontal scrolling at phone width on Services, the builder, a change review or Pricing Studio.
- From the Basics step, Tab reaches Scope and Enter opens it; the current step carries `aria-current="step"`.
- The demand-pricing switch toggles with the keyboard (Space) and reports `aria-checked`.
- Pricing Studio's one-time vs recurring comparison shows real yearly visit counts and labeled annual
  estimates.

The interface pass that cut configuration copy (tips, method cards, adjustment cards, the animated price, the
price split and margin meter, the change diff) was driven in the same way, at 1440 × 2 and as an iPhone 13:

- The method cards show examples. "More ways to price" expands and reports `aria-expanded`.
- Typing a new base price moves the total, shows "+$25.00" beside it, and updates "A usual job".
- A tip opens on click and from the keyboard (Enter), closes with Escape, and stays on screen at phone width.
- The breakdown opens. The Costs view shows the price split (its accessible name lists every part) and the margin
  meter ("55.7%. At or above your 45% target.").
- Turning on Rush with the keyboard (Space) opens its fields. Demand pricing shows its cap tag.
- The change review shows old values struck through and lists what approving does.
- No sideways scrolling at phone width on the builder, the Extras step or the change review. No console errors.

A second pass (extras as rows, the step rail, template prices, the setup checklist, the version timeline,
the research price strip) was driven the same way:

- Extras are folded rows, and one opens its fields.
- The step rail marks clean steps.
- Review lists the template's prices without the one the owner changed, and "Change in Pricing" jumps there.
- The first visit shows "0 of 4 done".
- Versions read as a timeline.
- The research strip's accessible name lists every price and the starting-price marker.
- On a phone, the progress bar reads "Step 3 of 6".
- No sideways scrolling at phone width on the builder, Extras, Review, the first visit, a live service or a
  brief. No console errors.

Research in Chat was driven the same way:

- The composer sits exactly centered across the page and in view without scrolling, and has focus.
- It is Chat's own composer, with send and attach.
- A starter idea fills it, and Enter opens the new conversation at `/app/chat/<id>`.
- Research chats link to their conversations, and briefs say where they started.
- It fits at phone width with no sideways scrolling, and there are no console errors.

Property prices were driven the same way:

- The panel lists properties with their own price. A due review stands out, and a price that kept its
  price through a service change says so.
- What waits for the Owner links to its review.
- The form prices the service's example job at the property and elsewhere. A date field appears for a
  review or end date. Sending without a reason says what is missing, and the base price's tip opens.
- The review names the property and customer and shows one approve button, with no customer-notice
  details that do not apply. A replacement shows the current price struck through.
- A catalog change's review lists the properties that keep their own price.
- The visit form says the property has its own base price, and the breakdown uses it.
- No sideways scrolling at phone width on the service page, the form or the review. No console errors.
- On November 18, the same way:
  - "Change" carries a property's tasks and extras into the form.
  - "Its own price here" asks for the price.
  - The review lists the tasks and the extras against the service's price.
  - Customers & Properties lists each customer's property prices, linked to their services.
  - No sideways scrolling at phone width on any of them, and no console errors.
  - The pass found an extra's price field too narrow for "per window", which was widened.

That pass found the review-or-end date field sharing its name with the "Review date" option, which a
screen reader would announce twice. The date field is now "Day to review it" or "Last day at this price".
It also moved Change and End beside each other on phones.

That pass also found sideways scrolling on phones, caused by the step rail's screen-reader labels sitting
outside a positioned parent inside its scrolling list. The step buttons are positioned now.

Screenshots also found and fixed:

- a squeezed set of stat tiles in the narrow preview column (they now follow the column's width);
- pale violet text, because the light theme reverses the brand scale (`text-brand-300` is used throughout now);
- extras' fields crowded four to a row in the builder column;
- a missing React key in the cost table.

Before the first commit, screenshots found and fixed three problems:

1. A too-narrow editing column at 1440.
2. Fields overflowing the Time & Team step.
3. Example jobs in a review showing "Walkthrough" when a required question was simply unanswered. Sample
   jobs now answer required questions neutrally, and the screen says what is missing.

## What works end to end

- All nine pricing methods, every modifier, recurring schedules and short-term rental turnovers, in the
  engine, the builder preview, Pricing Studio, Chat and visit creation.
- Drafting with autosave and conflict handling. Review, approval bound to the exact version, scheduling,
  publishing, returning, withdrawing, archiving and restoring, and rollback.
- The move out of Settings, with the redirect.
- Visits priced from published versions, keeping the version and quote. Checklist templates following
  published scope.
- Templates, imports, research briefs (free parts), and Chat's drafting tools.
- Property prices: proposing (workspace and Chat), the Owner's approval, visits and Chat quotes using
  them, keeping them through catalog changes, ending them, and the review and end reminders.

## The workspace redesign (November 24, 2026, since replaced)

**Automated:**

- `convex/servicesWorkspace.test.ts` (11 tests):
  - Selestial's conversation beside a service is found again only by the person who started it.
  - An answer for a draft that moved after the person asked changes nothing, and the model is told why.
  - An answer's own earlier edits don't count as moved.
  - Each edit is recorded part by part.
  - Undo puts back only parts that still hold Selestial's value, and names what it kept. A second Undo
    changes nothing, and Office can read edits but not undo them.
  - `reviewPreview` says what publishing does without promising blanket grandfathering.
  - `publishDraft`:
    - publishes exactly the revision reviewed;
    - refuses a stale screen and a Manager;
    - finds nothing to do on a retry;
    - won't publish example prices.
  - Tenant isolation holds for both. `startingPoint` and catalog card fields are covered too.
- `src/components/app/services/services.test.tsx`:
  - the main page's actions;
  - tool pages with a way back;
  - the first visit with Set up with Selestial, the two pricing paths and provenance with a conflict;
  - honest background preparation;
  - cards with "No price yet", the first blocker and booking words;
  - the prepared-drafts lead;
  - the one-page editor's sections, rail and More options;
  - Review & publish for the Owner, Submit for review for a Manager, and a review that is behind the
    screen.

**In a browser:** this was a temporary page with a fake Convex client, not committed.

- The main page, the first visit, the editor with the Selestial panel, Review & publish and Review services
  were captured at 1400px and 390px, with no horizontal scroll and no console errors.
- The phone sheet for Review & publish was opened and captured.
- axe (WCAG 2.2 AA) was run in light and dark. Contrast in the new screens was fixed. Two findings remain
  in shared selection components used across the app: a 12px method-card description at 4.46:1 on its
  selected tint, and an accent text link at 3.19:1 in dark mode.

**Not verified:** a live Convex run of the Selestial panel against a real model, and Set up with Selestial
against a real onboarding. Both reuse paths that are already tested.

## The pages (December 30, 2026)

The workspace above was replaced by the pages in `00-architecture.md`. What was checked:

- `convex/serviceScreens.test.ts` (4) runs one made-up company through every moment (first visit, waiting, several, an
  agent not sure, clear, changing, a Manager, office staff) and records what the server answers. The page tests and the
  browser checks read those answers, so they can't drift from the server.
- `src/components/app/services/services.test.tsx` (55): no price is never $0; only the Owner is offered a yes; a doubt is
  looked at first; the first visit with its facts and two answers that don't match; every page read by office staff with
  nothing to change; what a new one is missing; costs only for the Owner; one change, and one that can't be said yes to
  any more; own prices for each role; a price list with its rows; market prices beside yours only when they compare.
- `node tests/visual/services.mjs` in a real browser:
  - **55 presses**, each checked for exactly what it would send. Among them: a tap never publishes and a held press does,
    for the exact change shown; a slow save is never taken for someone else's; two people changing one service; a half-typed
    amount is never saved; what was typed is kept when the page is left at once; starting on a date; stopping one and
    bringing it back; the questions about costs; older links.
  - **102 accessibility scans** (axe, WCAG 2.2 AA): every page and window, light on a computer and dark on a phone.
  - No page was wider than its screen, and none reported an error.

**Not checked:** a live company with these pages, and Selestial's answers on them against a real model. The paths they use
(`chat.send`, `edit_service_draft`) are unchanged and tested.

## Price lists organized by Selestial (December 30, 2026)

- `convex/lib/services/arrange.test.ts`, `convex/services.test.ts` (imports) and `services.test.tsx` cover the tagging, every
  check on the answer, exact prices at each size's edges, drafting, replacing untouched one-row drafts, late answers,
  roles and other companies, and the page that shows what it found.
- **Against the real model**, through OpenRouter, on a made-up grid shaped like the first live file and on a messy pasted
  list: every price landed on the right service and size, all extras were found, and an instruction hidden in the list was
  not followed. The first pasted run read ".12 a sq ft" as $12 and bedrooms as square feet; both are fixed and tested. The
  fixed version was run again on both.
- **In a browser** (a temporary page with a stand-in Convex client, 1280 and 390 wide): no sideways scrolling, no errors.
- **Not checked:** a live import in a deployed workspace.

## What is not verified or not built

- **The live web search call.** No Anthropic key was available. The request follows the installed SDK's
  types for `web_search_20260209`, and the code around it was tested with a stand-in.
- **Autumn.** No key was available. Research billing was exercised against the existing fake Autumn.
  Production needs `BILLING_RATE_CARD=2026-11b` for research briefs to have a rate; under `2026-11` they are
  refused with that reason.
- **Codegen.** `convex/_generated/api.d.ts` was regenerated locally to match codegen's output. Run
  `npx convex codegen` against a deployment before publishing the backend.
- **Not built:**
  - a customer booking flow, a customer portal and payments;
  - sync to outside systems: none is connected, so no sync status is shown or claimed;
  - repricing existing recurring customers, as its own workflow;
  - a page per customer or per property (property prices are listed on the customer's row instead);
  - reading PDFs or photos of price lists;
  - Sales and Retention contributions, which wait for those agents.
- Dark mode was not reviewed: the app ships light only.
