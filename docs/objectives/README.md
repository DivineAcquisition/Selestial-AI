# Selestial Objectives

An objective is something the Owner or a Manager asks the team to accomplish, such as "Get 3 cleaners ready in 21
days" or "Answer 90% of routine requests within 30 business minutes". Selestial turns the request into a plan card
from the company's own records. Nothing runs until a person presses Start. Once started, Selestial measures progress
from the records, wakes the right agent when there's work only it would pick up, and says plainly what's waiting on a
person. The decisions, by phase, are in [ledger.md](ledger.md).

## What can be asked

| Kind | Lead | Type | What counts |
|---|---|---|---|
| `recruiter.ready_cleaners` | Recruiter | target | Cleaners newly marked ready, in the role's ZIP codes and availability |
| `dispatch.coverage` | Dispatch | standard | Visits with every place accepted H hours ahead, checked once at that mark |
| `sales.net_recurring` | Sales | target | Net change (or total) in scheduled recurring value a month. Owner only |
| `retention.recovered_bookings` | Retention | target | Confirmed bookings from inactive customers after return outreach, net of discount. Owner only |
| `care.first_response` | Customer Care | standard | Routine requests with a first reply inside M business minutes |
| `quality.review_coverage` | Quality | standard | Done visits reviewed within H hours with complete evidence |
| `marketing.campaign_bookings` | Marketing | target | Bookings through a launched campaign's own link, each once |
| `prospector.walkthroughs` | Prospector | target | Each business's first walkthrough after its handoff to Sales |

A Sales growth objective can bring in the team (`team: true`). Retention keeps current customers; Marketing prepares
demand when open quotes are short; Dispatch's capacity is read. It's still measured once, from the recurring plans.

## The rules that don't bend

- **Nothing starts by itself.** A draft runs nothing. Start binds the exact plan version a person reviewed.
- **No new authority.** An objective only references agent runs. Each run is limited to the plan's allowed actions,
  and every action still goes through the agent's own gate, approval levels and contact rules. A suggested change is
  never applied by Selestial; a person previews and confirms it (decision D22).
- **Measured from the records.** Evidence is one row per business fact, recorded with why it counts or doesn't. A
  later correction (a cancellation) is kept, never erased. Standards record each check once, at its mark.
- **Money is the Owner's** (decision D18). Anyone else sees the share of the way, never an amount.
- **Stopping cancels nothing else.** Bookings, plans, applicants, cleaners and anything already sent stay as they are.

## Switches

| Switch | Who | What it stops |
|---|---|---|
| Staff off switch (`objectives.setAvailability`) | Selestial staff admins, with a reason | Objective-owned work and new starts for one company. Recorded in the company's history |
| Owner's stop (`objectives.setStopped`) | The Owner | The same, for their own company |
| `OBJECTIVES_PAUSED=1` (Convex environment) | Selestial engineering | Objective work and starts on the whole deployment |
| Pause / pause until a date | Owner or Manager | One objective. It resumes at the start of that day on the company's clock |

None of them touch the agents' own routines or other work. Turning a switch back on resumes what was active.

## Cost controls

- Each plan step has its own run budget (`maxRuns`). When it's used, the objective says so and a person renews it by
  changing the plan.
- Each step is woken at most once per cadence cycle (1 to 24 hours), and only when there's work only it would pick up.
- A company's objectives start at most **48 agent runs in any 24 hours**, across every objective
  (`OBJECTIVES_DAILY_RUN_CAP`, 1 to 500). At the cap, the objective logs it once a day and keeps measuring.
- Measuring uses no model calls. Agent runs are charged like any other run on the company's plan.

## Telemetry

- **Staff console → company → Selestial Objectives**: on or off and by whom, active objectives by kind, paused,
  blocked, agent runs in the last 24 hours against the cap, and **checks running late** (an active objective more
  than 30 minutes past its check means the 15-minute sweep isn't keeping up).
- **Deployment logs**: one JSON line per ending (`objectives.closed`: ids, kind, result, days) and per daily cap hit
  (`objectives.daily_cap`). Ids and outcomes only; never names, messages or amounts.
- **Each objective's own activity log** (`objectiveEvents`): every start, check result, miss, correction, suggestion,
  pause and ending, with dedup keys so a retried worker never logs twice.

## Deployment checklist

Every phase shipped as its own PR, merged when CI was green (decision D16). For any change to objectives:

1. CI green on the PR: "Lint, types, tests", "Build (deploys nothing) and smoke", "Interactions in a browser"
   (including "Objectives screens").
2. If the detail or list queries changed, regenerate the browser fixture:
   `OBJECTIVES_SCREENS_OUT=tests/fixtures/objectivesScreens.json npx vitest run convex/objectivesScreens.test.ts`,
   then `node tests/objectives/run.mjs` (16 checks, desktop and phone).
3. Schema changes are additive only: new optional fields, new indexes, no removed index. `convex/reconcile.test.ts`
   must pass, and any new staff-only query is added to its allowlist.
4. After merge: the Vercel production deployment is READY, its log shows "Deployed Convex functions to
   https://stoic-gazelle-731.convex.cloud", and production runtime errors stay clear.
5. Staff console: no checks running late for a pilot company after the next sweep.

## Rollback plan

In order of reach, smallest first:

1. **One objective misbehaves**: the Owner or a Manager pauses or stops it from its page. Nothing else changes.
2. **One company**: a staff admin switches objectives off for it in the staff console, with a reason.
3. **Every company**: set `OBJECTIVES_PAUSED=1` on the Convex production deployment. Objective work and starts halt
   at the next step; agents' other work carries on. Unset it to resume.
4. **A bad release**: Vercel's "Instant Rollback" restores the previous site. The backend stays on the new
   functions, so every release keeps functions backward compatible with the previous site
   (docs/foundation/06-deployments.md). Schema is additive, so the previous code reads the new records.
   Engineering then fixes forward with a PR.

Objectives, plans and evidence are kept through every step above, so nothing is lost by switching off.

## Accessibility

Progress is a `meter` or `progressbar` with its numbers written out. Each per-check strip square has a
screen-reader label. Every control is keyboard reachable, and the date fields have labels. Pages don't scroll
sideways on a phone and render with reduced motion. All of this is checked in the browser by `tests/objectives/run.mjs`.

## Not verified live

Real agent runs (model calls), real messages, campaign launches and prospecting email are proven with provider
doubles and convex-test only (decision D17). The founder walkthrough ([walkthrough.md](walkthrough.md)) is the first
live check, on a test company.
