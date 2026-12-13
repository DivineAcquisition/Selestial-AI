# Objectives — progress ledger

Resume from here. Each entry is verified work only; anything not yet run says so.

## Baseline

- Branch `feat/objectives` from `main` at `b0ddd269` (same commit the brief was written against). Clean worktree.
- Package manager: npm (`npm ci` OK, Node 22 locally; CI uses Node 24).
- Checks: `npx eslint --max-warnings 50`, `npm run typecheck`, `npx tsc --noEmit -p convex`, `npx vitest run`, `npm run build`, Playwright interaction suite, backend journeys (need a development Clerk key — not available in this session, so those stay **unverified** here).

## Owner decisions (asked, answered)

| # | Question | Decision |
|---|---|---|
| D1 | Delivery | Branch `feat/objectives` + draft PR. No merge. |
| D2 | Checkpoint | Keep going through all phases; this ledger records where work stopped. |
| D3 | Open product questions | Stop and ask the owner; do not guess. |
| D4 | Live sign-in checks | Use convex-test / vitest / mocked auth; list unrun live checks explicitly. |
| D5 | "Weekday" for hiring goals | Owner sets the rule per objective on the plan card (e.g. "at least N weekdays"); the card shows how many cleaners qualify before start. |
| D6 | Location scope | Match cleaner service areas to the hiring role's ZIP codes; plan card shows the ZIP list for the owner to confirm. |
| D7 | Which newly ready cleaners count | Any cleaner who newly becomes ready and matches scope (not only those from Recruiter hiring). Recruiter-sourced ones are marked as such in evidence. |
| D8 | Who creates/starts | Owners and Managers, each within existing permissions. Revenue metrics still follow role-based financial visibility. |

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

- [ ] 1. Shared contracts + Recruiter slice
- [ ] 2. Dispatch, scheduler recovery, staffing handoff, Today/onboarding/approvals/notifications
- [ ] 3. Sales + Retention
- [ ] 4. Care + Quality
- [ ] 5. Marketing + Prospector
- [ ] 6. Shared objectives and adaptation
- [ ] 7. Hardening and rollout
