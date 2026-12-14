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
- [ ] 3. Sales + Retention
- [ ] 4. Care + Quality
- [ ] 5. Marketing + Prospector
- [ ] 6. Shared objectives and adaptation
- [ ] 7. Hardening and rollout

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
- `list_objectives`/`explain_objective` are read tools, so agent chats don't get them (only write/draft tools are lent to agents).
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

