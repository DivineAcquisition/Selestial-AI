# Agents working together

An agent can ask another agent, wait for the answer without a model running, and go on with the person's own request in the
same chat. Before this, `ask_agent` was one-way: it started the other agent's run and nothing brought the answer back.

On for every company (the owner's decision of December 29, 2026). Its Owner or Selestial staff can switch it off for one
("Turning it on and off"); then `ask_agent` works exactly as before.

- [What it looks like](#what-it-looks-like)
- [Records](#records) · [States](#states) · [The way back](#the-way-back) · [Evidence](#evidence) · [Limits](#limits)
- [Shared context](#shared-context) · [Watching for a change](#watching-for-a-change) ·
  [Following a workflow](#following-a-workflow) · [One question, several agents](#one-question-several-agents)
- [Screens](#screens) · [Turning it on and off](#turning-it-on-and-off) · [How it is going](#how-it-is-going)
- [Try it on this computer](#try-it-on-this-computer) · [Checklist](#checklist)

## What it looks like

> **Owner to Sales** Can we take a three-hour clean every Friday at 9 AM in Baltimore for the next eight weeks? If Friday is
> unreliable, find a better day. Don't contact the customer or book anything yet.

| | Before | Now |
|---|---|---|
| 1 | Sales starts a Dispatch run and answers "I asked Dispatch." | Sales asks Dispatch (`ask_agent`, `needAnswer`) and stops. Its run is `waiting_reply`: nothing is charged and no model waits |
| 2 | Dispatch's answer stays in Dispatch's own run | Dispatch has no crew size, so it asks for it on the same question (`request_clarification`) |
| 3 | | Sales looks in the services. No record has it, so the owner is asked once, in the chat |
| 4 | | The owner answers in the chat or on the card. Dispatch runs `check_recurring_coverage` over the eight real dates |
| 5 | The owner opens Dispatch, reads it and tells Sales | A fresh Sales run reads the answer with what it rests on, and answers in the chat. "Don't contact, don't book" held all the way |

The figures are counted from the schedule each time (`lib/dispatch/recurring.ts`), with eligibility, travel, time off, other
visits, holds and the crew. Another schedule gives another recommendation (`collaboration.test.ts`, "recommends the other
day when the records say so").

## Records

`convex/agents/collab/schema.ts`. Seven tables, all new; nothing existing was reshaped. New optional fields: `agentRuns.collab`,
`agentRuns.restrictions`, `agentRuns.subjectKey`, `agentThreadMessages.collabId`; new run status `waiting_reply`.

| Table | Holds |
|---|---|
| `agentConversations` | One piece of shared work: who may see it, the person's limits, one budget, status, whose turn it is |
| `agentRequests` | One question, its state and holder. A changed question is a new **revision** of the same row |
| `agentConversationMessages` | What was said, in order, with what it rests on. A summary for people, never a prompt or a tool's data |
| `agentContinuations` | The way back: which run or chat waits for which answers, and whether the answer was taken up |
| `agentSubscriptions` | One agent waiting for one kind of change to one record or area |
| `agentConversationLinks` | The records it is about, for their own pages |
| `collaborationSettings` | The company's switches and budget. No row: off |

They follow the existing rules for branches (hidden from someone limited to some branches), export, erasure (`erase.ts`),
company deletion and age (400 days after they end, daily, in batches).

## States

| Request state | Whose turn | Next |
|---|---|---|
| `working` | the agent asked | answers, asks for a detail, or ends blocked |
| `needs_information` | the asker, then the person, once | the detail goes back on the same question |
| `awaiting_approval` | Approvals | goes on after that exact decision |
| `answered` | the asker | its continuation uses it once |
| `resolved` | nobody | kept, with its evidence |
| `blocked` `expired` | said in the chat, or one task for a person when no chat is waiting | a person can ask again: a new revision |
| `cancelled` `superseded` | nobody | nothing starts |

An answer is not an outcome. A shortage closes when the days fit (`intelligence/situations.ts`), a recovery when its case
closes, and a visit offered is not a visit accepted.

## The way back

`convex/agents/collab/deliver.ts`.

1. The question, its first message, the continuation and the receiver's run are written in **one transaction**. An answer
   that comes before the asker has stopped finds its continuation there.
2. When every required answer is in, or the time is up, the continuation is `ready` and one delivery is scheduled.
3. Delivery reads everything again: the chat, the person (still there, same access, same role), the objective's plan, the
   stops, the plan, the budget, and the schedule under the answer. An answer whose dates changed goes back to be checked
   (twice at most, then it is given with that said). If nobody waits any more, the answer is kept and nothing starts.
4. It starts **one** fresh run on the same chat or record. The run's dedup key is the continuation, its revision and the try, so
   a repeated schedule, two answers at once or the sweep find it already started. Answers are never dropped into another
   run that happens to be working: delivery waits until the chat is free.
5. The run's first step acknowledges the answer. Started but never acknowledged is tried again.
6. Every try is a fresh run, so it is told what was already carried out: before the wait, and in a try that failed. It does none
   of that again, and a hand-over closes on what all its tries did.

`sweep` runs every five minutes and repairs what a crash left between two steps. External messages are not made exactly-once
by any of this: they keep the outbox and its own keys.

Time: a question waits four hours unless the asker says otherwise, a person has at least two days, and paused time doesn't count.

## Evidence

`evidence.ts`. A model never decides what counts as checked.

| Kind | When |
|---|---|
| Checked record (`verified`) | the run's own log shows the record was read, or Selestial ran the check |
| Said by your team (`person`) | a person's own words, linked to their message |
| Reported (`reported`) | a customer, cleaner or applicant said so |
| Suggestion (`suggestion`) | the agent's own view, matched to nothing |

Figures that contradict the check the agent ran are refused, and it must correct them. An answer that rests on no record says so,
and the asker is told to leave the decision open. What an agent "did" is read from its run log.

## Limits

| Limit | Value | Where |
|---|---|---|
| Questions deep | 3 | `MAX_DEPTH`, the same as asking one way; the two together, never each |
| Typed handoffs deep | 2 | `intelligence/handoffs.ts`, unchanged |
| Times one question may come back for a detail | 3 | `MAX_ROUNDS` |
| Tries at one revision, deliveries of one answer | 3, 4 | then a person is told |
| Under one first question | 16 runs, 10 questions, $3.00 of model time (the Owner may lower it) | `ROOT_LIMITS`. Retries, follow-ups and one-way asks draw on the same budget |
| Watches a company keeps | 50, for 60 days at most | `MAX_SUBSCRIPTIONS` |

**What a question may do** (`guard.ts`, in the gate, after a borrowed tool is resolved):

- A question is **read only**. Allowed: look-ups, the reply, one clarification, asking a further view. Refused, whatever wraps it:
  every tool that writes, sends, schedules, remembers, notifies or proposes, whether or not it has a catalog action.
- Work to carry out goes under a handoff contract (`mode: "delegate"`): named actions, what counts as done, a deadline.
- **What the person said not to do** ("don't contact", "don't book") is a hard stop on the whole chat, so only a plain instruction sets it: the
  forbidden thing right after the "don't", with nothing that narrows it. "Don't forget to text Sam" and "don't call before 9" set none; the agent
  still reads them, and approvals still apply. Their own instruction lifts it, or a "yes, do it" to the agent's own question. It is read from
  their own words (`restrictions.ts`), never from a
  model's summary, and holds through every question, retry, follow-up and answer until they lift it in their own words.
- Everything else is as before and is checked again at each step: the person's role and areas, the plan, stops, the action's
  level, limits, consent, quiet hours, and Approvals. A question whose answer changes withdraws what was prepared on it.
- Another agent's words reach a model marked as data (`<said by="Dispatch">`), with any markup taken out.
- Asking an agent that asked for the same work is refused: it would go round in a circle.

## Shared context

`context.ts`, one reader for agents (`get_shared_context`) and people (Selestial AI's `read_shared_context`): "What has Care
already promised this customer?", "What changed since yesterday?". It reads the records, not transcripts, and puts promises
and limits first. Each line has its kind, its source and when it was true. Not in it, for anyone: access codes, applicants'
documents, pay, someone's private chat. What was left out is said.

Also `get_agent_activity`, `get_agent_status`, and `share_context` for a note that asks nobody for anything.

## Watching for a change

`subscriptions.ts`. Seven changes, each an event the product already records: `cleaner_ready`, `visit_crew_changed`,
`visit_moved`, `visit_done`, `visit_reviewed`, `case_moved`, `request_resolved`.

The change is read from the record: "ready" means the cleaner can be offered work now (active, requirements met, hours, an
area), not that they were hired. Changes within a minute are told together. An agent's own act never wakes it, and a run that a
watch started can't watch for good. Watches end with their question, their record, or the person's access.

## Following a workflow

`journeys.ts`. These follow records an existing workflow owns. They write what happened from the record, call no model, and send
nothing.

- **A staffing shortage** (Dispatch, Recruiter). The hours short by day, from the forecast. Recruiter reads `assess_staffing`: time ready
  cleaners still have, apart from people who might be ready later, and no number of hires, because hours per hire aren't
  recorded. When someone in a short area becomes ready it is counted again. It closes when the days fit, whoever filled them.
- **A service recovery** (Quality, Care, Retention, and Dispatch once a visit is booked). What the customer reported, what the
  checklist shows or can't show, what Care promised and by when. Three milestones, each from its own record: visit completed,
  evidence reviewed, customer confirmed. The customer keeps one thread; promotions stay held by the existing rule
  (`lib/messaging/policy.ts`). Past the promise, one task for the person responsible.

## One question, several agents

`team.ts`. Selestial AI's `ask_team` gives each agent its part, required or not. The answers are put together from the records,
with no model: what each said, who didn't answer, and where two give the same figure differently, never averaged. About an
objective, the questions go with the plan version in force, count against the objectives' daily limit, start none of its
steps, and go out again if the plan changes meanwhile. A target or an unsigned quote is never counted as revenue
(`lib/objectives`, unchanged).

## Screens

| Where | What |
|---|---|
| **Agents › Agent conversations** (`/app/agents/conversations`), from Home's Recent activity, an agent's Activity, the run log, a chat | The list, with Needs you, Waiting, Active, Resolved, filters and search. One open beside it, or in its place on a phone |
| An agent's chat | One card under the latest thing said about it, with the one question for you. The other agent's own words aren't posted beside it; those of a one-way ask are |
| Selestial AI's chat | The same card under the question to several agents, with the combined answer |
| A client, a cleaner's Activity, a visit's Activity and panel, an objective | The same conversations, when there are any |
| **Settings › Agents › Agents working together** | On or off, the budget, notices, and who can't answer now and why |

A person can answer the question shown (on that version only), add a note, ask the same agent further, pause, resume or cancel.
None of it approves anything: that stays in Approvals.

Who sees it (`who.ts`): work from someone's chat is theirs and the Owner's, as in the run log. Work no chat started is for the Owner,
and managers whose areas cover every agent in it. A record in it opens only for someone who may open that record; otherwise
its name isn't shown.

## Turning it on and off

| Switch | Who | Scope |
|---|---|---|
| `agentCollabWork.setAvailability` (staff console › the company › Agents working together) | a Selestial admin, with a reason | one company; Selestial's off switch. On for every company with no settings row, as Objectives are |
| Let agents ask each other (Settings › Agents) | the Owner | their company |
| `COLLABORATION_STOPPED=1` | the deployment | every company, at once |

**Off**, at the next step:

- Nothing new is asked, answered, resumed or passed on. A question's run stops; the question keeps its place.
- Open questions, answers and continuations are kept and say why nothing moves. Deadlines don't fire.
- Approvals already waiting are decided as before, and an approved step is carried out: they belong to Approvals.
- Watches note nothing. What happens meanwhile is **not** told later as if it were new.
- `ask_agent` works one way, as before. Nothing else about the agents changes.

**On again**: the sweep takes up what was kept, once. A question past its time ends as expired and its asker goes on without it. Nothing that
was already delivered is delivered again.

**Roll back**: switch the company off. No data has to be undone, and the tables can stay. To take the code out, switch every company off
first and let running work end (eight minutes at most), so no run is left as `waiting_reply`.

Rolling out needs nothing but the deploy: the tables are new and the added fields optional, so there is no backfill.

## How it is going

`agentCollabWork.staffStatus` (staff console): questions, open, unanswered, the usual time to an answer, how often a person was asked,
answers stuck, retries, rechecks, watches, and for an admin the model cost by agent. Log lines `collaboration.blocked`,
`.duplicate_delivery`, `.undeliverable` and `.sweep` carry ids and counts. Neither ever has what was asked or answered.

Charging is unchanged: a run that finishes its work is one charge; one that stops to wait releases its hold; a failed try is free.

## Try it on this computer

```bash
npm run sandbox:agents                 # http://127.0.0.1:4310, Sales and Dispatch
npm run sandbox:agents -- staffing     # or: recovery, objective
```

The product's screens over the product's own functions in convex-test. Synthetic companies in March 2027; the model, texting, email
and billing are stand-ins; no keys, no network, nothing deployed. The strip at the foot (not part of the product) changes the
journey, who is signed in, and what happens next. To get the acceptance scenario, open Chat, choose Sales, and send the
two messages under "What to try".

```bash
npx vitest run convex/agents/collaboration.test.ts convex/agents/collabSafety.test.ts \
  convex/agents/collabRecovery.test.ts convex/agents/collabJourneys.test.ts
PLAYWRIGHT_CHROMIUM=/opt/pw-browsers/chromium npm run test:agents:browser -- <screenshots>
```

## Checklist

Done, from commit `2ae636762506a133f911bd8ea7077c6b744087e0`:

- [x] A failing test for the missing way back, then the way back
- [x] Records, states, delivery, repair, budgets, charging
- [x] Tools: `ask_agent` extended, `reply_to_agent`, `request_clarification`, `share_context`, `get_shared_context`,
      `get_agent_activity`, `get_agent_status`, `subscribe_to_event` with list and cancel, `check_recurring_coverage`, `assess_staffing`
- [x] Selestial AI: `ask_team`, `read_team_answer`, `read_shared_context`
- [x] The three journeys and the shared objective
- [x] The page, cards, record sections, settings, staff rollout
- [x] Tests: flows, safety, recovery and charging, journeys, screens, a real browser on desktop and phone

- [x] A company's own workflow: the step "Ask an agent to work on it" can wait until the agent has finished (below)
- [x] One recovery case and one conversation when a customer writes before the visit is closed (`lib/retention/early.ts`)
- [x] A real Convex backend: the schema, every index and function deployed, the scheduled jobs running, many requests at once,
      the backend killed in the middle ("On a real backend", below). `convex/_generated/api.d.ts` lists this work's six files with
      functions beside what was there. Convex's own output lists every file, about 1,680, and TypeScript gives up on that many ("Excessive
      complexity comparing types", hidden because the file is generated; every call to `internal` then fails). Keep library files out of it
- [x] A real model in every seat (Claude Sonnet 5.5, December 29, 2026), on synthetic companies: see "What a real model does"

Still to verify, before a customer has it:

- [ ] After the last fix a real model showed the need for (an answer that comes while the agent is still talking), the same run with a real
      model again. The fix has a test that fails without it; the paid run stopped when the OpenRouter account's credit ran low
- [ ] The scheduled jobs and reading times on Convex's own hardware. The numbers below are from four shared processors
- [ ] The first week on for everyone: read the staff numbers above every day. The owner chose this over one internal company first

Not done, on purpose or not yet:

- A conversation started by an event has no chat to answer in, so its question goes to a person's task list and the page.
- Search covers what was asked, not the words of the answers.
- An early report that could be about two visits, or two early reports open at once, stay as they are for a person to sort out.

## A workflow that waits for an agent

The step "Ask an agent to work on it" has a setting, "Before the next step": wait until the agent has finished (what a new step
starts with), or go on straight away (what every step published before it does, and keeps doing). `lib/workflows/custom/agentStep.ts`.

- Finished means the whole piece of work: what the agent asks other agents, a person's answer and an approval included. The workflow
  run says which of these it is waiting for, and links to what the agents asked each other.
- The next agent the workflow asks is given what the earlier one found, as material to check and never as instructions.
- If the agent can't take the work, can't finish it, or hasn't after 3 days, the step has failed, and its own rule for that decides
  (ask a person, go on, or stop). "Try that step again" asks anew.
- When the record leaves the workflow meanwhile, the work the step started is stopped, with every question it had open. Work the step only
  joined belongs to someone else and goes on.
- The setting is the step's own, not part of the rollout switch: a step waits for its agent whether or not agents may ask each other.

## On a real backend

```bash
node tests/backend/collaboration.mjs                  # Docker; every phase, up to an hour
node tests/backend/collaboration.mjs calm steps       # only these
STRESS_DOLLARS=2 node tests/backend/collaboration.mjs live   # a real model through OpenRouter: costs money, stops at that
```

A throwaway Convex backend in a container, with this checkout deployed to it and nowhere else. The model and billing are stood in for under their
own names over HTTPS, so the product's own adapters, timeouts and retries run. Every request is checked against its own company's schedule.

The last runs, December 29, 2026, on four shared processors. Calm and steps are with that evening's `main` merged in; volume and chaos are from before it:

| Phase | What happens | Result |
|---|---|---|
| calm | 5 companies, 20 people ask Sales at once; some cancel, pause or click twice | 13 of 14. 20 of 20 right, each against its own company's schedule; half within 148 seconds. One delivery went over the second and was picked up again |
| steps | 30 clients enter a company's own workflow that asks Marketing, which asks Dispatch, and waits | 15 of 16. 30 of 30: each next step once, and never before its answer. One delivery went over the second and was picked up again |
| volume | 2,000 clients, 200 cleaners, 8,000 visits, 8,000 past conversations | 9 of 9. Pages read in 0.1 to 0.3 seconds; the same request still answered exactly |
| chaos | One model call in ten fails, the backend is killed twice, an Owner switches it off and on, the model is down for everyone | All 24 accounted for, twice: 21 to 23 right or cancelled as asked, the rest told plainly why not (Dispatch could not check during the outage; the Owner had it switched off when they asked). Every interrupted conversation went on by itself after the cleanup |
| calm again (January 2, 2027) | The same, after the launch review | 13 of 14, for the same reason. 20 of 20 right; half within 215 seconds, and within 200 on `main` just before |
| steps, volume and chaos again (January 2, 2027) | The same | 16 of 16, 9 of 9 and 13 of 13 |
| rush (January 2, 2027) | One company: eight people press the same thing at once (start the company, accept, move, bill, record a check, send, ask for a reply), then the backend is killed with eight replies being written | 14 of 14. One of each. Every lost reply ended when its credit went back, 16 answers and 16 charges. The first run found that the recovery sweep's 47 passes, all started in one moment, ran out of their second and looked for nothing: they now follow one another (`convex/stuckWork.ts`) |

In every phase: nothing sent, booked, quoted or approved; every credit held was charged once or released, on both sides; no shared work over its
budget; no company saw another's.

What it found, each fixed with a test: a run that ended because one write was turned away (`runtime/steady.ts`); an answer that waited five minutes
for the sweep (`collab/again.ts`); an empty model reply taken for a finished answer (`runtime/loop.ts` `settleTurn`); a person's answer lost with the run that
had it when the model went down (`collab/deliver.ts` `keepAnswer`); recurring coverage that
never answered for a company with ninety visits a day (`lib/dispatch/recurring.ts`); a page that loaded every agent to read a list.

What to know about a real backend:

- A worker killed in the middle is found after 15 minutes (`runtime/loop.ts` `sweep`, as before this work). One that stops because the database stays busy says so itself and is over in under a minute (`gone`). The shared work then goes on by itself; a
  chat whose first message was cut off says so, and is sent again by the person.
- A person's answer in the chat needs the model to pass it on. If the model is down at that moment the run goes on by itself in a minute, then after five
  and twenty; the question's own card takes an answer without a model at any time.
- Every function of this product takes 0.1 to 0.35 seconds of processor time to load before it does anything, here. Convex allows a query or a
  mutation one second. Twenty people asking in the same second is about what this machine carries.
- Forty in the same second (`STRESS_SIZE=2`) is more than it carries. After 15 minutes 26 were right and 12 were still going on. With the load gone
  and nobody pressing anything, the sweep closed what was cut off and the rest went on: after 27 minutes 31 were answered, each once and right for
  its company, 3 were cancelled as asked, and 5 had their question in front of the person. One was left with Sales saying it was checking with Dispatch
  when its request had never been written, the database being too busy. The tool told it so; the scripted model can't read that. How a real model takes it isn't tested.

## What a real model does

Claude Sonnet 5.5 in every seat, on the acceptance request, with synthetic companies.

Few runs, because each costs money: one as the Owner writes it, and more than ten told to ask Dispatch, of which three went all the way to an answer, each
right for the crew it was given. The rest were cut short by this work's own fixes and by the account's credit.

- Asked as the Owner writes it, Sales looked at the schedule itself with Dispatch's own check and answered for one cleaner and for two. That
  is the cheaper way to the same evidence ("Prefer deterministic lookups"), so it is left to do so. Told to ask Dispatch, it asked every time.
- It supposed a crew size nobody had given, and Fridays two cleaners can't cover came back as covered. `check_recurring_coverage` now wants to
  know where the size comes from, and won't answer another agent on a supposed one: the person is asked, once.
- It answered while the person was answering. Their words had joined the run that was still talking, and it was told they had not
  answered. They count now, whichever run they joined.
- It names figures in its own words. They are held to Selestial's own check all the same, and a wrong one is refused.
- It doesn't always repeat which client a question is about. The records the person attached are linked by Selestial.
- Each turn of Sales reads about 48,000 tokens, nearly all of it the agents' tools: 94 of every 100 are there with this feature off too. A whole
  exchange with a question to the person took about 18 turns and 620,000 tokens: about $1.30 through OpenRouter as it was, and about $0.80
  with its prompt cache, which this work switched on. The shared budget is $3.00.
