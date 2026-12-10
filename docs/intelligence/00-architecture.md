# Intelligence layer

`convex/intelligence/` is the shared intelligence layer every agent can use. It is built on the agent runtime
(`convex/agents/`, see `docs/agents/runtime.md`) and on the platform's existing model routing (`convex/lib/ai/`),
and does not duplicate either one.

The runtime owns how an agent runs: its run loop, the permission gate, approvals, memory, each agent's tools and the
triggers that start runs. This layer owns what connects the agents: business situations, task contracts between
agents, decision records, routing runs to a reasoning level, and the check before a run may continue. It calls the
runtime's exports and never edits its files or tables.

## Status

| Capability | State |
|---|---|
| Situational awareness: demand against capacity | **Built and tested.** Runs every 3 hours, with no model. Company-wide, per service area and per skill. |
| Task contracts between agents (`agentHandoffs`) | **Built and tested.** Dispatch hands staffing work to Recruiter. |
| Decision records (`decisionRecords`) | **Built and tested** for capacity decisions. |
| Step-by-step checks inside a decision | **Built** for capacity: each step records passed, missing information, requires approval, blocked or execution failed. |
| Reliability judged from evidence | **Built** for capacity: a read that was cut short, holds only, or a shortfall far ahead lowers it. |
| Compute router: four levels (`router.ts`) | **Built, tested and live.** The runtime records each run's route (level, tier, model) when it is enqueued, and runs on the routed model. |
| Pre-run check `mayRun` | **Built, tested and live.** The runtime calls it before every turn (Prospector excepted). It reads the plan and the local credit balance. It does not charge credits. |
| Credits for runtime runs (`charging.ts`) | **Built, tested and wired** into the runtime. 1 credit per finished run (`agent_run`), on rate card `2026-12r`, approved by the owner on December 9, 2026. It takes effect once `BILLING_RATE_CARD` is set to `2026-12r`. |
| Business Context Engine (`context.ts`) | **Built, tested and live.** Company Chat uses it for open situations, and runtime runs get it in their prompt as "What you know about the business now" (`agentContext`). |
| Best-of-N selection (`bestOfN.ts`) | **Built, tested and live** in Recruiter's replies to applicants' questions (`hiring_reply_draft`): up to three drafts, the best that passes the grounding check kept, charged once. |
| Bounded simulation (`simulate.ts`) | **Built and tested.** Each capacity shortfall carries what would cover it, worked out on a copy: one more cleaner, the fewest cleaners needed, or visits moved to a day with room. Shown under "Why" on the Home card. |
| Continuous improvement (`improvement.ts`, `improvementJobs.ts`) | **Built and tested.** Proposals for staff from what people did with agents' proposals and situations, and shadow experiments on the capacity thresholds. Recommends only. |
| Staff screen (`/staff/intelligence`, `staffOverview`) | **Built and tested.** Counts across companies: situations, live handoffs by lane, decision records by worst step, level and tier, and runtime runs still working. No company's details; model cost for staff admins only. |
| Owner card on Home (`situation-cards.tsx`) | **Built, with component tests.** Not yet checked in a browser. Recruiter's existing "Urgent requests" list also shows the handoff. |

## Demand exceeds capacity (the first full workflow)

1. **Forecast** (`capacity.ts`, pure). The forecast reads the same supply the booking calendar and Dispatch use
   (`lib/booking/capacity.ts loadSupply`). It covers each company-local day for the next 14 days:
   - **available:** minutes the ready team said it can work, less time off;
   - **committed:** minutes of visits a cleaner has accepted;
   - **open:** minutes of crew places nobody has accepted yet, plus customers' booking holds;
   - **short:** committed plus open, beyond available.

   Per service area (`forecastAreas`), for each area with unaccepted visits: the free time (available less
   accepted) of the ready cleaners who serve it, against its unaccepted visits. An area can be short on a day the
   team's total fits. Two limits are stated in the reliability reasons and the decision's assumptions:
   - customers' booking holds carry no address, so they count only company-wide;
   - a cleaner who serves several areas counts in each, so an area can be shorter than shown.

   Per skill (`forecastSkills`), for each skill an unaccepted visit needs: the free time of the ready cleaners who
   have it (matched exactly, as Dispatch matches skills), against the visits needing it. Each skill is checked on its
   own: it shows that nobody with a skill is free, never that one cleaner covers two skills at once.

   The area and skill read takes the nearest 300 scheduled visits. If there are more, the finding's reliability drops to medium.
2. **Judge.** A short day within 3 days is **critical**, and any other short day is a **warning**. Two or more days
   at 90% of available time or more, with none short, is **watch**. The rules carry a version
   (`CAPACITY_RULES_VERSION`).
3. **One situation per company.** A pass that runs again refreshes the same situation, and it resolves when the days
   fit again. After the Owner dismisses one, the same or a milder shortfall stays quiet for 7 days.
4. **Governed response.** It is decided on the server from the Owner's level for "Ask Recruiter for an urgent hire"
   (`dispatch.request_urgent_hire`):
   - **Act, or Act and notify me:** a `staffing_need` contract goes to Recruiter. On Act and notify me, the usual
     `dispatch.reported` notice is also sent.
   - **Ask me first:** the decision sits on the situation's card on Home, under Needs your attention. Nothing goes
     to Recruiter until the Owner presses "Ask Recruiter to find cleaners" (`intelligence/api:decide`, which only the
     Owner may call). No separate task is opened: Home's decision list can't carry this decision out.
   - **Off, paused, or not on the plan:** the Owner is told, and nothing is handed off.
   - **Evidence not reliable enough** (a read that was cut short): held until a complete read.
5. **Contract.** The contract names:
   - the objective, and the facts it carries;
   - the catalog actions Recruiter may use: `recruiter.urgent_outreach`, `recruiter.send_invitation`,
     `recruiter.follow_up`, each still at its own level;
   - the expected output, how it is verified, and a smaller budget (8 steps, $0.25, 5 minutes);
   - its depth: at most 2 deep, and a dedup key.

   If Dispatch's own per-visit check has already opened a Recruiter staffing gap for one of the short days, the
   contract attaches to that task instead of opening a second one. Where the Owner turned Recruiter's runtime on, the
   contract starts one run through `enqueueAgentRun`, with the contract's actions as its `allowedActions`. The
   runtime's gate refuses any other action in that run.
6. **Decision record.** Every response writes one, holding:
   - evidence, each item tagged verified, Owner preference, observation or assumption, with its source;
   - constraints and assumptions;
   - the alternatives considered, what was chosen and why;
   - the checks, the reliability, and the compute used (level 3, deterministic tier, cost 0).

Nothing in this workflow opens a hiring role, sets pay or sends a message. Those stay with the Owner and with
Recruiter's own levels.

## Business context

`resolveAgentContext(ctx, companyId, agent)` returns typed items. Each one gives:
- **section:** company, owner_confirmed, situations, services, team, hiring or decisions;
- **kind:** verified, Owner preference or observation;
- **source:** the table, and the record where there is one;
- **asOf**, and whether it is **stale:** a situation after 6 hours, a decision after 7 days.

It also returns what is **missing**, the sections **withheld** from that agent, and how many items were **cut** to
stay within the budget (6,000 characters by default).

- **Access by lane.** `SECTION_ACCESS` lists which sections each agent may read. For example, Recruiter gets no
  prices and Marketing gets no team, hiring or situations. Pay, costs and margins are in no section.
- **Never an assumption.** An AI-generated statement is never passed on as context.
- **Records can't pose as instructions.** Text people typed is clipped to one line, with angle brackets removed.
  Nothing a customer, applicant or cleaner wrote is included.
- **Uses:**
  - **Runtime runs:** `agentContext()` renders the items as prompt text, for the runtime to add to its system
    prompt.
  - **Company Chat:** `situationLines()` adds open situations to Chat's role-aware business summary
    (`convex/chatRuns.ts`), so the Owner can ask what is going on.

## Compute router

| Level | When | Tier, from `lib/ai/routing.ts` | Limits |
|---|---|---|---|
| 1 Rapid | `application.received` | economical | 4 steps, $0.05, 2 min |
| 2 Operational | sweeps and most events | balanced | 8 steps, $0.15, 5 min |
| 3 Strategic | handoffs; care, retention and no-show events | balanced | 10 steps, $0.30, 6 min |
| 4 Deep | explicitly asked for, and only where deeper answers are on | advanced | 12 steps, $0.50, 8 min |

- The level comes from what started the run, never from a model's view of its own confidence.
- A model is switched only when the runtime's provider serves it and `AGENT_LLM_MODEL` is not pinned.
- Moving up a tier mid-task still needs one of the objective signals in `lib/ai/routing.ts`.
- No level's limits exceed the runtime's defaults.

## Credits for runtime runs

A runtime run that finishes its work is one unit of `agent_run`. It is 1 credit on rate card `2026-12r`, approved by
the owner on December 9, 2026: the `2026-12k` rates unchanged, plus this. It goes through the same lifecycle as other
AI work (`lib/billing/executions.ts`):
1. It is priced, and plan, agent and spending controls are checked.
2. Autumn holds the credit.
3. The credit is charged if the run is done, and released if the run fails or is stopped.

The runtime (`convex/agents/runtime/loop.ts`) opens the charge when the run first starts, holds it before the first
model call, and settles it whenever the run ends. There is one charge per run (key `agent-run:<runId>`), so asking
twice charges once.

What happens when the charge can't open:
- Billing isn't connected, the card in force has no `agent_run` rate (`not_approved`), or the agent isn't released
  (`not_released`): the run goes ahead uncharged, as before charging existed. On a card without the rate, such as
  `2026-12b`, every run is uncharged rather than stopped.
- Any other refusal stops the run before its first model call: out of credits, over a budget or threshold, or not
  in the plan.

A run that waits longer than the 15-minute hold (on an approval, say) loses its hold, and the sweep returns the
credit. When it resumes, `chargeLapsed` says so: the runtime settles the old charge (it charged nothing), opens
attempt 1 (key `agent-run:<runId>:1`) and holds it before the next model call. A run is still charged once at most:
a lapsed charge charges nothing, and a completed one never counts as lapsed.

The proposed Prospector card (`2026-12p`) carries the 2026-12r rates, agent run included, so approving it keeps
runs charged.

## Bounded simulation

For each shortfall, the capacity pass tries a few ways out on a copy of the forecast (`simulateCapacity`):
- **One more cleaner.** Free on the short days for the team's average day, in the short areas, with the short skills.
- **The fewest such cleaners** that clear every short day, up to 5.
- **Moving unaccepted visits.** A visit moves from a short day to the same time one to three days later. A move is
  kept only if it lowers the shortfall and the new day stays clear. At most 10 moves.

Each option says whether it clears every short day. If not, it says what is left: the short days, and the minutes
short, counting each day's worst group once.

A pass is bounded at 60 forecasts and is deterministic. The options appear in the decision record as alternatives
not chosen, and under "Why" on the Home card. Nothing is carried out: moving a visit means asking the customer, and
adding a cleaner means hiring. Both stay with the Owner and Recruiter.

## Continuous improvement

It learns only from what people already did with agents' work, and it only recommends. A review runs every 6 hours.

- **Signals.** It reads the last 30 days of decided proposals: approved, changed, skipped or left to expire.
  - It also reads the reason code picked from the fixed list, and whether an approved proposal could be carried out.
  - It reads how Owners closed situations.
  - It keeps the agent, the action, the outcome and the reason's label from the list. Nothing else is kept: not
    the proposal's words, not a note a person typed, not a reason an agent wrote, and no customer's details.
- **Proposals** (`improvementProposals`). A pattern becomes a proposal when it clears all three bars: 10 decisions
  or more, at 2 companies or more, over a threshold:
  - skipped 50% of the time or more;
  - changed 40% or more;
  - left to expire 40% or more;
  - approved but couldn't be carried out 20% or more;
  - situations dismissed by the Owner 40% or more.

  A later review refreshes the same row. A staff admin accepts or rejects it, and that decision stands. An open
  proposal clears when its pattern goes away, but never on a capped read. Accepting one changes nothing by itself.
- **Shadow experiments** (`experiments`, `experimentObservations`). A staff admin proposes other capacity
  thresholds (near capacity, critical within). Another admin approves it; the proposer may approve only when there is
  no other active admin. While it runs:
  - each capacity pass for a company in its sample also judges the same forecast with the variant;
  - it counts how the two judgements compare, and never acts on the variant's;
  - the sample is at most 20% of companies, chosen by a stable hash, with at most 3 experiments active.

  The review suspends an experiment when the variant raises situations the live rules don't on more than a quarter
  of 50 or more checks. An experiment ends after 28 days. Stopping one needs no rollback, because nothing it judged
  was acted on. Adopting a variant is a reviewed code change with a new `CAPACITY_RULES_VERSION`.
- Staff see both on `/staff/intelligence`. A company's own tally is in its data export and goes with its deletion.

## Best-of-N selection

`bestOfN(provider, spec)` draws candidates from an agent runtime provider; `selectBest(drawer, spec)` draws them
from any source, such as a feature's own drafter. Both work like this:
1. It asks for up to N candidates (at most 5), each from its own angle, with no tools.
2. It drops any candidate that fails a deterministic check, a refusal, a cut-off answer or a provider error.
3. It scores the rest against a written rubric in code. A model never grades itself.
4. It selects the highest score, with ties going to the earlier candidate.
5. It escalates to a person when nothing passes, or when the best is under `minScore`.
6. When the source abstains (the facts don't answer the question), it stops asking at once.

Spending is bounded:
- A call starts only when its estimate fits `maxCostMicros`. The estimate is the prompt plus the full answer
  allowance.
- A candidate at `acceptAt` ends the asking, so a good first draft costs one call.
- Two provider failures in a row end it.

Every candidate's checks, scores and cost come back for a decision record.

It runs only for tasks registered in `BEST_OF_N_TASKS`, where it pays off: the answer is short, a person reads it,
and code can check it. `applicant_reply` is the first. It keeps out:
- promises of a job, pay or hours;
- placeholders and links;
- anything over the length limit.

It returns text only. What happens to the text stays with the caller's gate and levels.

### Live: Recruiter's replies to applicants

`hiring_reply_draft` (`convex/lib/recruiter/drafting.ts`, `draftBest`) is the first live use:
- Up to three drafts are asked for, each with its own writing note. The note follows the applicant's message and is
  marked as not theirs. `RECRUITER_REPLY_DRAFTS` (1 to 3, default 3) sets how many.
- The existing grounding check (`checkDraft`) is the hard filter: a figure, link or address that isn't approved, or
  any word of a hiring decision, and the draft is dropped.
- The rubric picks among drafts that pass: on the question, two to five sentences, no greeting or sign-off (those
  are added for it), calm. A draft at 0.8 or above is taken at once, so most replies cost one call. Any draft that
  passes the check may be used (`minScore` 0), so the rubric never sends a grounded reply to a person.
- When the model says approved information doesn't answer, no more drafts are asked for, and the question is
  recorded as a knowledge gap, as before.
- The applicant's company is charged one credit for a usable reply however many drafts were asked for. Selestial's
  own cost per reply is capped at one cent, priced from the usage meter at the classify model's published rates.
- The credit hold for a reply is 10 minutes (it was 5), to cover three drafts with their retries.

## Not built yet

- **Charging switched on.** It is wired into runs, but charges only once `BILLING_RATE_CARD` is `2026-12r` (or a
  later card with an `agent_run` rate). Until then every run is uncharged.
- **Reopening a lapsed charge on resume.** `chargeLapsed` and `openRunCharge({ attempt })` are ready; the runtime
  calls them when a run resumes after waiting. Until it does, a run that waits past its hold finishes uncharged.
