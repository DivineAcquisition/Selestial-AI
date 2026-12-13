# Selestial Objectives: capability map

What Objectives reuses, what it adds, and how far each agent is supported. Updated at the end of each phase.

## Reused infrastructure (nothing duplicated)

| Need | Existing piece reused | Where |
| --- | --- | --- |
| Doing work | Agent runs: `enqueueAgentRun`, the loop, catalog actions | `convex/agents/runtime/*` |
| Safety at each action | The gate (`runToolCall`, `stopReason`), approvals, loop checkpoints, plus `objectiveStop` | `gate.ts`, `approvals.ts`, `loop.ts`, `lib/objectives/guard.ts` |
| Who may use an agent | `availability` / `mayUse` | `convex/agents/chat/start.ts` |
| Messages to people | The agents' existing messaging actions (no new sender) | agent catalog |
| Billing | The run's `executionId` charge | agent runtime |
| Waking on change | `recordEvent` hooks | `convex/lib/events.ts` |
| Notices | `notifyMembers`, the `objective_update` catalog entry and email composer | `convex/lib/notify/*` |
| Periodic checks | One cron entry in the existing crons file | `convex/crons.ts` |
| Chat | The existing Selestial chat tools and message parts, and agent runtime tools | `convex/lib/chat/*`, `convex/agents/tools/*` |
| Pages | The product shell, navigation and Today | `src/app/(product)/app/*`, `src/lib/app/navigation.ts` |

## Agents

| Agent | Kind | Request types | Status |
| --- | --- | --- | --- |
| Recruiter | `recruiter.ready_cleaners`: newly ready cleaners in an area, on chosen days, for a hiring need | reach a target | **Phase 1: built and tested.** Counts cleaners marked ready with readiness eligible, baseline by record ID, a funnel from applied to ready, blockers that link to setup, approvals and decisions. Never sends offers, advances candidates or publishes jobs on its own. |
| Dispatch | coverage (share of visits covered 48 h ahead) | maintain a standard | Phase 2 |
| Sales | quotes and bookings pipeline | reach a target | Phase 3 |
| Retention | win-back / at-risk follow-up | reach a target | Phase 3 |
| Care | response standard | maintain a standard | Phase 4 |
| Quality | inspection and review standard | maintain a standard | Phase 4 |
| Marketing | campaign work (no automatic spend) | do once / reach a target | Phase 5 |
| Prospector | prospect list building | do once | Phase 5 |

A request for an unsupported kind returns a plain alternative (for example "ask Dispatch directly") rather than a
plan that cannot be measured.

## Recruiter-only access (verified)

`convex/objectives.test.ts` covers a company that has only the Recruiter: starters list only Recruiter goals, a plan
is prepared and started, and the run is limited to Recruiter actions. A company without the Recruiter is offered no
Recruiter starter and cannot start one. Office members and other companies are refused.
