# Operations platform evolution: repository audit and gap matrix

December 10, 2026. This is Phase 0 of the "autonomous operations platform" direction. It records what the repository
already does for each part of that direction, what is missing, and which phase picks it up. It was written from the
code, not from older documents. Where a document and the code disagree, the code is described.

Ownership across the two sessions working in parallel:
- **The intelligence session** owns `convex/intelligence/*`, `convex/overview.ts`, Home (`src/components/app/overview/*`),
  the Impact ledger (`convex/impact.ts`, `convex/lib/impact/*`) and this document.
- **The runtime session** owns `convex/agents/runtime/*`, plus the Recruiter free plan and trial it is building
  (`convex/lib/billing/trial.ts`, the Recruiter offer, Plan & Usage).

## Status words

| Word | Meaning |
|---|---|
| **Built and tested** | In the code and covered by automated tests (convex-test or vitest). Not proof that a provider works in production. |
| **Built, off** | In the code but behind a setting, a flag or a rate card that is not on. |
| **Partial** | Some of it exists. The gap column says what is missing. |
| **Missing** | Nothing in the code does it. |
| **Blocked** | Needs something outside the repository: a provider approval, an Owner decision or production configuration. |

## The five layers, against what exists

| Layer | What already carries it |
|---|---|
| 1. Owner intent | Company settings and policies (`docs/foundation/05-settings.md`), agent Playbooks, the permission catalog with four levels (`convex/lib/permissionCatalog.ts`: off, propose, execute_and_report, execute), authority limits (`convex/lib/authority.ts`). There is **no objective record**. |
| 2. Intelligence | `convex/intelligence/*`: the capacity forecast, situations, simulation, handoffs, the compute router, the Business Context Engine, decision records and continuous improvement. |
| 3. Execution | The agent runtime (`convex/agents/runtime/*`, tools in `convex/agents/tools`, triggers in `convex/agents/triggers`). Each agent's deterministic workflows. The tasks and approvals queues (`tasks`, `approvals`). |
| 4. Verification | Events (`convex/lib/events.ts`, `eventWords.ts`), task outcomes, delivery receipts, decision records, the runtime's step receipts (`agentRunSteps`). |
| 5. Improvement | The Impact ledger (`impactWork`, `impactDaily`, `impactCoverage`, `impactAssumptions`), improvement proposals and shadow experiments (`convex/intelligence/improvement*.ts`). |

## Gap matrix

| # | Capability (spec section) | What exists | Status | Gap | Phase |
|---|---|---|---|---|---|
| 1 | Home answers the five questions (10) | `convex/overview.ts` (`today`, `decisions`, `team`, `week`), Home components: briefing, situation cards, issue cards, Needs you, In progress, Recent activity, Up next, This week | Partial | No business-health rows beyond today's visits. Agent rows count tasks but don't show runtime runs, recent completions or what blocks an agent. Impact never reaches Home. A situation decided by the Owner shows twice (its card and its owner task). A Recruiter-only company's briefing talks about visits it can't have. | **1** |
| 2 | Typed situation registry (5) | `situations` table, one kind (`capacity_shortfall`), with key, severity, reliability, evidence, close conditions, owner task, decision record | Partial | No registry of kinds. The other 30 situation types named in the spec don't exist. Many of the conditions are already tracked elsewhere as tasks, cases or issues: Sales follow-ups, Retention cases, Quality cases, Care requests, operations issues. Situations should summarise them, not copy them. | 2 |
| 3 | Platform and integration situations (5) | `convex/operations*` issues (incidents, uncertain messages) shown as issue cards on Home and beside the work they affect | Built and tested | They are a separate list, not situations. The registry should point at them rather than re-detect them. | 2 |
| 4 | Coordination registry (6) | `convex/intelligence/handoffs.ts`: one typed contract (`staffing_need`), depth limit, dedup key, budget, receiver task, runtime run | Partial | Contracts are written inline, and there is no registry. Workflows B to F are missing. No durable multi-stage coordination record. | 3 |
| 5 | Recruitment to readiness (6B) | Recruiter onboarding and readiness, cleaner eligibility checks in Dispatch | Built and tested | No handoff record. Dispatch reads eligibility directly, so it is safe but invisible as coordination. | 3 |
| 6 | Company objectives (8) | Nothing | Missing | No objective table, lifecycle or link to tasks, handoffs and approvals. | 3 |
| 7 | Chief of Operations in Company Chat (7, 9) | Company Chat (`convex/chat.ts`, `chatRuns.ts`, `lib/chat/*`), team tools (`lib/chat/agentTeamTools.ts`), chat situations from the context engine, artifacts and confirmations | Partial | Ask works on verified records. Plan and Coordinate have no objective record behind them, so there are no plan cards, responsibility cards or progress. | 4 |
| 8 | Operational Autonomy Index (11, 12) | Impact registry `impact-2026-12-v1`: eligible completed work, counted once per business key, outcome vs activity, versioned assumptions, coverage | Partial | No attribution of who completed the work (agent alone, agent with a person, person alone). No eligible-but-failed or blocked counts, no departmental autonomy, no methodology version for autonomy. | 5 |
| 9 | Impact on Home and in Chat (10E, 12) | Impact report, Owner only, in Settings › Plan & usage › Impact | Partial | Not on Home or in Chat. | **1** (Home), 4 (Chat) |
| 10 | Simpler agent overviews (13) | Agent overviews in four parts (UX rollout, December 9), Playbooks with everyday and detailed sections, guided components in `src/components/app/agentic` | Built and tested | Overviews don't yet say what blocks the agent or what it recommends next from the intelligence layer. | 1 (blocked reasons), 6 |
| 11 | Agent activation (14) | Recruiter guided onboarding (`recruiterOnboarding.ts`), activation (`convex/lib/activation`, `docs/onboarding/01-activation.md`), setup (`lib/setup`), configure (`lib/configure`) | Partial | Only Recruiter has the full guided path. "Verified first meaningful outcome" is not recorded per agent. | 6 |
| 12 | Recruiter trial without a card (15) | The runtime session is building Recruiter Free and a trial (`lib/billing/trial.ts`) | In progress elsewhere | Left to that session. | — |
| 13 | Land and expand (16) | Recruiter-only plan scope (`billing.planScope`), locked agents on Home ("Expand your AI team"), entitlements | Partial | Expansion is a static list, not based on the company's own situations. | 6 |
| 14 | Interoperability (17) | Jobber: sync, findings, proposed writes behind permission levels that start at off (`convex/jobber*.ts`, `docs/integrations/jobber/*`). HighLevel: ingest and send, Selestial owns the schedule (`docs/integrations/highlevel.md`). Housecall Pro: connector. BookingKoala, Jobber and Housecall Pro **file imports** in guided migration (`convex/migration.ts`). | Built and tested (mocked providers) | **BookingKoala is an import from an exported file, not an integration**, and must not be described as one. No single cross-integration ownership table. | 7 |
| 15 | Earned autonomy (18) | Four levels, hard ceilings, decision records, runtime receipts, approval history | Partial | No recommendation to raise a level from approval history. Levels are never raised automatically, which must stay true. | 5 or 7 |
| 16 | Business Context Engine (19) | `convex/intelligence/context.ts`: typed sections, lanes, budgets, freshness, sources. Used by Company Chat and runtime runs. | Built and tested | No objectives, commitments or hiring-readiness sections. | 3, 4 |
| 17 | Continuous improvement (20) | Platform proposals and shadow experiments (staff only, governed, never self-applying) | Built and tested | No company-specific recommendations shown to the Owner. | 7 |
| 18 | Runtime economics (21) | Compute router (four levels), budgets, step limits, 1 credit per finished run on `2026-12r` (in force in production since December 10, 2026), lapsed-hold reopening | Built and tested | Objectives and coordination workflows will need their own budgets when they exist. | 3 |

## Facts the later phases rely on

- **Tasks and approvals are the work queue.** `tasks` (statuses open, waiting, needs_decision, done) and `approvals` (pending, decided). Home, Approvals and agent pages all read them. A new feature must link to them, not copy them.
- **A task covered by a pending approval is shown once, as the approval** (`openDecisions` in `convex/overview.ts`). Phase 1 applies the same rule to situations.
- **Entitlements** come from `agentVerdict` (`convex/lib/billing/access.ts`). An agent outside the plan is shown locked, never as working.
- **Recruiter-only companies** (`billing.planScope`) see the Team department only. Home must not show them operations they can't have.
- **Impact is Owner only** (`ownerQuery`). Anything built on it stays Owner only.
- **Runtime runs** (`agentRuns`: queued, running, waiting_approval, done, failed, stopped) are listed for Managers and Owners (`agentRuntime.runs`).

## Phase 1 scope (this change)

Home, with the existing sections kept in the order the Owner acts on them:
1. **Needs you, once.** A decision that belongs to an open situation is shown on the situation's card and not again
   under Needs you. The Approvals page still lists it, marked with the situation it belongs to.
2. **Business health.** One compact row per area the company has and the person may see: sales inquiries waiting,
   coverage of the next seven days, recruiting, customer issues, quality cases, connections. Each row is counted from
   the record and links to where the work is. An area the plan doesn't include isn't shown.
3. **Agent execution.** Each agent row adds what its runtime runs are doing (running, waiting for approval, failed in
   the last day), what it completed today, and what is stopping it (paused, not in the plan, not released). An agent
   with nothing open is never labelled as working.
4. **Impact on Home.** For the Owner: the last seven days of completed work from the Impact ledger, using the same
   calculation as the report. It shows estimated hours, never as payroll saved, and links to the report. It says when
   the count is still incomplete.
5. **A Recruiter-only briefing.** No visit lines for a company that can't have visits. It talks about recruiting instead.

Not in Phase 1: new situation types (Phase 2), objectives (Phase 3), plan cards in Chat (Phase 4), the autonomy index
(Phase 5).
