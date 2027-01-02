# Plans, credits and AI cost controls

Status on December 7, 2026. This page separates four things: what **exists** in the repository, what is
**deployed configuration**, what this change **adds** (all of it off by default), and what is still **missing**.
Every cost and volume figure is a planning assumption unless it says otherwise; nothing here is a measured
production result, and no paid provider call was made to produce it.

The simulator's full output is [07-plan-simulation.md](07-plan-simulation.md), generated from
`convex/lib/billing/simulatorAssumptions.ts`.

## 1. Audit: the execution and billing path today

### Plans and entitlements (`convex/lib/billing/catalog.ts`, `billing/autumn.config.ts`)

| Item | What the repository says |
|---|---|
| Plans | `operate` ($299), `expand` ($499), `recruiter` ($39). Only Operate is on sale (`PLANS_ON_SALE`). No Essentials plan exists. |
| Early-user price | `operate_early_249`, $249 for 12 months (`operate_early`, $199, before December 30, 2026), Operate's entitlements plus the Quality bonus (kept for good). |
| Recruiter-only | `recruiter` and `recruiter_intro` ($29 first month): Recruiter and nothing else. |
| Approved allowances | Operate 5,000 and Expand 10,000 credits a month (approved November 16, 2026; `docs/billing/README.md`). Recruiter has no approved allowance. |
| Agents per plan | Operate: Sales, Retention, Recruiter, Dispatch, Marketing, Quality, Care, Prospector (**8**). Expand: the same eight. Prospector joined Operate and Expand on December 7, 2026; Quality joined Operate on December 19, 2026 (the Owner's decision; Quality's photo readings now count against Operate's margin, not re-simulated); Team Coordinator was retired. |

Discrepancies with the proposal (computed by `auditProposal()` in `convex/lib/billing/proposedPlans.ts`, checked by tests):

- **Blocking**: Essentials does not exist (no plan id, Autumn plan or agent mapping), and which three agents it includes is not decided.
- **Decision**: Expand's approved allowance is 10,000; the proposal says 12,000 (provisional).
- **Decision**: Operate is proposed with 6 agents; since Prospector joined it sells 7. Expand's 8 now match the live catalog.
- **Note**: Operate's description still says "with four AI agents"; it includes seven.
- **Note**: Expand is not on sale today.
- Operate's allowance matches the proposal (5,000 credits).
- Prospector's tasks are priced only on card 2026-12p (in force since December 23, 2026) and are not in the simulation; its paid data lookups would add provider cost the simulator does not yet model.

### Credits (`convex/lib/billing/rateCards.ts`, `executions.ts`, `reserve.ts`)

Already in place and kept as is:

- Versioned, never-edited rate cards; the card in force is the deployment setting `BILLING_RATE_CARD`. Each execution stores its card version, rate and credits, so completed work is never repriced.
- One charge per task: `openExecution` is idempotent on a per-task key; Autumn holds the credits atomically with an expiring lock before any model is called (`reserveExecution`); `finishExecution` charges completed units once and releases the rest. Concurrent runs cannot overspend: the lock is Autumn's, and per-agent and autonomous budgets count work that is opened but not yet held.
- Failed work releases the customer's credits, and the provider cost of every attempt is still recorded internally (`lib/ai/meter.ts` sees every attempt the SDK makes, retries included).
- AI credits (`selestial_credits`), the messaging balance (`messaging_balance`) and purchased prospect data are separate features and balances.

Tasks with **no approved rate** on the newest card (2026-12k), and so no AI work in production: `quality_review`, `care_message_reading`, `retention_assessment`, `dispatch_exception_analysis`, `follow_up_draft`, `applicant_evaluation`, `agreement_draft`. Quality, Care and Retention are released agents whose AI reading therefore falls back to the company's rules in production today. Pricing them is an owner decision; the simulator uses **hypothetical** rates for four of them, labeled as such.

### Model calls (`convex/lib/ai/registry.ts` and callers)

| Work | Model today | Cost recorded |
|---|---|---|
| Company Chat | Sonnet 5.5 (or the person's chosen model) | Yes, per call (`chatRuns`) |
| Hiring, Sales, Care mail reading; hiring replies; Retention; website setup | Haiku 5.5 | Yes (`agentUsage`) |
| Quality case reading | Opus 5.5 | Yes |
| Applicant files | Opus 5.5 | Yes |
| Marketing drafts | Opus 5.5 | Yes |
| Services research | Sonnet 5.5 + web search | Yes |
| Knowledge drafting, page reading, preview | Sonnet 5.5 | Yes |
| Prospect briefs | Sonnet 5.5 | **No aiUsage row** (gap) |
| Growth replies | Sonnet 5.5 | On its own runs table, not in `aiUsage` (economics may not see it) |
| Images, video | OpenAI, Google | Yes, but **per-image and per-second rates are unknown** in the registry, so their cost is recorded as unknown |

Fixed in this change:

- Agent cost rows were all filed as capability `classify`, including Opus readings. They are now filed under the capability the answering model serves (`capabilityOf`).
- Growth replies counted an unknown rate as zero (`costUnits`); an unknown rate now leaves the cost unknown.

Left as found: the Support assistant's spending cap estimates an unknown model at Sonnet's rates. That is a deliberate over-estimate for a cap, not a cost record.

## 2. Task-specific routing (`convex/lib/ai/routing.ts`)

Policies are per task, not per agent, and versioned (`ROUTING_VERSION`). Tiers map to the registry's own entries: economical = Haiku, balanced = Sonnet, advanced = Opus, so a model ID or rate changes in one place.

| Work | Tier | Wired |
|---|---|---|
| Reminders, calculations, status changes | Code and templates | Already code; no model, no credits |
| Mail classification and extraction (Recruiter, Sales, Care), hiring replies | Economical | Already economical |
| Chat, planning, contextual writing | Balanced | Unchanged |
| Explicit premium chat | The chosen model at its disclosed price (`chat_response_advanced`) | Unchanged |
| **Quality case reading** | Balanced first, advanced on a signal; complex cases start advanced | **New, behind `quality_review`** |
| **Applicant text files** (TXT, Word) | Economical first, advanced on a signal; long files start advanced | **New, behind `applicant_document_text`** |
| Applicant PDFs and photos | Advanced (transcription quality decides whether any fact can be checked) | Unchanged |

Escalation signals are objective only: `schema_failure`, `truncated`, `conflicting_evidence`, `unverified_quotes` (citations or quotes Selestial cannot find), `missing_required` (a resume read with no applicant facts) and `complexity` (decided from the input, never by a model). There is no "low confidence" signal. A refusal is never retried on another model; an API error or a busy service is not an escalation reason either.

Routing never changes the customer's charge: the task is priced by its rate card once, whichever model answered and however many calls it took. Every call of a task is recorded against that one execution, with the route taken (`aiUsage.route`) for staff economics only; the Owner sees, at most, "Read twice: a first reading, then a deeper reading because the evidence conflicts. Charged as one reading."

**Rollout and rollback.** The deployment setting `AI_ROUTING` holds the enabled policy ids (comma-separated, or `all`); unset or `off`, every task runs exactly as before. Recommended: enable `quality_review` and `applicant_document_text` in the sandbox, compare the escalation rate and suggestion acceptance for two weeks, then production. Rolling back is removing the id.

## 3. Quality and applicant documents

- Quality still reviews every completed job; the rules' findings are always produced, serious and held cases never reach an AI reader (a person reviews them), and every AI finding is still checked against the evidence ids before it is kept. A reading is keyed to the evidence state (`assembled.stamp`), so new evidence makes a new reading.
- Applicant text files are read without a model where possible (TXT and Word text is extracted locally); every fact must quote words that are really in the file. The economical first pass escalates when more than 25% of its quoted facts fail that check.
- **Missing**: Quality's reader sees evidence as text lines; photo pixels are not sent to it. Sending relevant photos needs an image-capable first pass and a per-case image limit (the policy has `images: 0` today). PDFs with a text layer are still sent as PDFs; local PDF text extraction would need a dependency and was not added. A re-read on new evidence does not yet include the previous reading's summary as context.

## 4. Bounded execution (`convex/lib/ai/taskBudget.ts`)

Each policy carries aggregate limits for the whole task: input tokens, output tokens (which include billable reasoning tokens), calls, retries, escalations, tool steps, paid tool calls, pages, images, media seconds and duration. A `TaskBudget` absorbs the meter's calls, so retries and escalations draw on the same total; it is never reset per call. Quality and applicant reading check it before escalating; when it would be exceeded the checked first reading stands, and nothing unfinished is marked complete.

Already in place: Chat stops at 8 tool steps, 16,000 output tokens and 4 minutes and says so; media jobs have a monthly ceiling and are never re-sent after a provider accepted them; external actions in chat are idempotent and never repeated by a retry.

**Missing**: Chat has no aggregate input-token ceiling across its steps, and its context is not pruned between steps; the `chat_response_standard` policy records the intended limits but is not wired. Cached answers with invalidation on business changes do not exist.

## 5. Allowances and margins

Summary of [07-plan-simulation.md](07-plan-simulation.md):

- The reconstructed normal months reproduce the earlier totals (930, 3,700, 8,760). Of those, 150, 760 and 2,530 credits are at **hypothetical** rates.
- With 25% more activity every proposed allowance holds (1,167 of 1,500; 4,589 of 5,000; 10,919 of 12,000). A hiring spike, heavy chat month or creative-heavy month can exhaust Operate; heavy chat can exhaust Expand.
- **Chat is the largest provider cost on every plan**, not Quality: at the assumed shape a standard chat answer costs about 3.9 cents against 1 credit. Routing Quality and applicant text files saves about $5 (Operate) to $28 (Expand) a normal month.
- At the stated assumptions, routed gross margin in a normal month is about 77% (Essentials), 75% (Operate), 64% (Operate at $199) and 63% (Expand). Expand does not reach 70%. The report lists the provider budget and the price the target would need.

What would move Expand to 70% (each needs evaluation before it is adopted): a larger cached share of chat input (system prompt, tools and company context), pruning repeated context between chat steps, an evaluated economical route for simple chat lookups, and pricing Quality readings at a rate that covers a deeper reading. Lowering the allowance is the alternative, with the obvious cost to customers.

Recommended allowances: keep **Operate at 5,000** (approved). **Essentials 1,500** and **Expand 12,000** cover normal use plus 25% at the reconstructed mix, but stay provisional until Essentials' agents are decided, Prospector's usage is modeled and the hypothetical rates are priced or dropped.

## 6. Credit accounting

Unchanged and already correct: customer pricing by task, independent of the model; the applied rate card version on every execution; bounded units for documents (per file, per 10 pages), recordings (per 10 minutes), research (up to 5 searches) and media (per fixed size or length); atomic holds and idempotent settlement; internal costs of failed attempts.

Added: `SETUP_ALLOWANCE` (off, no amount) for a separately tracked onboarding allowance; the simulator's "first month with imports" scenario estimates what an import month uses before anything is run.

## 7. Usage screen

Settings › Plan & Usage › Usage already showed credits remaining and renewal, consumption by agent and task, history, spending controls, top-ups and what happens at zero. Added a card, **Will this cycle's credits last?** (`CyclePace` in `src/components/app/billing/usage.tsx`, `convex/lib/billing/pace.ts`):

- The estimated end-of-cycle use as a rounded range, against what is available, with a verdict: On pace, Close to the limit, or Likely to run short, and a run-out date when it applies.
- No estimate until a week into the cycle and two weeks of use; it says so instead of guessing.
- Larger work holding credits right now (10 credits or more).
- Creative Studio's credits this month and its optional limit (the per-agent budget the Owner already sets).
- Buy credits and Compare plans when the pace is tight, with the reminder that records, schedules and manual work keep working at zero.

No token counts, model names or margins appear there; they stay in Staff › Account Economics.

## 8. Production configuration still required

1. Decide Essentials' three agents, and whether Operate stays at seven agents or drops to the proposal's six, then add Essentials to the catalog and Autumn (not done here: `atmn push` would publish it).
2. Approve or drop rates for Quality, Care and Retention readings, as a new rate card.
3. Verify per-image and per-second media prices and add them to the registry; until then media cost is unknown.
4. Set `AI_ROUTING=quality_review,applicant_document_text` in the sandbox first; production after the evaluation in §2.
5. Record Prospect brief and Growth reply costs in `aiUsage`.
6. Fix Operate's "four AI agents" description.
