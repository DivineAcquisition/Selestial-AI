# Learning from cleaning company operations

How Selestial's agents use approved operating knowledge, learn from reviewed examples, and are measured against
verified outcomes, without touching live work. Sales quote follow-up is the first workflow; the same evaluation
mechanism covers every agent, with gaps marked.

Everything here was built and tested with fictional companies (Brightway Home Cleaning, Juniper & Pine Cleaners) and
generated records. No real company's records were imported, no provider was called, and no model was trained.

## Capability map (as found, December 18, 2026)

A quote follow-up, end to end:

| Step | Where | Rules or model |
|---|---|---|
| Reminder planned after a quote is sent | `convex/lib/sales/agentFollowUps.ts` `planFollowUp`, timing from the Playbook or the owner's rule (`lib/sales/quoteRule.ts`) | Rules |
| Reminder comes due | `convex/salesFollowUps.ts` `due` → `lib/sales/runs.ts` `enqueueRun` (key `follow-up:<id>`, so a repeated trigger is one run) | Rules |
| Run | `convex/salesAgent.ts` `run` → `lib/sales/agent.ts` `advance` | Rules; a model only reads and rewords when `SALES_MODEL=claude`, `ANTHROPIC_API_KEY` is set and credits are held (`lib/sales/claude.ts`) |
| Still due? | `dueProblem` → `lib/sales/decide.ts` `reminderProblem` (extracted here so replay runs the same check) | Rules |
| Can it reach the customer? | `lib/sales/outbox.ts` `canReach` → `lib/messaging/policy.ts` `checkSend` (consent, opt-outs, quiet hours, sender) | Rules |
| Authority | `lib/sales/actions.ts` `routeAction` → `lib/authority.ts` `authorityFor("sales.follow_up")`: off / propose (approvals queue) / execute; first review batch until the Owner decides it | Owner settings |
| Provider evidence | `convex/messaging.ts`: `message.sent` only after the provider accepts | Provider |
| Quote resolution | `convex/quotePage.ts` acceptance and decline; `salesQuotes.expiresAt` expiry | Customer |
| Outcome | `convex/intelligence/outcomes.ts` `quote_follow_up`, key `customer:<id>`, 14-day window: accepted → verified; declined, expired, window ended → not achieved (kind tells them apart) | Rules |
| Staff measurement | `convex/intelligence/improvement.ts` (≥ 10 decided, ≥ 2 companies), `improvementJobs.ts`, `api.ts` `improvement` | Rules |

Deployment flags that change behaviour: `SALES_MODEL`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`,
`ELEVENLABS_API_KEY`, `MESSAGING_PROVIDER`, `EMAIL_PROVIDER`.

Timestamps, real or planned:

- Real: `salesQuotes.sentAt`, `acceptance.at`, `declined.at`; `salesFollowUps.doneAt`; `jobs.completionReportedAt`;
  `timeEntries` start and finish as received (verified cleaner time, with `reportedStart/End` beside them).
- Planned: `salesQuotes.expiresAt` (a deadline), `salesFollowUps.dueAt`, `jobs.startsAt/endsAt`.
- `importedHistory` (the migration's visit history) has a day, a service and a price: no labor time.

### Discrepancies reported, not changed

- The privacy notice in force (`privacy-2026-12-10`, `convex/lib/trust/documents.ts`) says no AI model provider is
  connected and agents run on rules. The code has provider paths that send company content when their keys are set
  (`convex/lib/learning/dataUse.ts` `PROVIDER_PATHS`): Anthropic (Sales reading and rewording, agent runtime,
  Recruiter drafts, PDF and image reading, Chat), OpenRouter (runtime fallback), ElevenLabs (transcription), OpenAI
  (memory embeddings). Staff › Learning lists the ones configured on the deployment it runs on.
- The subprocessor list is database-backed (`trustProviders`) and could not be compared from code.
- `src/lib/trust/register.ts` lists AI training as planned. Nothing here changes it.

## Data use

`convex/lib/learning/dataUse.ts` `eligibility(source, request)` decides each use. The company always comes from the
signed-in member (`lib/builders.ts`), never from arguments, and every read checks the row's company again.

| Purpose | Allowed from | Destination |
|---|---|---|
| Answer one company's question | That company's approved knowledge and authorized records | That company's answer |
| Review a decision | That company's own evidence, by reference; reviewed examples only with evaluation rights | That company's review case |
| Review platform performance | Minimized telemetry only: counts and labels, ≥ 2 companies | Staff screens |
| Publish industry guidance | Original or licensed guidance with documented rights and a reviewer; never a company's records | All companies, wording only |
| Train or evaluate a shared model | Synthetic, or independently cleared for that exact purpose and recipient | **Disabled for company records** |

Fitting a model on one company's own records is training too, and is refused like any other fitting: the notice in
force says no company's records train any model, and product commitments, participating-company authority and
provider processing are not reconciled with it. No checkbox or argument changes that.

Transcripts, contact details, applicant records, access instructions and job photos are not copied into cases,
datasets, logs or prompts: a case holds ids, a first name only when it is a name (`capture.ts` `greetingName`), and
the message the decision was about. Unmapped history columns are never stored.

Withdrawal (`withdrawalPlan`, `learning.ts` `withdrawImport`) stops processing at once, removes the file's rows and
records in batches (records it corrected go back to the earlier file's values), invalidates what was derived, and
flags datasets and model versions; it never claims that deleting records removes what a model already learned.

## History-only import

`convex/lib/learning/history.ts` (pure) and `convex/learning.ts` (functions); tables in `convex/lib/learning/schema.ts`
(`historyImports`, `historyRows`, `historyRecords`), registered for company deletion and export.

- One file per kind of record: opportunities, quotes, follow-ups, quote decisions, bookings, visits, payments, refunds.
- Explicit header mapping chosen by the Owner. `suggestMapping` suggests (HighLevel-style headers included); nothing
  assumes a universal schema.
- Preview before anything is written: mapped fields, duplicates in the file and already imported, missing ids, values
  that can't be read (by field), empty rows, date span, date-only rows, and how many records each measure could use.
- Money in integer minor units with a currency. A comma is read only as a thousands separator in whole groups ("1,234.50"); "320,00" is refused in the preview rather than read as 32,000.
- Times without a zone are read on the company's clock; date-only precision is kept; `03/04/2026` is refused unless
  the Owner says which order dates are written in. Event time (`eventAt`) and ingestion time (`ingestedAt`) are kept apart.
- Identity is company + source + entity + external id (+ quote revision). Two companies can hold the same ids.
- Links (lead → quote → revision → follow-up → decision → booking → visit → payment → refund) resolve within one
  source; a reference to nothing stays unmatched and kept; a quote with several revisions waits for review.
- Restartable, idempotent batches of 200 from a stored cursor; a later file with the same key corrects the record
  (revision + 1, the prior kept); rollback restores in order; a resume never starts a second chain.
- Only the Owner imports (support sessions cannot); Owners and Managers read.

History never enqueues outreach, replays approvals, sends reminders, invites cleaners, creates balances, schedules
jobs, charges for AI or changes current totals. `convex/learning.test.ts` counts 18 live tables and the scheduler
before and after an import and asserts they are unchanged and that only `learning:runBatch` was scheduled.

### Field-level mapping example (fictional HighLevel quote export)

```
Quote ID,Opportunity ID,Date Sent,Quote Total,Version,Valid Until,Customer Email
Q-1000,OPP-0,2026-03-02 10:15,$320.00,1,2026-03-16,person0@example.com
```

| Field | Column | Read as |
|---|---|---|
| Quote ID (needed) | `Quote ID` | `highlevel:quote:Q-1000#v1` |
| Opportunity or lead ID | `Opportunity ID` | link to `highlevel:opportunity:OPP-0` when that file is imported |
| Sent (needed) | `Date Sent` | 2026-03-02 10:15 America/Chicago, minute precision |
| Quoted amount (needed) | `Quote Total` | 32000 USD minor units |
| Quote version | `Version` | revision 1 |
| Valid until (planned) | `Valid Until` | date-only deadline |
| — | `Customer Email` | not mapped, never stored |

Outcome reconstruction (`reconstructQuotes`) is pure: accepted, declined, expired, still open, missing evidence,
unresolved after the 14-day window, each with the checks history can't support (no revision, contradictory decisions,
date-only order). Labor: only verified worked minutes or actual start and finish; elapsed time, summed cleaner
minutes, planned hours and travel stay distinct (`laborEvidence`).

## Knowledge

Company Knowledge (`convex/lib/knowledge/*`) holds private instructions; Playbooks, agreements, pricing, permissions
and approvals stay where they are and win over knowledge. Industry guidance (`industryGuidance`,
`lib/learning/guidance.ts`) is separate, versioned and attributable; it suggests wording only (prices, percentages,
discounts, waivers, availability and authority claims are refused at publish), is published by someone other than its
author, and supersedes earlier versions without deleting them. Five labelled synthetic examples: service inclusions,
add-on questions, a different date, a quote awaiting a decision, a complaint before rebooking.

Retrieval reuses the existing indexed search (`lib/knowledge/retrieve.ts`): permitted passages only, rechecked against
the live version, scoped to the customer and service, limited in number, with source references and versions
recorded. Missing or contradictory facts escalate through the existing review.

## Quote follow-up: decisions, outcomes, corrections, replay

- `lib/learning/capture.ts` rebuilds a `QuoteSnapshot` for a real reminder as of its decision time (quote status then,
  last message before it, Playbook answers, retrieved knowledge with versions, add-on prices frozen in the quoted
  service version). Consent, permission and knowledge are read as they are today and the case is flagged so.
- `learningCases` holds the decision; `learningEvaluations` holds what it came to, separately, from the live outcome
  tracker. Runtime outcome states are untouched; evaluation flags `legacy_incomplete` rows as missing evidence.
- A sent message, quote acceptance, booking, completed visit and payment are separate stages
  (`cases.ts` `chainStages`); a sale is never inferred from a message.
- `learning.replay` runs the production rules (`baselinePolicy`, which calls `reminderProblem`, `approvedAnswer`,
  `readByRule` and the live words) and the candidate on the frozen snapshot, through a recording boundary. Nothing is
  sent, queued or charged; the replay is recorded.
- `learning.correct` turns an owner correction into a Company Knowledge entry in Needs review, scoped to the customer
  as an exception or company-wide. Nothing changes until it is approved there.

The candidate (`candidatePolicy`) answers "is the fridge included?" from approved knowledge for this customer and
service: optional extra and no add-on price → says so and asks whether to quote it, inventing no price; a live add-on
price → quotes that price only; contradictory or missing → review; accepted or opted out → no reminder. Adopting it is
a reviewed code change to `lib/sales/agent.ts`, not a setting.

## Evaluation harness

`lib/learning/harness.ts`, 26 frozen cases in `lib/learning/fixtures/quoteCases.ts` (8 authoring, 18 held-out),
including stale approvals, an edited quote, a partial deposit, an opt-out after scheduling, a repeated event, both
sides of a time-zone expiry, an ambiguous service name, contradictory knowledge, two companies with the same customer
id, and embedded instructions in a document. Policies get a deep-frozen copy of the input and never the label.

Metrics with numerator, denominator and missing evidence: correct action, evidence support, policy fidelity, missed
and unnecessary escalation, unsupported price, duplicate action, forbidden disclosure, unauthorized send; cost per
decision. Release conditions: zero unauthorized sends, cross-company disclosures and invented prices. A deliberately
leaky policy fails them (`learning.test.ts`).

Run it: `npm run learning:eval` (`-- --split all`, `--out file.md`, `--json file.json`), or Staff › Learning › Run the
suite. Measured on December 18, 2026, held-out cases: correct action 83.3% → 100% (18/18), unnecessary escalation
23.1% → 0% (0/13), every release condition kept by both. These fixtures were written alongside the candidate, so they
favour it; they say the candidate is worth reviewing, not that it is better for any real company.

Observed outcomes are not causal claims. The future trial is defined before anything runs (`QUOTE_TRIAL_PLAN`:
eligible open quotes at companies that authorize it in writing, primary outcome accepted within 14 days, ≥ 100 per
arm, stop on any unauthorized send, disclosure or invented price, or opt-outs up by 1 point). It is not running.

## Agents

`lib/learning/agents.ts`: Sales — replay and outcomes; Recruiter, Dispatch, Care, Retention — outcomes only (read-only
evaluators over `outcomeRecords`); Quality, Marketing, Prospector, Finance/Home — not instrumented, shown as "Not
measured", never 0%. Shared measures need ≥ 10 decided from ≥ 2 companies; a company's private view (Decision review)
needs the sample size only and pools nothing. No agent is unlocked and no entitlement or autonomy level changes.

## Offline labor experiment

`lib/learning/labor.ts`, synthetic only, production inference disabled. Target: summed verified cleaner-minutes
(2 × 90 = 180). Scheduling-time features only (service, frequency, bedrooms, bathrooms, size, pets, approved extras,
crew size). Duplicates collapse before a time split; statistics come from training rows only. Grouped median with
sparse fallback against a small ridge regression. On the generated set: grouped median MAE 62.2 min, ridge 46.7;
under-estimates about half the time for both; the rare service gets no estimate. Each run records a manifest
(dataset, eligibility, feature schema, window, code version, models, metrics, fallback). Promotion needs a real,
authorized holdout and an explicit release decision. No real-company claim follows from it.

## Fine-tuning preparation (validation only)

`lib/learning/replyClassifier.ts`: 30 fictional quote replies labelled scope question, scheduling question,
acceptance, decline, opt-out or uncertain, with reviewer, provenance and rights; one duplicate dropped; groups kept
whole on one side of the split. Arms: production rules (5/7 held-out), reviewed examples (3/7), existing model with
context — not run (it would call a paid provider). `validationJsonl` exports the held-out side marked
`validation_only`. No training job, no real records, no credentials.

## Screens

- Company knowledge › Decision review (`/app/knowledge/decisions`, Owners and Managers): what decisions came to,
  per-agent measures with gaps, captured decisions with evidence (version then and now), replay side by side,
  corrections to Needs review, and history files with preview, import, rollback, resume and withdrawal (Owner).
- Staff › Learning (`/staff/learning`): data use and provider discrepancies; runs with baseline and candidate on the
  same held-out cases, release conditions, approve/reject (admin), rollback to the previous approval, run history;
  every agent's measure; industry guidance lifecycle; offline experiments and retirement. Offline cost is Selestial's
  and is never billed.

How they were exercised: server-side role checks in `convex/learning.test.ts` (Owner, Manager, Office, another
company) and `convex/learningStaff.test.ts` (admin, non-admin staff, non-staff); rendered per role in
`src/components/app/knowledge/decisions.test.tsx`; and once in Chromium over answers the Convex tests produced
(a real captured Sales reminder, its replay and correction, a staged file with a duplicate, a missing id and
"320,00"), with `convex/react` swapped for the interaction harness's stand-in. That run checked the Owner's flow
(open a case, replay, correct for this client only, preview, choose a CSV, suggested mapping, stage), that the
Manager gets no import controls, no sideways scroll at 375px, that the Staff panel shows every agent with gaps
marked, and that only `learning:*` functions were called. It is not a signed-in run against a deployment.

## What a first real company (Novara Cleaning) would need

Nothing about Novara is in code. Before any import: the Owner's written authority for the purpose "review our own
decisions", exports from HighLevel (or another system) per entity with stable ids, a quote revision column if quotes
were edited, decision rows (accepted, declined, expired) with times, the time zone the system wrote times in, and,
for labor, per-cleaner actual start and finish or worked minutes. The Owner maps each file and reviews the preview.
Prior client work gives no right to train on Novara's records; training of any kind stays off until the notice,
product commitments and Novara's authority are reconciled and separately approved.
