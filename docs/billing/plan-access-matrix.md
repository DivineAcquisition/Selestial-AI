# Plan access matrix

What each plan opens, where that is enforced, and what is not enforced yet. Written December 14, 2026,
with the change that holds every agent's own workspace to the plan (`entitledBuilders`), and updated the same
day with the plan-policy change (Prospector to Expand, upgrade and waitlist states, objective limits, the
send-time agent check and Staff › Effective access).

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
| Prospector | | | Commitment only | Yes | Not released: refused on every plan until it is. Moved to Expand on December 14, 2026; see "Prospector". |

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
| Company Chat tools | `toolsFor` / `specialistBlock` in `convex/lib/chat/tools.ts`; handoffs by `agentVerdict` in `agents/chat/start.ts` | Enforced. `convex/chatToolCoverage.test.ts` fails when a write tool names no specialist and isn't on the reviewed list. |
| Agent messages already queued when the plan changes | `planOutbound` in `convex/lib/messagingBilling/ledger.ts` | **Enforced from the plan-policy change**: an agent-written message is refused at send time when the plan no longer includes that agent (`agent_not_on_plan`), whatever the metering setting. A person's message is never refused by this. |
| Running objectives | `assertObjectiveRoom` in `convex/lib/subscriptions/limits.ts`, called on start and resume | **Enforced from the plan-policy change** (Launch 3, Operate 10, Expand 30), with the same in-force date and exemptions as team limits. A scheduled resume over the limit is held and logged, not dropped. |
| One verdict per operation | `operationVerdict(company, capability, operation)` in `convex/lib/billing/access.ts` | View and export are always allowed; create, edit, configure, execute, publish and background go through the agent or feature verdict. `entitledBuilders` asks for `edit`. |
| Upgrade prompts in the app | `upgradeCopy`, `UpgradeDialog`, `LockedAgentPage` in `src/components/app/billing/entitlements.tsx` | **Built.** From the server's answer only (`billing.entitlements`). |
| Staff › Finance › Effective access | `convex/staffAccess.ts`, `src/components/staff/effective-access.tsx` | **Built**, read only. No override or bypass. |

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
plan has ended. `entitlementsOf` now follows the same rule (`accessContextFor`): where the server would refuse,
every agent reads `needs_plan` ("Choose a plan to start"), never "open". Only the sandbox still reads open.

## What the app shows (the plan-policy change)

Each state comes from `agentAccessFor` (`convex/lib/billing/entitlements.ts`), from the live release states
(`releaseStates`), never from a fixed list. The upgrade target is the cheapest plan that includes the agent
and is **public right now**; when none is, the cheapest on a waitlist or by invitation.

| State | When | What the page says | Action |
|---|---|---|---|
| `included` / `awaiting_setup` | On the plan (or a grant) | The agent's own page | — |
| `upgrade` | A public plan includes it | Agent pitch; "Retention is included with Operate, $299 a month. Your current agents, records and settings stay as they are." | Owner: "Explore Operate" (Plan tab; returns to the agent once billing confirms). Others: "Only the company Owner can change the plan." |
| `waitlist` | Only a waitlist plan includes it | "Quality comes with Expand, which opens to new companies from its waitlist." No price is shown. | Owner or Manager: "Join the Expand waitlist" (`waitlist.joinFromApp`, source `agent:<id>`) |
| `not_released` | The agent isn't released | "Prospector is coming soon … nothing to buy." | — |
| `needs_plan` | No confirmed plan where one is required | "Choose a plan to start" | "Choose a plan" |
| `unavailable` | No plan includes it | Not available | — |

A locked agent's page also offers "View records from before (read only)": a labelled banner, every native
control disabled by a disabled fieldset, and clicks and keys on ARIA widgets (checkboxes, switches, options)
stopped before they reach the control. The server refuses changes either way.

After an upgrade the Plan tab shows "Continue to {agent}" only once `billing.entitlements` says the agent is
included (`continue-after-upgrade.tsx`): where the Owner came from is kept in session storage, never in the
address.

## Prospector

Decided December 14, 2026 (Owner, "Expand only and honor existing"):

- `AGENT_CATALOG.prospector.plans` is `["expand"]`. A new Operate subscription does not gain it.
- Operate companies that subscribed before the change keep it as a recorded, versioned grant:
  `PROSPECTOR_OPERATE_COMMITMENT` (`convex/lib/billing/catalog.ts`, version `2026-12-14.1`). The billing sync
  writes `agentBonuses: { agent: "prospector", reason: "operate_commitment", since, version }` once for an
  Operate subscription that started before `before`, and records `billing.commitment_recorded`. The grant
  applies only on Operate or Expand (`bonusApplies`), and only once Prospector is released: until then it
  opens nothing.
- `PROSPECTOR_OPERATE_COMMITMENT.before` is the end of the ship day, December 14, 2026, Pacific time
  (08:00 UTC on December 15): an Operate subscription that started before then holds the commitment.
- **Not done:** the Autumn catalog still lists Prospector on Operate. Pushing the catalog change is a live
  billing change and needs the Owner's approval. The public pricing page reads `publicCatalog.ts` and shows
  Prospector with Expand after deploy.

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

The plan-policy change adds:

- `convex/planPolicy.test.ts`: an independent expected table (plan × agent), upgrade targets with Launch
  public and not, no price for a waitlist plan, `needs_plan`, unknown plan ids, `operationVerdict`, the
  Prospector commitment (unit and through the billing sync), `billing.entitlements` and `planScope` as
  served, Staff › Effective access, and a queued agent message refused after a downgrade.
- `convex/objectivesLimit.test.ts`: the objective limit on start and resume.
- `convex/chatToolCoverage.test.ts`: every Chat write tool names its specialist or is on the reviewed list;
  Launch is offered no Retention, Care, Marketing, Quality or Prospector tools.
- `tests/visual/app.mjs` screens `locked-upgrade`, `locked-upgrade-office`, `locked-waitlist`,
  `locked-coming-soon`, `locked-needs-plan`, `upgrade-dialog`, `read-only` (fails if any control in the
  read-only view is live, or a checkbox changes when clicked) and `staff-access`, in both themes from 1440 to
  320 wide.

## Open decisions

- **Autumn catalog for Prospector** (see "Prospector"): pending the Owner's approval.
- **Enterprise**: no contract terms are modelled; Enterprise stays on its waitlist.

## Not verified yet

- The screens were checked in the visual harness (made-up records, mocked Convex), not against a deployment.
- Every background worker and queue was not re-audited one by one. Those listed under "Where it is enforced"
  are; others rely on `agentMayAct` and each agent's own state, as before.
- The downgrade preview names agents and features lost (`lostOnChange`) but not the people and records
  affected per surface.
- Live accounts: no account was migrated or changed. A company on a plan without an agent that already has
  records there keeps reading them and can wind them down; it can no longer start new work there.

## Rollout and rollback

- **Rollout:** ships with the normal deploy. It only refuses writes the plan never included. Check after
  deploy that no paying company holds records in an agent its plan leaves out (Staff console, by agent).
- **Plan-policy rollout**, in this order: (1) the cutoff is set to the ship day; (2) deploy;
  (3) after the next billing sync, check Staff › Effective access for each Operate company: a Prospector grant
  where it subscribed before the change, none after; check that no company with live work reads `needs_plan`;
  check objective counts against the new limits (none are stopped: only new starts and resumes are held);
  (4) only then, with the Owner's approval, push the Autumn catalog change.
- **Rollback:** revert the commit. Never remove the agents' own runner checks while doing so: those predate
  this change and stay in place either way. Reverting the plan-policy change leaves the recorded Prospector
  grants in place (they are only read while Prospector is released, so they are harmless); do not delete them,
  since they record a commitment.
