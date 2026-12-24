# Multi-agent onboarding

> Carried on in [full-platform-onboarding.md](full-platform-onboarding.md) (December 23, 2026): one plan for the whole selection, purchases followed on the server, one status for every screen, and results for every agent. Where the two differ, that one is current.

The standard setup for cleaning companies on multi-agent plans: the Owner says which parts of the office need help, confirms their business once, answers only what those outcomes need, and leaves with real drafts, named blockers and links. This document records the baseline, the Owner's decisions, what each pull request delivers, and how to roll back.

Delivered in phases, stacked on the Recruiter activation rebuild (#372, `claude/dreamy-edison-jat190`), which should merge first. Pull request #375 covers Phase 0 (baseline), Phase 1 (one plan-aware setup state), Phase 2 (the interview) and Phase 3 (the private preview and the plan step).

## Owner decisions (December 19 to 20, 2026)

- Quality is on Operate, for every Operate company, existing ones included. The live Autumn change is the Owner's (planned catalog `2026-12-20.1`). Expand's copy names approval routing and template governance.
- A $49 Recruiter company that chooses other outcomes gets an inline upgrade to Operate, keeping its answers. Setup never builds an outcome the verified plan doesn't open.
- The contractor agreement and offer letter wording comes from the existing repository templates.
- The Owner's own words are read by rules only before checkout (no model, nothing paid, nothing sent). Recorded as the reading taken while the Owner was away; change it if a capped model is wanted.
- Delivery: phased draft pull requests, each reported in its description. Sandboxes: Convex development, Stripe test mode, Autumn sandbox.

## Baseline (main at 1395689, reproduced before any change)

| Finding | Where | Status |
| --- | --- | --- |
| Five stages around one outcome; other priorities only after the first build | `src/components/app/setup/flow.tsx` | Fixed: several outcomes on screen 1, one first |
| Only 6 priorities; Marketing, Prospector, Care, Quality had no outcome | `convex/lib/setup/schema.ts` | Fixed: 8 outcome cards; older `pricing` and `booking` read as Sales |
| Plan scope knew only "Recruiter only or not" | `convex/setup.ts scopeOf` | Fixed: per outcome, from the verified plan, bonuses, release states and paused agents, checked on every save and build |
| R1: `extendActivation` saved a secondary priority with zero tasks; asking again returned at once | `convex/activation.ts` | Fixed: `outstanding` recorded and re-checked on every call, wake and reevaluate |
| R2: `buildStatus.included` listed what was asked for, not what had a task | `convex/setup.ts` | Fixed: included means a task exists; every outcome resolved |
| Secondary selections cut to five | `convex/setup.ts`, `convex/activation.ts` | Fixed: every card can be chosen (Phase 4 also removed the last cut, in `startActivation`) |
| `firstRequest` saved but never shaped work | `convex/objectives.ts` | Partly: its plain details become confirmed answers; the text itself still only seeds an objective |
| Setup role always "Cleaner", 1 opening; a mixed workforce became an employee | `convex/lib/activation/work.ts roleDraftFor` | Fixed: per-role answers; provenance records whether employee or contractor was chosen, so `engagementChosen` asks |
| 8-task cap drops work silently | `convex/lib/activation/plan.ts` | Fixed in Phase 4: one bounded follow-on round (up to 16 tasks in all) once the first eight settle; past that, "not added" says so |
| Card check fails open, 3-D Secure counted by the first payment, retries skip the check | `convex/billingCardCheck.ts` | Fixed in #372 |
| Separate recaps (`activation_summary`, `recruiter_ready`); no update after the first summary | `convex/activation.ts`, `convex/recruiterOnboarding.ts` | Open: Phase 5 |

## What each outcome resolves to

`convex/lib/activation/outcomes.ts resolveOutcomes` gives every requested outcome exactly one of: ready, working, waiting (with what it waits for and the action), not added (next in line for the follow-on round, or the batch is at its limit), needs a plan (named, with its price only when it can be bought), paused, failed. Setup's result screen and the Home setup card read the same answer. Phase 4 removed "set up later": every outcome now has first work.

## Phase 4: first drafts for every agent

Marketing, Prospector, Care and Quality each get one activation template (`convex/lib/activation/plan.ts`, run by `convex/lib/activation/work.ts`). Each is preparation in the agent's own workspace, through its own builder and table, from templates and the Owner's setup answers: no AI credits, no paid research, no new store, nothing launched, bought, researched or sent. Each looks for what the company already has first and leaves it exactly as it is (`created: false`), so a second build, a wake or a retry makes nothing twice.

| Outcome | Template | What it makes | Opens in |
| --- | --- | --- | --- |
| Plan a campaign | `marketing.campaign_draft` | A draft campaign by `createCampaignFor`: goal, audience and tracking from records; named after `marketing.offer`; unpaid sharing ("organic", no budget) when the Owner chose only unpaid channels. Copy waits for the Owner to ask | `/app/agents/marketing/campaigns/<id>` |
| Find commercial clients | `prospector.strategy_draft` | A `prospectorSettings` row in `draft` by Prospector's own `draftRow`, targets from `prospector.segments` (offices, medical and dental, property managers, schools and childcare, retail and restaurants, gyms) or from published commercial services. Never confirmed, no run, no research; flags a missing commercial service or postal address | `/app/agents/prospector/strategy` |
| Handle customer requests | `care.playbook_check` | Reads Care's Playbook; opens an item in Care's queue for each policy only the Owner can decide (change and cancellation notice, who Care brings in), closes them once set; repeats `care.escalate` back as a check. Writes no settings | `/app/agents/customer-care/care-setup` |
| Check completed cleans | `quality.standard_draft` | One company-level draft standard from the template that fits who they clean for (residential recurring for a mix, with a note to add Commercial); photo requirements left out, advisory or kept per `quality.evidence`. Never published | `/app/agents/quality/standards` |

Follow-on round (`convex/lib/activation/followOn.ts`): the first round holds 8 tasks. When nothing in it is queued or working, `settle` wakes `reevaluate`, and outstanding work gets up to 8 more, never past 16 in all (`MAX_BATCH_TASKS`). Work waiting on the Owner doesn't hold the round back. The Baltimore Owner choosing all eight outcomes gets every one: the ninth task is added once the first eight settle.

## Phase 3: the preview and the plan step

Before Build, setup shows "Here's what your team can prepare" (`convex/lib/setup/preview.ts`, `setup.preview`): the first outcome's private preview from the Owner's confirmed answers, by fixed templates, labeled "Preview" (never "Example"), with the company decisions still open and an "Edit details" action. Hiring and quotes have full previews: the role, what the application asks, screening questions, and the contractor agreement or offer letter it will draft (or "waits for your choice"); quotes show the form's fields and never a price. Other chosen outcomes are a compact list: prepared with the build, set up later in their workspace, or needing a plan.

Nothing in the preview is a record: no role, agreement, service, page or message exists until Build. `companySetups.preview` records the revision shown, when it stops being current (14 days), the plan it needed, the purchase started from setup, and its one conversion (the first build after it; later builds only add new work).

When the verified plan doesn't open the first outcome, the footer offers "Activate <plan>": `setup.startPlan` starts the same purchase as Plan & Usage (`billing.startPlanChangeFor`: price, offer, card check, release rules) and opens the existing purchase dialog, which shows the price, taxes, amount due, renewal, credits and billing method before consent. A hosted payment returns to `/app/setup` for the same company (`returns.ts setup`), which waits for billing to confirm (a return proves nothing), then builds once. An Owner whose plan already includes the outcome is refused by `startPlan` and only sees Build: no second payment and no card check.

This also closes a gap Phase 1 opened on its own: with plans required, a new Owner without a plan could choose outcomes but Build refused them. Phase 3 gives that Owner the preview and the plan step instead.

## Test matrix

| Case | Kind | Result |
| --- | --- | --- |
| R1 paused agent, resumed, task added without asking again | Convex test (convex-test, fakes) | Passed |
| R2 included only with a task; Marketing and Quality now each have a first-draft task | Convex test | Passed |
| Launch company: Retention and Quality "needs Operate", build refused, Sales built | Convex test | Passed |
| Operate taken off sale: Quality waitlisted, no price, save refused before writing | Convex test | Passed |
| No plan where one is required: each outcome names the plan on sale | Convex test | Passed |
| Supporting work trimmed by setup: waits with its reason, outstanding | Convex test | Passed |
| Baltimore: 3 weekday contractors at 45% weekly, mixed workforce | Convex test | Passed |
| Hourly employee; undecided and subcontractor company stay unchosen | Convex test | Passed |
| Counts and amounts checked against unit on the server | Convex test | Passed |
| Request read by rules: Baltimore chips; engagement and pay never read | Unit test | Passed |
| Outcome screen copy, eight cards, plan words, chips | Render test | Passed |
| Screenshots at 320, 390, 768, 1440 with no horizontal overflow | Visual script (`tests/visual/setup-outcomes.mjs`) | Passed, in `docs/setup/preview/` |
| Baltimore preview before any plan: role, application, screening, contractor agreement at 45% weekly, quote request; one decision (governing law); nothing created | Convex test | Passed |
| Preview kept through checkout; same purchase as Plan & Usage returning to setup; build refused until verified; converted once; second build changes nothing; one role | Convex test | Passed |
| Entitled Owner: plan step refused, no second purchase or card check | Convex test | Passed |
| Preview hidden from non-Owners | Convex test | Passed |
| Undecided engagement stays a decision; quotes never show a price | Unit test | Passed |
| Preview panel and plan step render | Render test | Passed |
| Phase 4 Baltimore, all eight outcomes: every one has a task after the follow-on round; one draft campaign (unpaid, not launched), one draft Prospector strategy (not confirmed, no run), two Care items, one unpublished company standard with no photo requirement; no outbound message; no credits | Convex test (`convex/activationWorkspaces.test.ts`) | Passed |
| Phase 4 second build and reevaluate: no second campaign, strategy, standard or Care item | Convex test | Passed |
| Phase 4 existing campaign and published standard left exactly as they were | Convex test | Passed |
| Phase 4 Care items close once the Playbook is set | Convex test | Passed |
| Follow-on room: 8, then up to 8 more once settled, 16 in all; waiting doesn't block | Unit test | Passed |
| Live Stripe test mode, Autumn sandbox, Convex deployment, authenticated end to end | Live | Not run (no deploy). The $1 hold and release path is #372's and unchanged here |

## Not in this pull request

One read model with configuration outputs and Recruiter assets (setup, Home and email reading the same list), Phase 5 (one coordinated recap with delivery states, autonomy choices) and Phase 6 (analytics and the read-only repair report).

## Rollout and rollback

Every schema change is additive and optional (`activations.outstanding`; four new priority values). Phase 4 adds no schema: its drafts are rows in tables that already exist. Older setups read as before: `pricing` and `booking` show under Sales.

To roll back, revert this pull request's commits. Batches that recorded `outstanding` keep the field, which older code ignores. Convex refuses to deploy the older schema while any row holds one of the four new priority values (in `companySetups` or `activations`), so before reverting, run a read-only count of rows whose priority, secondary or outstanding lists hold `marketing`, `prospector`, `care` or `quality`, and move those priorities into `secondary` of a supported first outcome (or clear them) with a reviewed, targeted mutation. No email, billing or regeneration is triggered by either direction.

Quality on Operate: reverting the catalog commit returns Quality to Expand in the app; if the live Autumn change was already made, Operate companies keep the Autumn feature but the app refuses Quality work, as it does for any agent the catalog leaves out.

Phase 4: reverting its commits stops new first drafts and the follow-on round. Drafts already made stay in their workspaces as ordinary drafts the Owner can edit, publish or delete, and their finished activation tasks stay readable. A task of the four new templates still queued at the moment of the revert has no runner in the older code and fails visibly; check for queued ones first (a read-only count by template) and cancel them. Nothing is regenerated, billed or emailed in either direction.
