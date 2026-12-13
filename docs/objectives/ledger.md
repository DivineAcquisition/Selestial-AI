# Selestial Objectives: implementation ledger

A short record so a later session can resume accurately. Newest entry first. Architecture:
[00-architecture.md](00-architecture.md). Audit: [01-capability-map.md](01-capability-map.md).

## 13 December 2026, Phase 1: shared engine and the Recruiter hiring target (on top of `b0ddd26`)

- **Owner's decisions (asked in this session):**
  - **On for all, with kill switches.** Every company, existing ones included, sees Objectives and can create them for
    the agents its plan includes. Nothing starts without a person pressing Start. Staff can stop one company
    (`objectives.setStopped`, admin only), and the whole system stops with `OBJECTIVES_PAUSED=on`. Other agents are
    unaffected.
  - **Charge only through existing paths.** No new charge types. Reads, evaluations and reconciliation are free.
  - **Depth in phase order.** Each phase is finished to production quality before the next starts.
  - **Delivery:** commit each phase to `claude/cool-mendel-oa0f6w`, push, and keep a draft PR open so CI runs.
  - Convex `terrific-avocet-835` is the development deployment, and the only one used. `stoic-gazelle-731` is
    production and was never touched.
- **Done (backend):** tables, metrics, the kind registry, the Recruiter kind `recruiter.ready_cleaners`, the engine
  (prepare, activate, evaluate, dispatch, controls, wake on events), the run guard at the gate, approvals and loop,
  Selestial chat tools and agent tools, the `objective_update` notice, the 15-minute sweep cron, and staff switches.
- **Done (UI):** Today's "What would you like your team to accomplish?" with starters and open objectives; the plan
  card in the main chat and agent chats; `/app/objectives` with shelves; `/app/objectives/[id]` with progress,
  freshness and Check now, what needs the owner, next step, pending change, team and plan, activity, follow-up in
  chat, controls with plain-word effects, usage, evidence and history.
- **Recruiter-only access verified** before adding other kinds (see the capability map).
- **Tests:**
  - `convex/lib/objectives/metrics.test.ts`: 18 tests.
  - `convex/objectives.test.ts`: 14 end-to-end tests through the real Convex functions.
  - `src/lib/app/navigation.test.ts`: the new pages are accounted for.
  - Related suites pass: agents, chat, notifications, configuration plans and intelligence (31 files, 289 tests).
  - `tsc --noEmit -p convex` and ESLint on the changed files.
- **Not yet done in Phase 1:** browser tests and screenshots with synthetic data, and Recruiter agent home starters.
- **Next (Phase 2):** a Dispatch coverage standard (98% of visits covered 48 hours ahead), evidence windows for
  "maintain" kinds, scheduler recovery, the staffing handoff to the Recruiter, and Onboarding, Approvals and
  notification integration.
- **Blockers:** none.

### How to resume

1. `npm ci`.
2. Generate the Convex client against the development deployment only:
   `CONVEX_DEPLOY_KEY="$CONVEX_DEV_DEPLOY_KEY" npx convex codegen --typecheck disable`.
3. `npx vitest run convex/objectives.test.ts convex/lib/objectives`.
4. To add a kind: write `convex/lib/objectives/kinds/<agent>.ts` with a `KindDef`, register it in `registry.ts`, add
   its wake events, and add a scenario to `convex/objectives.test.ts`.
