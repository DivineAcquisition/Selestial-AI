# Selestial Objectives: architecture

The owner tells Selestial what to accomplish. Selestial writes a plan the owner reviews, starts it only when the owner
presses **Start objective**, and keeps an honest record of how close the team is, what happens next and whether the
owner is needed. This page describes how that is built. The capability audit is in
[01-capability-map.md](01-capability-map.md) and progress is tracked in [ledger.md](ledger.md).

## 1. Principles

- **Nothing starts by itself.** A plan is a draft until a manager or the owner presses Start (or Approve change for a
  revision). Neither Selestial's chat nor an agent can activate a plan.
- **One engine, many kinds.** Every objective is a row in `objectives` and is driven by the shared engine
  (`convex/lib/objectives/engine.ts`). What is particular to one goal, such as how it is measured and which
  actions it may use, lives in a *kind* (`convex/lib/objectives/kinds/*`) registered in
  `convex/lib/objectives/registry.ts`.
- **Reuse, don't duplicate.** Work is done by existing agent runs (`enqueueAgentRun`). They go through the existing
  gate, approvals, guardrails, messaging, billing (`executionId`) and notifications (`notifyMembers`). There is no
  second scheduler, no second comms pipeline and no second chat.
- **Progress is counted from records, never from model output.** A kind's `measure` reads company records and
  returns evidence items. The engine stores them in `objectiveEvidence` and counts only those. Model text is never
  executed or counted.
- **No promises.** Copy never promises a hire, a booking, revenue or another person's reply. Health says whether the
  pace is *supportable*, not whether the result is certain.

## 2. Data (additive, `convex/lib/objectives/schema.ts`)

| Table | Holds |
| --- | --- |
| `objectives` | One row per objective: kind, request, scope, target, baseline, deadline, lifecycle, health, result, current count, revision pointers, work token, blocker, next step, progress picture and scheduling fields. |
| `objectiveRevisions` | Each plan version: steps, approvals, usage words, gaps, an open question and a `bindsTo` hash of what the owner reviewed. |
| `objectiveEvidence` | One row per counted record (by record ID), with `counted` and `milestone`. Baseline rows mark what already existed at the start, so it is never counted as gained. |
| `objectiveEvents` | The activity feed: created, started, counted, reversed, blocked, paused, resumed, completed and so on. |

`agentRuns.objective` (optional) ties a run to `{ id, revision, step, token }`. `companies.objectives` (optional)
holds the per-company staff off switch. All fields are optional on existing tables, so old records stay valid and no
migration is needed.

## 3. Lifecycle, health and result are separate

- **Lifecycle** (what the owner controls): `draft → active ⇄ paused → completed | cancelled → archived`.
- **Health** (how it is going while active): `not_started`, `on_track`, `at_risk`, `behind`, `blocked`,
  `insufficient_data`, `met`. `healthOf` in `metrics.ts` only says on_track when the pipeline *supports* the
  remaining gain in the time left.
- **Result** (only once closed): `achieved`, `partially_met`, `missed`, `unverified`.

## 4. Flow

1. **Prepare.** Through chat (`propose_objective`), an agent chat tool or `objectives.prepare`, the engine checks
   the kind and scope, resolves the deadline in the company's time zone (end of the local day, at most 366 days),
   writes a draft revision with gaps and an optional question, and returns an `objective` message part. The same
   `dedupKey` reuses a draft rather than creating a second one.
2. **Review.** The plan card (`src/components/app/objectives/plan-card.tsx`) shows facts, first actions, what the
   owner keeps, gaps, approvals and usage. Adjust re-prepares. Keep as draft leaves it.
3. **Start.** `objectives.activate` checks the revision is current, `bindsTo` matches what was shown, no question is
   open, the switch is off, and the lead agent is available on the plan. On the first activation it measures the
   baseline and writes baseline evidence. The revision becomes active, `workToken` goes up and an evaluation is
   scheduled. A second press is harmless (`{ already: true }`).
4. **Evaluate.** `internal.objectives.evaluate` runs on schedule (at most every 6 hours, never after the deadline),
   when a related event happens (`wakeForEvent`, debounced 5 s, from the `recordEvent` hook) and from the 15-minute
   sweep cron. It measures, records evidence idempotently, writes events and notices (`objective_update` with
   dedupe keys), closes when met or past the deadline, and sets health, blocker, progress and the next step.
5. **Dispatch.** When the next step needs work, the engine enqueues **one** agent run at a time for the lead agent,
   at least 20 hours apart, with backoff and at most 6 attempts. The run acts as the member who started the
   objective, via `"selestial"`, limited to the kind's `allowedActions`. Every gated tool call checks
   `objectiveStop` (`guard.ts`): a paused, cancelled or superseded objective (token mismatch) stops the run at the
   gate.

## 5. Controls and kill switches

- Owner and manager controls: pause (optionally until a date), resume, cancel, archive, discard a pending change.
  `controlEffects` says in plain words what each will do before it is confirmed.
- **Per company:** `companies.objectives.stopped`, set by staff (`objectives.setStopped`, admin only).
- **Global:** the `OBJECTIVES_PAUSED=on` environment variable on the Convex deployment.
- Either switch blocks new starts and objective-owned agent work. Other agents and workflows keep running.

## 6. Access

Reads need a manager role and access to the lead agent (`mayRead`). Starting and controlling need a manager. Office
members and other companies are refused. Agent-side tools refuse when called from an objective-owned run, or when the
requester is not a person, so an objective can never create or start another.

## 7. Billing

There are no new charge types. Agent runs bill through their existing path. Progress reads, evaluations and
reconciliation are free. The plan shows usage words such as "Up to 1 credit a day".

## 8. Surfaces

- **Today:** "What would you like your team to accomplish?" with up to four starters and the open objectives, the
  ones needing the owner first (`ObjectivesToday`).
- **Chat:** the plan card renders in the main chat and in agent chats.
- **`/app/objectives`** with shelves (open, drafts, completed, archived) and **`/app/objectives/[id]`**, which answers
  what was asked, how close the team is, what's next and whether the owner is needed, plus activity, controls, usage,
  evidence and history.

## 9. Rollback

Set `OBJECTIVES_PAUSED=on` to stop all objective-owned work at once. Reverting the commits removes the surfaces. The
tables and optional fields can stay: nothing else reads them.
