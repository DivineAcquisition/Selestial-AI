# Agent autonomy: implementation checklist

Branch `claude/agent-autonomy-1797613558` (from `main` at `5112add2`). Nothing here is merged or deployed. Every
"verified" below means locally exercised with convex-test / vitest / real Chromium against fixtures: no live provider,
no real messages, no spend.

| # | Workstream | Shipped (paths) | Checks | Result | Strongest verification | Remaining / external dependency |
|---|---|---|---|---|---|---|
| 1 | Capability reconciliation | `convex/lib/controls/resolve.ts` (resolveAction, capabilityMatrix, typed blockers), `agents/tools/marketing.ts` `prepare_marketing_step`, fixes in `lib/quality/workflow.ts`, `prospectorWork.ts`, `marketingWork.ts`, `lib/controls/capabilities.ts` | `convex/lib/controls/resolve.test.ts` | 7/7 | Locally exercised | Prospector typed sequence-request tool; resolver not yet shown in Agent Controls UI or prompts |
| 2 | Standing authority | `lib/controls/grants.ts`, `convex/standingGrants.ts`, gate step 7b (`agents/runtime/gate.ts`), tables in `lib/controls/schema.ts` | `convex/standingGrants.test.ts` | 5/5 | Locally exercised | Agent Controls screen for grants; outsider (low-risk external) actions; record/segment/territory scope |
| 3 | Sequential and parallel work | `lib/objectives/graph.ts`, `lib/objectives/order.ts`, `objectiveStepStates`, team plan in `lib/objectives/plan.ts`, detail query | `convex/objectivesOrder.test.ts`, `objectivesTeam.test.ts` | 4/4, 8/8 | Locally exercised | Per-step measured subgoals beyond capacity; typed handoff completion results; area-scoped capacity; invalidation on booking cancel |
| 4 | Open-ended objectives | `lib/objectives/compose.ts` (interpret, exclusions, DST-safe reports), `composeSchema.ts`, `research.ts` (assessment deliverable, `submit_assessment_section`), Sales area/focus/ad ceiling in `plan.ts`, area-filtered measure in `sales.ts`, scheduled updates in `engine.ts`, chat `compose_objective`, update schedule on the objective page | `convex/objectivesCompose.test.ts` | 9/9 | Locally exercised | Visual plan diff and per-assumption editing on the card; reporting to email or text (in-app only today); replanning inside approved scope on business events |
| 5 | Grok research provider | `lib/research/grok.ts` (request, parsing, citation validation, dedupe, conflicts, cost; checked against docs.grok.com 2026-12-19), `lib/research/start.ts` (rollout, key, cache, charge as one `research_brief`), `convex/grokResearch.ts` (action, settle, runs query), `lib/research/tools.ts` (`research_public` for Prospector and Marketing, `read_research`) | `convex/grokResearch.test.ts` | 5/5 | Provider simulated (mocked Responses API) | **External**: XAI_API_KEY not set; GROK_RESEARCH=on not set; live endpoint is `api.grok.com` (not the `api.x.ai` allowed earlier). Source drawer UI not built. `max_turns` bounds turns, not searches: searches over 5 are flagged `overUnit` for staff, not billed extra |
| 6 | Provider readiness | `convex/lib/providers/readiness.ts` (10 providers, 7 states, who acts, missing requirement, affected actions, repair link, vendor checklist from code scopes and served routes), `convex/providerReadiness.ts` (report, safe retest, vendor applications), Settings → Connected apps panel | `convex/providerReadiness.test.ts` | 6/6 | Locally exercised | **External decisions, each pending**: Google OAuth verification (restricted Gmail scopes) and Ads developer token; Meta app review (pages_manage_posts, instagram_content_publish); Apollo partner approval; Hunter product-use confirmation; an approved research-brief rate on the production price card (the card in force prices none, so Grok research is held there); Prospector task rates on that card |
| 7 | Agent journeys | Partly: Marketing can now queue approved execution from the runtime | covered by row 1 tests | — | Locally exercised | Eight end-to-end journeys and the cross-agent complaint test |
| 8 | MCP | `convex/mcpAccess.ts` (MCP tokens separate from v1 keys, per-call token/audience/person/scope checks, call log without bodies, two reads and one draft-only write), `convex/lib/mcp/schema.ts`, `src/lib/mcp/server.ts` (SDK 1.32.2, stateless Streamable HTTP), `src/app/api/mcp/route.ts` (off unless `MCP_SERVER=on`), `src/lib/mcp/outbound.ts` (destination allowlist, schema-hash review, hold on change, bounded calls) | `src/lib/mcp/mcp.test.ts` | 4/4 | Real local transport, test credentials (protocol only) | No OAuth 2.1 authorization server or protected-resource metadata document yet (tokens are Owner-issued, audience-bound bearer tokens), so clients that need OAuth discovery, including Grok Bot, are not interoperable; no Owner screen for tokens or outbound connections; outbound connections aren't stored or offered to agents yet |
| 9 | Isolated browser task | `convex/lib/browser/job.ts`, `scripts/browser-worker/extract.ts` (DNS allowlist, no proxy, GET only) | `scripts/browser-worker/extract.test.mjs` | 4/4 | Real Chromium against local fixtures | Deployed isolation (host sandbox, network policy); persisting findings for review |
| 10 | Learning and prediction | Pre-existing: `convex/lib/learning/*`, `npm run learning:eval` | `lib/learning`, `learning.test.ts`, `learningStaff.test.ts` | 41/41; eval runs | Locally exercised (synthetic) | New outcome measures (walkthroughs, campaign-linked services, callout coverage, quality corrections) |
| V | Visual system | `convex/activity.ts` (one truthful feed), Home "Right now" (`src/components/app/overview/right-now.tsx`), objective step order in `src/components/app/objectives/detail.tsx` | `convex/activity.test.ts` | 4/4 | Locally exercised | Review drawer, handoff transitions, agent workspace inline artifacts, presenter (Prospector + multi-agent scenes, 9:16 layout), screenshots |

## Decisions superseded

- Objectives ledger D21 ("Marketing never launches or spends"): Marketing objective steps may now publish approved posts
  and create approved Google Search campaigns paused, under Agent Controls. Spending is still never a plan step. Older
  plan versions keep their draft-only actions.

## Resume here

```
npx vitest run convex/lib/controls convex/standingGrants.test.ts convex/objectivesOrder.test.ts convex/activity.test.ts scripts/browser-worker
npx tsc --noEmit -p convex/tsconfig.json && npx tsc --noEmit -p tsconfig.json
```

Next: workstream 6 (provider readiness), workstream 7 (agent journeys), the visual system and presenter.
