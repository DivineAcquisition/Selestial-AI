# Objectives — progress ledger

Resume from here. Each entry is verified work only; anything not yet run says so.

## Baseline

- Branch `feat/objectives` from `main` at `b0ddd269` (same commit the brief was written against). Clean worktree.
- Package manager: npm (`npm ci` OK, Node 22 locally; CI uses Node 24).
- Checks: `npx eslint --max-warnings 50`, `npm run typecheck`, `npx tsc --noEmit -p convex`, `npx vitest run`, `npm run build`, Playwright interaction suite, backend journeys (need a development Clerk key — not available in this session, so those stay **unverified** here).

## Owner decisions (asked, answered)

| # | Question | Decision |
|---|---|---|
| D1 | Delivery (revised 13 Dec 2026, see D16) | ~~Branch `feat/objectives` + draft PR. No merge.~~ Superseded by D16. |
| D2 | Checkpoint | Keep going through all phases; this ledger records where work stopped. |
| D3 | Open product questions | Stop and ask the owner; do not guess. |
| D4 | Live sign-in checks | Use convex-test / vitest / mocked auth; list unrun live checks explicitly. |
| D5 | "Weekday" for hiring goals | Owner sets the rule per objective on the plan card (e.g. "at least N weekdays"); the card shows how many cleaners qualify before start. |
| D6 | Location scope | Match cleaner service areas to the hiring role's ZIP codes; plan card shows the ZIP list for the owner to confirm. |
| D7 | Which newly ready cleaners count | Any cleaner who newly becomes ready and matches scope (not only those from Recruiter hiring). Recruiter-sourced ones are marked as such in evidence. |
| D8 | Who creates/starts | Owners and Managers, each within existing permissions. Revenue metrics still follow role-based financial visibility. |
| D9 | Recruiter-only entry point | Company Chat isn't on the Recruiter plan, so Today's entry opens Recruiter's own agent chat with the request pre-filled (editable, never auto-sent). |
| D10 | Chat drafts | A plan described in chat is saved as a draft at once (live card, survives reload), labelled "Not started"; nothing runs until Start objective. |
| D12 | Coverage window | Rolling 7 days of visit checkpoints. |
| D13 | Visits cancelled/moved after their mark | The result recorded at the mark stands; a moved visit still ahead gets its own check at the new time. |
| D14 | Late bookings (inside the lead time) | Kept out of the percentage, recorded as "booked late". |
| D15 | Coverage alerts | When the rolling level is under target (once a day), or a visit inside the window has no cleaner and no offer out (once per visit). |
| D11 | Rollout (revised 13 Dec 2026) | **On for every company, with kill switches.** No settings row means on; nothing starts without a person pressing Start. Selestial staff can switch one company off (`objectives.setAvailability`, admin only, with a reason, recorded as `objectives.disabled`/`objectives.enabled`, shown in the staff console). The Owner can stop objective work from the Objectives page (`objectives.setStopped`). `OBJECTIVES_PAUSED=1` halts all objective work and starts on the deployment. Each blocks objective-owned work and new starts only. |
| D16 | Delivery and ownership (13 Dec 2026) | One session owns Objectives from #318 through phase 7. Each phase lands as its own PR and is merged once CI is green and checked; merging deploys it. The staff off switch, the Owner's stop and `OBJECTIVES_PAUSED=1` stay the way to halt it. |
| D17 | Live behaviour (13 Dec 2026) | Built and proven with provider doubles and convex-test. No real messages, charges or ads. Each phase lists exactly which live behaviour stayed unverified. |
| D18 | Money on objectives (14 Dec 2026) | Follows the app's role-based financial visibility: amounts are the Owner's. Only the Owner plans, starts or changes a revenue objective. Others who can see it get its state, health, blockers and progress as a share of the target (`unit: "share"`), with dollar figures in words replaced; they can still pause or stop it. |
| D19 | Care's response clock (14 Dec 2026, default chosen in phase 4; the Owner can change it) | Runs on the company's **booking hours** (Business settings), on its own time zone; with no hours set the plan asks for them instead of counting nights. It stops at the first reply that reached the client (a care step whose message was accepted); an automatic acknowledgment, a relay, a hand-off or a failed send never stops it, a call a person logs on the request (Care's "Log a call") stops it at the time of the call when they spoke with the client (a voicemail or no answer doesn't; added 17 Dec 2026), and a resolution with nothing on record before it stops it at the resolution. Each request's result stands once known. Complaints, urgent requests, staff-entered requests and messages that needed no reply are left out, with why. |
| D20 | Quality's review standard (14 Dec 2026, default chosen in phase 4) | Each done visit is checked once, at the crew's done report + H hours (default 24), from its latest review round: counted only when the review ran and no required photo or answer is missing. Missing evidence at the mark stays an exception, as D13 does for coverage. Imported visits are left out. |
| D21 | Acquisition counts (14 Dec 2026, defaults chosen in phase 5) | Marketing counts a visit or a confirmed booking whose own record carries a launched campaign's tracking code, first touched after the start, each record once; ready (approved, not launched) and live campaigns are shown, never counted, and Marketing never launches or spends. Prospector counts each business once, at its first walkthrough saved with a time after its handoff to Sales and after the start; it can't start while Prospector's own gate is closed (setup confirmed, first email approved, sender name and postal address set, outreach not paused) and never changes Prospector's limit or outreach level. |
| D22 | Adaptation limits (14 Dec 2026, defaults chosen in phase 6) | Selestial suggests at most one change when an objective is behind: a later date that matches the pace so far, or, for Sales with nothing counted yet, discounts inside the company's own rules. It never applies a change, never adds an agent, action, budget or audience, and a suggestion is cleared by any new plan version. One active or paused objective per measure (hiring: per role or ZIP code); tensions with other work are noted, not blocked. A pause can carry a date and resumes at the start of that day on the company's clock. |
| D23 | Daily run cap (14 Dec 2026, default chosen in phase 7) | A company's objectives start at most 48 agent runs in any 24 hours across every objective, on top of each step's budget; `OBJECTIVES_DAILY_RUN_CAP` (1 to 500) overrides it for the deployment. At the cap the objective logs it once a day and keeps measuring. |

## Audit (reference commit b0ddd269)

| Area | Where | Status | Notes / integration point |
|---|---|---|---|
| Auth & tenancy | `convex/lib/builders.ts` (`companyQuery/Mutation`, `managerQuery/Mutation`, `ownerQuery/Mutation`, plan/lock/closing refusals, `RECRUITER_ONLY_WORDS`) | located | All objective functions use `managerQuery/managerMutation`; workers re-derive company + member. |
| Agent runs | `convex/agents/runtime/schema.ts` (`agentRuns` with `entityKey`, `dedupKey`, `allowedActions`, `requestedBy`, charge fields) | located | Objective dispatch = an agent run with `allowedActions` from the assignment and a deterministic `dedupKey`. Add optional `objectiveId`. |
| Gate / approvals | `convex/agents/runtime/gate.ts`, `approvals` | located | Objectives never bypass; existing levels win. |
| Chat delegation | `convex/lib/chat/agentTeamTools.ts` (`team_status`, `hand_to_agent`), `convex/agents/chat/start.ts` | located | Add objective chat tools beside these. |
| Action outcomes | `convex/intelligence/outcomes.ts`, `outcomeRecords`, `convex/agentOutcomes.ts` | located | Per-action records; objectives link to them as evidence, do not replace them. |
| Hiring | `convex/lib/recruiter/schema.ts` (`hiringNeeds` with `coverageAreas`, `openings`, `formId`; `applications` stages; `hiringOffers`; `onboardingHandoffs` → creates cleaner in onboarding) | located | Recruiter objective reuses a matching open hiring need. |
| Readiness | `convex/lib/cleaners/readiness.ts` (single pure function), cleaner `status` set by a person, `availabilityWindows` table | located | Measurement uses this function; never re-implements readiness. |
| Today | `src/app/(product)/app/page.tsx` → `OverviewScreen` | located | Entry point + active objectives section goes here. |
| Rollout switches | `convex/agents/runtime/settings.ts` (per-agent rollout row, company + global kill switches) | located | Objectives get their own company-scoped flag and stop switch. |
| Billing | `convex/intelligence/charging.ts`, `aiExecutions`, Autumn | located | Objectives add no new charge type; charges stay on agent runs. |

Remaining audit items are recorded per phase below as they are traced.

## Phases

- [x] 1. Shared contracts + Recruiter slice (see "Phase 1" below)
- [x] 2. Dispatch, scheduler recovery, staffing handoff, Today/onboarding/approvals/notifications
- [x] 3. Sales + Retention
- [x] 4. Care + Quality
- [x] 5. Marketing + Prospector
- [x] 6. Shared objectives and adaptation
- [x] 7. Hardening and rollout

## Phase 1 — Recruiter slice (done, verified by tests)

**Backend**
- `convex/lib/objectives/schema.ts`: `objectives`, `objectiveRevisions`, `objectiveEvidence`, `objectiveEvents`, `objectiveSettings`. Lifecycle (draft/active/paused/closed) separate from health and result. Additive only.
- `agentRuns.objective` (optional `{objectiveId, revision, step}`), passed through `enqueueAgentRun`.
- `lib/objectives/guard.ts`: objective stop checked at the runtime's three existing stop points (each loop step, each tool call, an approved action just before it runs). Paused, closed, revised or company-stopped objectives refuse their old runs' next action.
- `lib/objectives/plan.ts`: plan card from records (role reuse or question, ZIPs, weekday rule, counts by source, approvals from live permission levels, usage cap, blockers).
- `lib/objectives/recruiter.ts`: measure = ready (person-set status + shared readiness function) ∩ scope − baseline. Evidence per cleaner; reconciled out with reason if they stop being ready.
- `lib/objectives/engine.ts`: lease-guarded evaluate, idempotent evidence/events, one dispatch per step per cadence cycle within `maxRuns`, close at target/deadline, in-app notices (first result, closed).
- `convex/objectives.ts`: status, starters, preview, plan, list, detail, saveDraft (request-key idempotent), start (exact revision, stale refused, re-validated), pause, resume, cancel, revise (preview then confirm), setAvailability (staff), setStopped (owner), evaluateNow, sweep (cron every 15 min).
- Events `cleaner.status_changed`, `cleaner.requirement_accepted`, `cleaner.availability_set`, `onboarding.ready_approved` wake Recruiter objectives (`lib/events.ts` → `lib/objectives/notice.ts`).
- Chat: `plan_objective`, `list_objectives`, `explain_objective`, `start_objective` (confirm), `change_objective` (confirm); new `objective` message part; prompt guidance. Agent chats reach the write/draft tools through `use_app_action`; objective-owned runs can't (not in their allowed actions).
- Export + deletion plans cover the new tables. `/app/objectives` is a Recruiter-plan surface.

**UI**: Today section (entry, starters, active list, exceptions first), Recruiter page section, plan card (chat + draft page), `/app/objectives` list with tabs, `/app/objectives/[id]` detail (four questions, funnel, team/plan, activity with pagination and record links, evidence with corrections, usage, pause/resume/change/stop with previews, version history). Agent chat accepts `?draft=` (pre-fills, not sent).

**Tests run**: `convex/objectives.test.ts` (7), `convex/lib/objectives/rules.test.ts` (8), `src/components/app/objectives/objectives.test.tsx` (5); full vitest suite run once mid-phase (4 coverage failures found and fixed, each re-run green); `tsc -p convex` clean; eslint 0 errors (17 pre-existing warnings, none new).

**Known gaps carried forward**
- Not run: `npm run build`, Playwright interaction suite, backend journeys (need Clerk dev key, D4), visual screenshots against a live backend.
- ~~`list_objectives`/`explain_objective` are read tools, so agent chats don't get them~~ — resolved: agents reach chat read tools through `look_up`; pinned by a test (17 Dec 2026).
- No email notice type yet; objective notices are in-app (`memberNotices`). Approval notices come from the approval itself.
- Usage is shown as runs against the cap; credit amounts per run come from the existing rate card and aren't projected here.

## Phase 2 — Dispatch coverage standard (mostly done)

- `lib/objectives/dispatch.ts`: checks at each visit's mark (start − lead hours) using `coverageOf` (every place has an accepted cleaner; offers earn nothing). Level = covered ÷ eligible over 7 days, read from recorded evidence only. Fewer than 5 checks = "Too early to tell".
- Exact timing: each check schedules the next one at the next visit's mark (`runAt`, superseded wake-ups ignored via `expectedAt`); the 15-minute sweep is the fallback.
- Late bookings recorded as excluded as they appear. Misses logged once. Results stand after later cancellation/recovery (test covers both).
- Dispatch is woken only when a visit inside the window has no cleaner and no offer out (no second cadence for work Dispatch's workflow already owns), capped at 60 runs, with a visible "renew" event when used up.
- Staffing: the objective reads Dispatch's existing `capacity_shortfall` situation and explains it; it never opens a second staffing request (the existing Dispatch→Recruiter contract stays the only path).
- Recruiter-only plans: the card says Dispatch isn't included and what the owner can still do; start is refused server-side.
- UI: standards render as a level against a line, with covered/late/exceptions tiles and a per-visit strip (each with a screen-reader label); the change panel adapts (standard %, hours ahead, end date).
- Tests: 2 more Convex tests (exact checkpoint, miss stands after recovery, cancellation keeps result, late booking excluded, Dispatch woken once, Recruiter-only locked).

**Finished 14 December 2026** (branch `claude/objectives-phase-2-3`):

- **Approvals name their objective.** `approvals.objective` (optional `{ objectiveId, revision }`) is set by the runtime's
  gate from the run's objective (`agents/runtime/gate.ts` → `lib/approvalQueue.ts`, which refuses another company's
  objective). `overview.decisions` returns `objective: { id, title } | null`, same company only, and the decision
  card links "For your objective …". Office still sees no approvals.
- **A first request carried through sign-up and setup.** The public site can send `?ask=` to `/signup`; the sign-up
  page keeps it in this browser (`src/lib/app/first-request.ts`). Setup's outcome step has an optional "Anything
  specific you want done first?" field (`companySetups.firstRequest`, saved by `setup.save`, an empty string clears
  it, 500 characters at most); a carried request is saved once through the normal autosave, then the browser copy is
  dropped. Today's composer offers it back as "From your setup: … Use this" (editable, never sent by itself) until
  the company has any objective, so it can't lead to a second draft (`objectives.starters.firstRequest`).
- **Notices under each person's preferences.** Two catalog events: `objective_attention` (escalations, high: a
  decision or blocker, or a standard under its line) and `objective_result` (activity: first verified result, and
  the end). Emails are written from the objective when they go (a cleared blocker sends nothing), honour quiet hours
  and email/text preferences, and are deduplicated per fact. The in-app notice is kept. A run's own approval still
  notifies through `approval_needed`, not twice.
- **Tests**: `convex/objectives.test.ts` (13: approval names its objective and never another company's; first request
  offered back until an objective exists, cleared by an empty answer; the end plans one `objective_result` email),
  `autosave.test.ts` (first request merge/remaining).
- **Not verified live**: the email itself (provider double); a real sign-up through Clerk with `?ask=`.

## 13 December 2026: on for all, kill-switch screens, browser checks

- **Rollout** changed to D11 (revised) above. Code: `lib/objectives/guard.ts` (`objectivesOff`), `objectives.ts`
  (`status`, `setAvailability` with a note and an event, `staffStatus`, `setStopped` without a settings row),
  `objectiveSettings` gains optional `changedAt`, `changedBy` and `note` (additive). Screens: the staff console's
  "Selestial Objectives" switch (`src/components/staff/objectives-switch.tsx`) and the Owner's "Stop all objective
  work" on `/app/objectives`, each asking first and saying what it leaves alone.
- **Browser checks**: `tests/objectives/run.mjs` mounts the real Today section, Recruiter section, plan card, list
  and detail page over answers written through the real backend (`convex/objectivesScreens.test.ts` with
  `OBJECTIVES_SCREENS_OUT=tests/fixtures/objectivesScreens.json`). There are 16 checks: requests only open a chat
  and are never sent; Start sends the reviewed revision; Stop and the Owner's stop ask first; Office sees nothing; a
  Manager gets no Owner's stop; no sideways scrolling on a phone; reduced motion. It runs in CI's "Interactions in a
  browser" job. Locally it needs `PLAYWRIGHT_CHROMIUM=/opt/pw-browsers/chromium` where Playwright's own build
  isn't installed.
- **Fixes the screenshots found**: the title now reads "for the House Cleaner role", and the plan card lists each
  action that waits for approval instead of one run-on line.
- **Shared scenario**: `tests/objectivesHarness.ts` (`setup`, `cleaner`, `request`) is used by
  `convex/objectives.test.ts` and the fixture writer.
- **Tests**: `convex/objectives.test.ts` (11, including on-by-default with no row, the Owner's stop without a row,
  and the staff switch), `objectivesScreens.test.ts`, the rule and component tests, the navigation test, and the
  browser checks (16).
- **Not run here**: backend journeys (they need a Clerk development key).

## Phase 3 — Revenue: Sales and Retention (done, verified by tests; branch `claude/objectives-phase-3`)

- **Sales, `sales.net_recurring`** (`lib/objectives/sales.ts`): "add $X" (net change) or "reach $X" (total) a month
  in **scheduled recurring service value**, labelled as such: not cash collected, never a quote that hasn't become a
  recurring plan. A plan's value is its price in force today × visits per year ÷ 12, one rounding, whole cents
  (weekly 52 per weekday, every 2 weeks 26, every 4 weeks 13, monthly 12, twice monthly 24). A confirmed plan counts
  from booking even if its first visit is later; a pending one doesn't; a paused one counts nothing while paused; an
  ended one is lost. The baseline keeps each plan's value at the start, so the net is per plan: adding $5,000 and
  losing $1,000 reads $4,000. Evidence: one row per plan that moved, with the signed change, updated in place with
  the correction kept. Sales may follow up, reply with approved prices and confirm the times customers choose;
  in-band discounts only when allowed. "Keep the goal but drop discounts" is a revision (`allowDiscounts`).
- **Retention, `retention.recovered_bookings`** (`lib/objectives/retention.ts`): the cohort is fixed at the start
  (stored as the baseline's ids): active customers whose last completed visit is at least N days old (default 60),
  with nothing scheduled, leaving out anyone with an open serious concern, a held case or an open recovery case.
  Counted: a confirmed booking made after the start by a cohort customer who had a return (reactivation) case opened
  after the start and before the booking, at its own price after discount, whole cents. Shown but not counted: no
  return outreach, not confirmed, cancelled (the booking or its visit), discounted past the ceiling. It never claims
  outreach caused a booking. Retention's own send path re-checks consent, opt-outs, quiet hours and open cases at
  delivery; the objective sends nothing itself.
- **Engine**: baselines and reconcilers for both kinds; agent names from `AGENT_PROFILES` in log lines; amounts in
  the objective's unit (`amountOf`); a "read in part" event when a company has more records than one check reads;
  ending words per kind ("nothing is cancelled").
- **Visibility (D18)**: `lib/objectives/visibility.ts`; applied in `list`, `plan`, `detail` and the chat tools
  (`list_objectives`, `explain_objective`, change previews). Revising a money objective is Owner-only on the server.
- **Chat**: `plan_objective` takes the two kinds (amount in dollars, kept in cents; mode add/reach, asked when
  unclear); `change_objective` takes `amount`, `allowDiscounts`, `discountCeiling`.
- **Screens**: progress in dollars, or "N% of the way · Amounts: Owner only"; net change / still to go tiles; kind-
  specific empty evidence; the change panel takes dollars and the discount controls, and is hidden from those who
  can't change it.
- **Tests**: `convex/objectivesRevenue.test.ts` (7): cadence → monthly cents; +$5,000 −$1,000 = $4,000 net; every
  win-back counting rule; masking; Sales end to end over real recurring plans made by bookings (baseline, a new plan
  counted, an ended plan subtracted, Manager sees only the share and can't change it but can pause, discounts change
  previewed); Retention end to end (a return case then a confirmed booking counts; cancelling its visit drops it;
  the agent's instructions carry the ceiling and the complaint rule); a serious concern keeps a customer out.
- **Not done / follow-ups**: ~~a hard per-objective cap on the discount inside Retention's own offer action~~ —
  closed 17 Dec 2026 (see "Build-out, 17 Dec 2026" below); collected cash and partial refunds as separate metrics; capacity check with Dispatch on the Sales plan
  card (phase 6). **Not verified live**: real agent runs (no model calls in tests).

## Phase 4 — Service standards: Care and Quality (done, verified by tests; branch `claude/objectives-phase-4`)

- **Care, `care.first_response`** (`lib/objectives/care.ts`): "answer P% of routine requests within M business
  minutes" (default 30). Business minutes are counted on the company's booking hours in its own time zone, window by
  window in local wall-clock time, so a message after hours starts at the next opening and a daylight-saving change
  keeps 9 to 5 local (`businessMinutes`, `dueAfter`). Each request is judged once its result is known and the result
  stands (D19); requests still inside their time are watched. The next check is set to the moment the earliest
  waiting request is halfway, then due, so a miss is recorded on time rather than at the six-hourly sweep. Customer
  Care is woken only when a request is halfway with nobody on it (status new); requests waiting on the team or the
  Owner are the blocker. Reopened requests are shown on their evidence and don't change the first response.
- **Quality, `quality.review_coverage`** (`lib/objectives/quality.ts`): "review P% of completed visits within H hours,
  with the evidence the standard asks for" (D20). Open exceptions (past the mark, still no complete review) are
  shown apart; Quality is woken for them. Findings, corrections, refunds and anything about a cleaner stay with
  people; Quality's allowed actions are review, ask a cleaner for evidence and remind.
- **One standard path in the engine**: Dispatch, Care and Quality now share `settleStandard` (health against the
  line, exception-only alerts once per fact, the below-the-line notice once a day, exact next check, waking the lead
  only when it has work only it would pick up). Dispatch's behaviour is unchanged (its tests pass as before).
- **Events**: `care_request.opened`, `job.completion_reported`, `quality_review.created` and `quality_review.updated`
  wake the matching active objectives (`lib/events.ts`).
- **Lead agent**: `leadAgent(kind)` maps `care.*` to Customer Care for notices and list rows.
- **Chat**: `plan_objective` takes both kinds (`minutes`, `hours`); `change_objective` takes `minutes` and `hours`.
- **Screens**: the level tiles and per-check strip name each standard's parts (answered in time / left out / past
  the time; reviewed / imported / still missing a review); the strip reads each check's result, not its words; the
  change panel takes business minutes or hours.
- **Tests**: `convex/objectivesService.test.ts` (8): after-hours start, the weekend, a daylight-saving Monday,
  in time / late / overdue / waiting, what's left out; Quality's judgment (missing photo, waiting on evidence,
  queued, none, imported); Care end to end (no hours asks for them; a failed send and an acknowledgment don't stop
  the clock; a reopened request keeps its result; a complaint is left out; 3 of 5 is behind with one open exception;
  the next check is the halfway mark; a late reply doesn't change a recorded miss; Care woken once with only its
  actions); Quality end to end (reviewed, missing a photo, unreviewed, imported, not yet due; a photo arriving later
  closes the exception but the result stands; Quality woken once); a response-time change previewed then saved.
- **Not done / follow-ups**: a per-request first-response view on Customer Care's own screens; ~~counting a phone call
  a person logs as a reply~~ — done 17 Dec 2026 (see "Build-out, 17 Dec 2026"). **Not verified live**: real
  agent runs and real message delivery (provider doubles; no model calls in tests).

## Phase 5 — Acquisition: Marketing and Prospector (done, verified by tests; branch `claude/objectives-phase-5`)

- **Marketing, `marketing.campaign_bookings`** (`lib/objectives/marketing.ts`): "get N bookings from your campaigns by
  a date". Ready, live and booked are kept apart (D21). A booking counts through the same attribution Marketing's
  funnel uses (`marketingTouches` naming a launched campaign, then the booking session's visit or the inquiry's
  confirmed booking), first touched after the start, keyed by its visit so a booking page and an inquiry, or two
  campaigns, never count it twice. A cancelled visit or booking stops counting, with the correction kept. With nothing
  live and something ready to launch, that is the blocker and Marketing isn't woken to wait on the Owner.
- **Prospector, `prospector.walkthroughs`** (`lib/objectives/prospector.ts`): "book N walkthroughs with new commercial
  accounts by a date". Each business counts once, at its first walkthrough with a time after its handoff to Sales
  and after the start (the rule `lib/prospector/outcomes.ts` already uses); a request without a time never counts; a
  cancelled one stops counting. Outreach stays behind Prospector's own gate (`outreachGate`): the plan can't start
  while it's closed, and while running a closed gate (for example outreach paused) is the blocker and Prospector
  isn't woken. The card shows the monthly credit limit, unchanged.
- **Engine**: `reconcileItems` is the shared way a counted-items target keeps evidence (one row per item, counted or
  shown with why, corrections kept, rows no longer found switched off only after a complete read). Targets now
  carry a kind's own blocker, and a lead held up by the Owner's own step isn't woken.
- **Screens**: the detail page shows the stages side by side (ready / live / booked; handed to Sales / walkthroughs
  booked); empty states per kind; the change panel shows only target and date for these kinds.
- **Chat**: `plan_objective` takes both kinds (target = N, date or days required).
- **Tests**: `convex/objectivesAcquire.test.ts` (4): stages kept apart; Prospector's gate; Marketing end to end (a
  ready campaign with nothing live blocks; a booking through a launched campaign's link counts once even when
  touched twice; an inquiry that hasn't booked doesn't count; Marketing woken once; a cancelled visit stops counting
  with the correction); Prospector end to end (won't start until its gate is open; first walkthrough counts once per
  business; a request without a time doesn't; outreach paused becomes the blocker).
- **Not verified live**: real campaign launches on Meta or Google, real prospecting email and real agent runs
  (provider doubles; nothing published, sent or spent in tests).

## Phase 6 — The team working together and adaptation (done, verified by tests; branch `claude/objectives-phase-6`)

- **Team growth plans** (`plan.ts` `teamFor`): a Sales growth objective can ask for the team (`team: true`, chat
  `plan_objective`). Retention joins to keep current recurring customers (case messages, feedback, hand-off to Sales;
  never return offers or discounts) when there are any; Marketing joins to prepare demand only when open quotes and
  inquiries are fewer than the customers the gap needs; Dispatch's capacity is read, not run, and Recruiter joins
  only through Dispatch's existing handoff. An agent that isn't available is left out and the card says why. Each
  step is its own run with its own instructions (`goalFor`). The objective is measured once, from the recurring
  plans; the detail page shows what came in and what went out, never a per-agent claim.
- **Conflicts** (`lib/objectives/conflicts.ts`): every plan card is checked against the company's other active and
  paused objectives. A duplicate blocks (one per measure; hiring: same role or a shared ZIP code) and points at the
  existing one; the objective being started or changed is left out of its own check. More demand while visit
  coverage is under its standard, or while Dispatch sees a staffing shortage, is a note (new need kind `note`, shown
  muted, never blocking). Revenue objectives are never named in these words.
- **Constrained reassessment** (`lib/objectives/reassess.ts` `recommend`, D22): when a target is behind, the engine
  stores one suggestion for the current plan version and logs it once a day; a suggestion with a change notifies
  once per version, with no amount in the notice. The detail page shows it with "Review this change" (the normal
  change preview) and "Confirm change"; nothing is applied by Selestial. A new version clears it.
- **Explanations** (`explainWhy`): "Why is it here?" on the detail page and in `explain_objective`: pace against
  time, the level against its line, what's waiting on a person, recent setbacks and the suggestion. Computed in a
  query; reading it writes nothing (tested).
- **Pause until a date**: `objectives.pause` and chat `change_objective` take `until` (YYYY-MM-DD, future, at most
  90 days, before the end date). The sweep resumes it at the start of that day on the company's clock; if objectives
  are switched off by then it stays paused and says why. A manual resume clears the date.
- **Tests**: `convex/objectivesTeam.test.ts` (8): the pace suggestion and its limits; discounts only for Sales with
  nothing counted; the explanation lines; duplicate rules; a team growth plan end to end (Retention and Marketing
  brought in, their actions limited, one run each with team instructions, one measure, gained and lost); a tension
  noted without blocking and duplicates refused (preview and start), a running objective not conflicting with
  itself; a suggestion never applied until confirmed, reading writes nothing; pause until Thursday resumes Thursday.
  `objectives.test.tsx` checks the "Why is it here?" panel.
- **Not done / follow-ups**: per-step dependencies beyond independent steps (all team steps run alongside); a
  measured subgoal per team step (each step's part is described, the parent is the only measure). **Not verified
  live**: real agent runs (no model calls in tests).

## Phase 7 — Hardening and rollout (done, verified by tests; branch `claude/objectives-phase-7`)

- **Cost control** (D23): `dailyRunCap` and `runsToday` in `engine.ts`; `dispatchDue` checks the company's runs in the
  last 24 hours (from the activity log) before starting any step's run.
- **Telemetry**: `objectives.staffStatus` returns `health` (active by kind, paused, blocked, runs today against the
  cap, checks running late by more than 30 minutes), shown in the staff console's Selestial Objectives section. One
  JSON log line per ending (`objectives.closed`) and per cap hit (`objectives.daily_cap`), ids and outcomes only.
- **Docs**: [README.md](README.md) (what can be asked, the rules, switches, cost controls, telemetry, deployment
  checklist, rollback plan, accessibility, what isn't verified live) and [walkthrough.md](walkthrough.md) (a
  20-minute founder walkthrough on a test company).
- **Verified across surfaces**: the browser checks (`tests/objectives/run.mjs`, 16 checks at desktop and phone width,
  keyboard, reduced motion) pass on the regenerated fixture; the objectives suites (Recruiter, Dispatch, revenue,
  service standards, acquisition, team, rollout, screens) pass together.
- **Tests**: `convex/objectivesRollout.test.ts` (3): the cap setting and its bounds; at the cap no run starts, it's
  said once and progress is still read, and a day later the next round starts; staff health shows runs, kinds and a
  late check.
- **Still open for the owner**: the founder walkthrough on a test company is the first live check of real agent runs
  (D17). The CLERK_SECRET_KEY Actions secret (development instance) would turn on CI's backend journeys.

## Build-out, 17 Dec 2026 (branch `claude/objectives-buildout-17975217443658`)

- **Retention can't name a price for an objective.** The return offer already refused prices, discounts and "free"
  (`NEVER_OFFERED`); a case message (`send_check_in`) didn't. Now, for a run working for an objective, a case message
  that names a price, a discount or something free is refused in the tool's `review`, which runs again when an
  approval is carried out, so an approved draft can't slip past it either. The refusal names the objective's discount
  ceiling, which only Sales or a person applies when booking. The agent's instructions and the plan card say the same.
  Runs not working for an objective are unchanged.
- **Agents' read tools.** Confirmed that agents reach `list_objectives` and `explain_objective` through `look_up`;
  a test now pins it. A rules test pins that no objective kind lends `.app_action` and that none of their actions
  touch prices, discounts, refunds or credits.
- **A call a person logs on a Care request** (the owner chose: its own Care step a person logs). "Log a call" on a
  Care request asks how it went (spoke with the client, left a voicemail, no answer), when (just now up to 4 hours
  ago on the screen; the backend takes up to a week, never before the client wrote) and an optional note the client
  never sees. It's written as a done `call` step with the permission "Logged by a person", plus an entry in the
  request's history at the time of the call and a `care_request.call_logged` event. Nothing is sent and nothing on
  the request changes. A second click on the same call (same person, minute and outcome) finds the first. A step of
  kind `call` is never carried out; the new kind and the optional `payload.call` are additive, and old records are
  unchanged. For the first-response objective, a call where they spoke with the client stops the clock at the time of
  the call, and the evidence says "by a phone call <name> logged"; a voicemail or no answer doesn't. As with any
  reply, a request's result stands once judged: a call logged after it was judged doesn't change it.
- **Tests**: `convex/objectivesRevenue.test.ts` (pricing refusals: "20% off" refused with the ceiling, "free"
  refused, a plain message allowed, a run without an objective unaffected), `convex/agents/workspaceTools.test.ts`,
  `convex/lib/objectives/rules.test.ts`; `convex/objectivesService.test.ts` (a logged call: counted at the call's
  time when they spoke with the client, a voicemail not counted, a repeat found, a call before the client wrote or
  over a week back refused, shown on the request as a person's step and in its history);
  `convex/careScreens.test.ts` and `care.test.tsx` (the complaint fixture carries a real logged call; only that
  request's detail was refreshed in `tests/fixtures/careScreens.json`); browser checks (`tests/objectives/run.mjs`,
  now 18): on a Care request, Log a call sends nothing until they say how it went, then sends one `logCall`, and
  doesn't scroll sideways on a phone. Full vitest suite: 651 files, 5564 tests pass; `tsc -p convex` and the app typecheck clean;
  eslint clean on the changed files.
