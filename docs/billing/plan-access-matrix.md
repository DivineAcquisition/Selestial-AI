# Plan access matrix

What each plan opens, where that is enforced, and what is not enforced yet. Written December 14, 2026,
with the change that holds every agent's own workspace to the plan (`entitledBuilders`).

The catalog is the source of truth: `AGENT_CATALOG` in `convex/lib/billing/publicCatalog.ts` (agents) and
`PLAN_FEATURES` in `convex/lib/billing/catalog.ts` (features). A company's own bonuses (`agentBonuses`, for
example Quality for early users) add to its plan. Nothing in this document changes a live subscription.

## Agents by plan

| Agent | Recruiter | Launch (`essentials`) | Operate | Expand | Notes |
|---|---|---|---|---|---|
| Sales | | Yes | Yes | Yes | |
| Dispatch | | Yes | Yes | Yes | |
| Recruiter | Yes | Yes | Yes | Yes | |
| Retention | | | Yes | Yes | |
| Marketing | | | Yes | Yes | |
| Care (`customer-care`) | | | Yes | Yes | |
| Quality | | | Bonus only | Yes | Early users keep it through `agentBonuses`. |
| Prospector | | | Listed | Listed | Not released: refused on every plan until it is. See "Open decisions". |

| Feature | Plans |
|---|---|
| Creative Studio (`creative_studio`) | Operate, Expand |
| Advanced approvals, template governance | Expand |
| Client inbox triage | Launch, Operate, Expand (not built) |
| Customer portal, own domain, advanced workflows, team governance | Expand (not built) |

## Where it is enforced

| Entry point | How | State |
|---|---|---|
| An agent's background work (runs, sends, follow-ups) | `agentMayAct`, `authorityFor`, each agent's `agentState` | Enforced (before this change). |
| Recruiter-only companies using the shared workspace | `fullPlan: true` on company builders | Enforced (before this change). |
| Team seats and plan limits | Team limits (`#322`) | Enforced (before this change). |
| **Manual writes in an agent's own workspace** (screens, scripts, support sessions) | `entitledBuilders(requirement)` in `convex/lib/builders.ts`, registry in `convex/lib/billing/entitledModules.ts` | **Enforced from this change.** |
| Reads in those workspaces | Not refused | Intentional: records stay readable and exportable after a downgrade. |
| Company Chat tools, workflows, queued outbox items | Each tool's own agent check | Partly: audited per agent, not yet one shared verdict. |
| Upgrade prompts in the app (lowest eligible plan, Coming soon, waitlist) | Screens | Not built yet. |
| Staff "Effective access" view | Staff console | Not built yet. |

### The gap this change closes

Before this change a Launch company (or an Operate company, for Quality) could write directly to agents its
plan leaves out, because only the agents' own runners checked the plan:

- Retention: 21 mutations (open a case, send an offer, reconcile).
- Quality: 28 mutations across `quality`, `qualityComms`, `qualityHighLevel` (reviews, settings, Quo reading).
- Care (`clientCare`): setup, replies, cases.
- Marketing and Google Ads: most writes outside the few that already called `requireWorkspace`.
- Creative Studio uploads and generations without the feature.

Each of those modules now registers its company functions through `entitledBuilders`, so the whole module is
held to the plan, not function by function. The refusal reads, for example: "Retention isn't part of the
Launch plan. Records already here stay readable and exportable."

### What stays open on purpose

- **Reads**, on every plan.
- **Wind-down writes** (`windDown: true`): closing, withdrawing, dismissing, revoking a link, disconnecting an
  account, cancelling a run, archiving. A company that left a plan can still bring its records to rest.
  Listed in the module source next to each function.
- **Links sent to customers and cleaners** (`retentionCare`, `qualityLinks`): held by the link's purpose,
  expiry and revocation, not by the company's plan.
- **Opt-outs** (`prospectorOptOut`): always honored.
- **Background modules** (`*Work`, `*Inbox`, `prospectorSend`): held by `agentMayAct` or the agent's own
  state. These are listed in `ENTITLED_PREFIX_EXCEPTIONS` with the reason.

### No plan yet

A company with no verified plan is **not** refused in local development and the sandbox (the behavior before
this change). It **is** refused when a plan is required (`AGENT_PLAN_REQUIRED=on`, live billing) or when its
plan has ended. The general "no plan" state in `entitlementsOf` still reads as open; making it fail closed is
a follow-up.

## Tests

`convex/entitledModules.test.ts`:

- Every module in the registry uses `entitledBuilders` with its requirement and imports no company builder
  directly; no other module uses `entitledBuilders`.
- Any module named for a gated agent is either in the registry or in the exceptions list.
- An independent table of expected answers by plan (Recruiter, Launch, Operate, Expand) for one write in each
  of Retention, Care, Quality, Quality comms, Marketing research, Google Ads, Creative Studio and Prospector.
- Launch: the shared workspace still works; Retention is refused with the plan wording; reads still work.
- A Quality bonus on Operate opens Quality and nothing else.
- Wind-down writes are not refused.
- No plan: allowed by default, refused under `AGENT_PLAN_REQUIRED=on`.

The full suite (5,059 tests), `tsc` for the backend and the web app, and ESLint pass on this change.

## Open decisions

- **Prospector on Operate.** The catalog and Autumn list Prospector on Operate (Owner decision B1,
  December 8). The plan-access brief says a new standard Operate subscription should not silently gain it.
  Nothing changes today because Prospector is unreleased and refused on every plan. Decide before releasing
  it: keep it on Operate, or move it to Expand (catalog, Autumn, and the pricing page together).

## Not verified yet

- Browser screenshots of the refusal in each workspace (the screens show the server's message; no new UI).
- Company Chat tool calls and workflow steps against the same verdict (follow-up).
- Live accounts: no account was migrated or changed. A company on a plan without an agent that already has
  records there keeps reading them and can wind them down; it can no longer start new work there.

## Rollout and rollback

- **Rollout:** ships with the normal deploy. It only refuses writes the plan never included. Check after
  deploy that no paying company holds records in an agent its plan leaves out (Staff console, by agent).
- **Rollback:** revert the commit. Never remove the agents' own runner checks while doing so: those predate
  this change and stay in place either way.
