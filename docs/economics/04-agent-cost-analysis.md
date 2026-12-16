# 04 · Agent and task cost analysis

Every saving here is **SIMULATED**. It counts only once its evaluation passes (03) and real months in `aiUsage` confirm it. Measured savings so far: **none**. No lever is on, and no production month could be read.

## Levers and their simulated effect (Operate baseline: 61.1% today)

| Lever | Flag / state | What it does | Simulated effect |
| --- | --- | --- | --- |
| Economical-first chat | policy change, **not built** | Standard chat starts on Haiku and moves up on a signal (25% assumed) | The single largest: chat goes from 5 credits' cost to under 1 |
| Routine agent runs on Haiku | `AGENT_LEVEL2_ECONOMICAL`, built, off | Level 2 (50% of runs) on the economical model | Agent run expected cost $0.060 → about $0.031 |
| Sweep precheck | `AGENT_SWEEP_PRECHECK`, built, off | No model run when nothing waits | About 5% fewer runs (ASSUMED); removes empty runs entirely |
| Prompt caching 60% | billing simulator lever | Stable system prompts and tools cached | Chat input cost −30% or more |
| 25% shorter chat context | billing simulator lever | Trim company context to what the question needs | −25% chat input |
| Quality rules first | billing simulator lever | 30% of cases decided by rules | −30% Quality readings |
| Scans read locally | billing simulator lever | 40% of scans read from local text | Applicant files −50% when routed |
| Scheduling | billing simulator lever | 20% fewer agent runs | −20% agent runs |
| **All together** | | | **Operate 61.1% → 82.7%; Expand 41.5% → 74.6%** |

## Deterministic-first

Work that a rule can decide is never sent to a model. In place today: Dispatch, reminders, rule-read hiring, sales and care messages, template replies. Proposed:

- Quality cases with clean evidence (all photos present, checklist complete) are closed by rules.
- Retention "quiet customer" detection is already code; only the wording uses a model.

## Event-driven execution

Daily sweeps run for every company whether or not anything waits. The precheck uses the sweep tool's own queries (quiet opportunities, quiet customers) and starts nothing when they are empty. That makes a run, its cost and its credit happen only when there is work.

## Prompt and context

- Keep tool definitions and system prompts byte-stable so they cache (Haiku and Sonnet cache from a 512-token prefix).
- Put the volatile parts (date, company state) after the cached prefix.
- Measure `cacheReadTokens` and `cacheWriteTokens`; they are now recorded per call.

## Agent-by-agent review

| Agent | Plans | Main AI work | Cost driver | Recommendation |
| --- | --- | --- | --- | --- |
| Sales | all full plans | message reading, follow-ups, daily sweep | Agent runs at level 2 | Level 2 on Haiku; sweep precheck |
| Recruiter | Recruiter, all | hiring mail reading, replies, applicant files | Applicant files on Opus | Text files on Haiku (routed policy exists); scans from local text first |
| Dispatch | all full plans | rules | none | Keep deterministic |
| Retention | Operate+ | quiet customers, assessments | Daily sweep, unpriced assessments | Precheck; price assessments at 1 |
| Marketing | Operate+ | campaign drafts | Opus drafts | Price at 30, or move drafts to Sonnet after evaluation |
| Customer Care | Operate+ | care message reading | Unpriced reading | Price at 1 |
| Quality | Expand | Quality readings with photos | Unpriced, $0.06–0.14 each | Rules first; price at 6 |
| Prospector | coming soon | research, lookups | UNKNOWN (no cost model) | Model costs before release |

No change here affects how applicants are evaluated or ranked. Applicant evaluation stays unpriced and unbuilt, and no new ranking method is introduced.
