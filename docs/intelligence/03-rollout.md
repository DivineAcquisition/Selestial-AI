# Intelligence rollout: what was built, how it is checked, what is left

December 11, 2026. This follows the gaps in `02-completion-audit.md` phase by phase. Every line here is checked by
tests that run real Convex functions against a test deployment, with mock providers. **No provider-backed run was
made**: no real model, email or text provider was called, no production record was read or changed, and no customer
was charged or messaged. What that leaves unproven is listed under each phase.

## Phase 1–2: readiness, activation, funding, routing (30bd3666, 995e5461)

| What changed | Where |
| --- | --- |
| Readiness model: each agent is ready, or blocked with a reason in plain words (not entitled, not set up, runtime off, paused, provider missing, billing missing). Shown on Billing › What's included. | `intelligence/readiness.ts`, `agentReadiness.ts`, `agent-runtime/readiness.tsx` |
| Activation after onboarding turns on the runtime only for agents the plan includes and the Owner set up, at the levels they confirmed. Recruiter-only stays Recruiter-only. Existing companies are not changed. | `intelligence/activation.ts` |
| Funding guard: a production run is `paid`, `allowance` or `blocked`. An unpriced or unreleased agent, or one with no billing record, is blocked in production. Dev and preview run it uncharged as `test`. A production run that ran without a charge raises a staff alert. Only finished runs are charged. | `intelligence/charging.ts`, operations billing check |
| Routing at run creation: the run carries its reasoning request, and the router records level, tier and why. Deep (level 4) only on an Owner's own request ("Think deeper" in agent chat), at the same 1 credit. A Manager's request runs at level 3 and says why. | `agents/runtime/runs.ts`, `agents/chat/start.ts`, `agentChat.send`, `intelligence/router.ts` |

Tests: `readiness.test.ts`, `activation.test.ts`, `funding.test.ts`, `charging.test.ts`, `router.test.ts`,
`deepChat.test.ts` (enqueue through to the mock provider).

## Phase 3: verified outcomes and handoff contracts (b0b7e145)

| What changed | Where |
| --- | --- |
| `outcomeRecords`: one open record per workflow and subject, moving from action to `awaiting_evidence` to `verified`, `not_achieved`, `unverifiable` or `owner_needed`. Evidence comes only from records: a submitted form, a confirmed interview or booking, an accepted quote, a resolved request. Windows: 7 to 21 days. A repeat action adds an attempt; it never opens a second record. | `intelligence/outcomes.ts`, hook in `lib/events.ts`, hourly close in `crons.ts` |
| Owner-facing words: "Recruiter sent the reminder. We're waiting for Maria to finish their application." A lapsed window is "not achieved", which is "not a failure". Shown as "What happened" on Billing › What's included. | `agentOutcomes.ts`, `agent-runtime/outcomes.tsx` |
| Handoff contracts carry related records, evidence freshness, a deadline and who holds the work (agent or Owner). Circular handoffs are refused. Mirror contracts for specialized paths: Recruiter → onboarding, Care → Dispatch, Quality → Retention, Retention → Sales and Dispatch. | `intelligence/handoffs.ts`, `intelligence/contracts.ts`, `lib/retention/actions.ts` |

Tests: `outcomes.test.ts` (evidence arrives, late, never, twice), `contracts.test.ts`, additions to
`intelligence.test.ts`, `retentionAgent.test.ts`, `qualityAgent.test.ts`, `recruiterHiring.test.ts`.

## Phase 4: situation detectors (9eabd961)

Seven detectors share one spec (required records, freshness, trigger, severity, permission, resolution, cooldown):
inquiry waiting, quote follow-up due, onboarding blocking staffing, visit uncovered, repeat quality issues, complaint
before a visit, and booking pattern stopped. Each finding lists up to ten records with the fact each shows, and says
when data was partial. What Selestial does about it follows the agent's level: at "do it" it says nothing new was
sent because of the summary; at "ask me first" it prepares each item for approval; otherwise it waits for a person.
Detector situations can only be dismissed, never approved into action. Every 2 hours.

Tests: `detectors.test.ts` (found, resolved, dismissed with cooldown, missing data).

## Phase 5: what each agent knows, and how far to trust memory (e7f9280c, and the memory commit)

Each agent's page shows, to the Owner, the business context it reads (with how old each part is and a link to its
source), what is withheld, and what it remembers, with who wrote each memory and whether it was confirmed. "Current
records always win over anything remembered."

Memory now carries how far to trust it. An agent's own conclusion is stored as **inferred**: the agent reads it
labelled "inferred, not confirmed", it is flagged for review after 90 days, and it expires after 180 unless the
Owner confirms it. The Owner's words and decisions are **confirmed** and do not expire. An Owner's edit replaces the
memory with a new confirmed row; agents read only the newest, and deleting it deletes the words it replaced.
A **restricted** memory is read only by runs about its own record, in recent and vector retrieval alike. Every
memory list put in front of an agent starts with "Current records override anything remembered". Rows written
before these fields still read, labelled by who wrote them. Customers' and applicants' messages still can't write
company memory or rules (the existing `remember` tool rule).

Tests: `knowledge.test.ts`, `agents/memory.test.ts` (inference label and expiry, old rows, edit and delete,
restricted and cross-company isolation), `agents/api.test.ts`.

## Phase 6: grounded drafting, measures, simulation (a3e42caa, 59fe4aaf)

| What changed | Where |
| --- | --- |
| Recruiter's reply drafts are checked claim by claim. Pay must come from the approved pay (a "$25 key deposit" is not pay). Schedule must come from the role's availability, and classification from its worker type, where a contradiction fails. Requirements and benefits must be named in approved text. Guarantees always fail, and timing promises fail unless approved. Missing evidence leaves the Owner one specific blocking question ("What does this role pay?…"). Three unsupported drafts give no reply and no charge. | `lib/recruiter/drafting.ts` `groundClaims`, `recruiterDrafts.ts` |
| The improvement review records per-agent measures: verified completion, Owner corrections, repeated actions, hours to verified, model cost per verified outcome, opt-outs and bounces, provider failures and knowledge gaps. The approval rate is shown only beside them. Agents seen at one company are left out. New proposals cover rarely verified workflows, provider failures and missing business information. Each proposal has a category: agent performance, product reliability, infrastructure or missing information. A pattern at one company is counted as that company's preference and never proposed. Everything is observation only. | `intelligence/improvement.ts`, `improvementJobs.ts`, Staff › Intelligence |
| Capacity simulation states the current condition, its inputs and assumptions, what it counts (hours, time off, assigned visits, areas, skills) and what it doesn't (travel, assigning a particular cleaner, order within a day, hiring lead time, customer acceptance, prices). Each option lists what must be true, and checked again, before anyone acts. Nothing is changed by a simulation. | `intelligence/simulate.ts`, situation card |

Tests: `grounding.test.ts`, `recruiterFindings.test.ts` (three unsupported drafts → declined, uncharged, one
gap), `improvement.test.ts`, `staff/improvement.test.tsx`, `simulate.test.ts`, `situation-cards.test.tsx`.

## External configuration still needed

| Item | Why | Who |
| --- | --- | --- |
| Deploy the Convex schema to production | New tables (`outcomeRecords`, `improvementMeasures`), new optional fields, and a new index on `knowledgeReviews` (`by_kind_created`), which backfills on deploy. | Release |
| Model provider keys in production (Anthropic, or OpenRouter as fallback) | Agents' runs, Deep routing and reply drafting. Without a key the readiness card says so, and runs are refused. | Owner of the deployment |
| An embedding key | Vector memory retrieval. Without one, agents read the newest memory only. | Owner of the deployment |
| Approved rate card `2026-12r` in production `BILLING_RATE_CARD` | An agent run without a price is blocked in production. | Done December 10; check after each deploy |
| Rate card `2026-12w` in production `BILLING_RATE_CARD` | `2026-12r` with one change: AI-written workflow reminders (`follow_up_draft`) at 1 credit, the price set on December 13 ([../workflows/06-communication-designer.md](../workflows/06-communication-designer.md)). Until then those reminders go with the fallback words. | Owner of the deployment, when Workflows roll out |
| Email and text providers' webhooks (delivered, bounced, complained) | Outcome evidence for sent messages, and opt-out counts. | Already used by messaging; verify in production |

## Internal test companies (the Owner's decision of December 13, 2026)

A staff admin can mark a company as one of Selestial's own or an internal test company, on Staff › Companies, with a
note. Every change is kept. Once it is marked, its agent work that has no price in production runs as test work: it
isn't charged, Selestial pays the model cost, it raises no unmetered-work alert, and it is counted on that company's
staff panel. This covers billing not connected and no published rate. It never covers an unreleased agent: release
flags are not funding. A marked company that has billing and a price is charged as usual. (`intelligence/internal.ts`,
`charging.ts`, `router.ts` `mayRun`, the operations `ai_billing` detector; tests: `internalCompanies.test.ts`.)

## Material limitations

- Nothing was verified against a real provider: real model behaviour, latency, cost and webhook timing are unproven.
- Outcome states `proposed` and `authorized` are defined but not yet written from runtime approvals; records start at the action.
- The Care → Dispatch contract has a helper test only, not an end-to-end one.
- Measures count up to 2,000 rows per source per review; past that they are marked as floors.
- A failed runtime run is counted as a provider failure; runs stopped by limits or funding are not counted at all.
- Simulation adds up minutes. A day that "clears" may still have no cleaner able to take a particular visit.
