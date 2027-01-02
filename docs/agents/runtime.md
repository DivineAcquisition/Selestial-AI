# Agent runtime

The agent runtime (`convex/agents/`) lets each of Selestial's eight agents plan and carry out work: it reads records,
decides, acts, observes the result and continues, within the levels the Owner set for each action. No agent is held to
its own lane (see "No lanes" below).
It is off for every agent until the Owner turns it on in **Settings › Agents**. While it is off, the older
workflows handle everything as before.

## How a run works

1. **Start.** An event in the agent's lane (`convex/agents/triggers/events.ts`) or a daily sweep
   (`triggers/schedule.ts`) calls `enqueueAgentRun` (`runtime/runs.ts`). One event starts at most one run (its id is
   the dedup key). An event about a record an agent is already working on joins that run's inbox instead.
   What a customer or cleaner did starts its run right after it, in a step of its own (`STARTS_AFTER`,
   `triggers/after.ts`): a start writes the agent's usage for the day, one row all its starts and model calls share, so
   people acting at the same moment undid each other. Dispatch's and Recruiter's events start with the event, because
   the older checks in the same change stand aside only for a run that is already there (`runtime/unfinished.ts`).
2. **Loop.** `runtime/loop.ts` runs model turns in an action. Each tool call is its own mutation through the gate.
   A checkpoint before each turn checks: the kill switches, pause, plan, the step limit (12), the run's budget, the
   timeout (8 minutes) and the agent's daily budget.
3. **Gate.** `runtime/gate.ts` `runToolCall` checks these in order:
   - the tool is this agent's own, or another agent's it calls through `use_agent_tool` (then it runs as that
     agent's tool from here on);
   - no stop reason applies (global kill switch, company kill switch, paused agent, rollout flag), and for a borrowed
     tool, the lending agent is neither paused nor switched off by the Owner;
   - the input passes the tool's schema;
   - the call has not already run (idempotency key `run:callId`);
   - the action's level, from `lib/authority.ts`;
   - the tool's own review (consent, STOP, quiet hours, hard rules on wording, the company's pricing);
   - the daily send cap: the run's agent's and, for a borrowed tool, the lending agent's (each counts the send; the
     lending agent's row also counts it in `borrowedSends`, so unique sends are the sum of `sends` less `borrowedSends`);
   - the money limits, and whether the recipient is on the run's record.

   The result is one of: **refused**, **proposed** (an approval with the exact frozen input), **executed**, or
   **executed and reported**. Every step is logged in `agentRunSteps`, redacted.
4. **Approval.** A proposal waits in Approvals. Approving carries out exactly the frozen input once, with the gate's
   own policy read again at that moment (`runtime/approvals.ts`, shared helpers in `gate.ts`): the exact tool it was
   proposed with (the step's `toolAgent`, action and risk; an older step that can't be tied to its tool is refused with
   `TOOL_CHANGED`), the stop reasons for both agents, the person, the objective, the plan, the hand-off contract, the
   action's owner and level (an approval satisfies Ask me first once; it never overrides Off, a pause or an unavailable
   action), what the tool needs connected, both agents' send caps, the schema, and the review, bound to the preview
   (`bindsTo`), the recipient (`recipientKey`, a fingerprint, never the address) and the amount the person saw.
   Every tool that sends says what its words rest on: an offer its time and pay, an answer the conversation as it stood
   and the client's next visits, a quote its price. Once that changed, nothing goes and the run looks again.
   The run then resumes with the outcome.
   A decline with a note becomes a `rejection` memory.

## Permission levels

Levels come from the permission catalog (`lib/permissionCatalog.ts`): Off, Ask me first, Act and notify me, Act.
- Anything a customer, applicant or cleaner would see starts on Ask me first in a new company.
- The Owner can raise any action as far as Act, with three exceptions that stay Ask me first: sending a hiring
  offer, moving a candidate forward, and an out-of-band discount.
- Money actions also need the Owner's per-action and per-day limits before they run without review.
- Person-only decisions (`PERSON_ONLY`) are not actions, so no level opens them.

## On by default (Owner's decision, December 11, 2026)

Every agent works for the people who ask it without being switched on: agent chat, Selestial AI's hand-offs, and the
asks and follow-ups that come from them run with no `agentRuntimeSettings` row (`settings.ts` `runtimeEnabled` with
`forPerson`). Once the Owner switches an agent off (`setAgent` with `enabled: false` stores `switchedOff`), it does
not answer in its chat either, until switched on again; pausing the agent, both kill switches, the plan and the
daily limits stop it as before. Every member can chat with the agents they have access to, Office staff included; an
agent's own feed (what it did on its own) stays with managers and the Owner.

Work nobody asked for (events, schedules) is on by default as well (`AGENT_EVENTS_DEFAULT=off` on the deployment
returns to "only once switched on"; the test setup sets it). The daily sweeps reach every company in batches
(`triggers/schedule.ts` `sweepBatch`).

## The older workflows stand down, one action at a time (`runtime/takeover.ts`)

The runtime takes over only the catalog actions its own tools carry out (`RUNTIME_ACTIONS`, kept equal to the tools
by `agents/noLimits.test.ts`). For those, `authorityFor` reports the agent as **paused** to every mutation that is not
the runtime's own (`by: "run"`; an emergency stop says `by: "stop"`), so the older automatic paths take no action and
nothing is handled twice. `pausedWords` gives the reason to show: only an agent someone paused is called paused. Every other action (a
cleaner's visit reminder, an onboarding reminder, a feedback request, a detector) stays with its workflow.

And only while the runtime can work (`whoWorks`): the agent isn't switched off, `mayRun` passes (plan, billing,
credits) and today's spend is under the company's $20. Otherwise the workflow does the work as before, and no event
run is opened. The kill switches stop both. The runtime's calls carry their run on the context and are not affected;
queries are not affected either, so pages show levels as before.

### A visit booked far ahead

A plan or contract books weeks of visits at once. A visit booked further ahead than the company has Dispatch look
(`lookAheadDays`, 7 unless the Owner changes it) starts no run when it is booked. Dispatch's fifteen-minute check starts
its one run once the visit is within that many days, and only if it still needs a cleaner (`runForVisitInRange` in
`triggers/events.ts`). Nobody could be asked before then, and each finished run costs the company a credit.

### What the older checks finish (`runtime/unfinished.ts`)

A run looks at a record once. One that fails is tried again (`runtime/recover.ts`). When it ends without the work done (it
stopped at a limit, the cleaner it asked said no), no event wakes the agent for that record again. So two kinds of work go back to the older check once no run is
on the record, at the company's own level (`authorityFor(..., UNFINISHED)`):

- **A visit without a cleaner** (`lib/dispatch/workflow.ts` `coverJob`): as soon as Dispatch's run on it ends, and at every
  fifteen-minute check. Not while the run waits for an approval, or a problem Dispatch raised with the visit is open. A
  person's answer to the run's own suggestion counts as it does for the check's (`afterRunOffer`): a cleaner they turned
  down is not asked, and a visit they took over, or let lapse, is theirs until they hand it back.
- **A reminder to an applicant with an unfinished form** (`lib/recruiter/act.ts` `mayFinishReminder`): where the Owner
  switched reminders on, when it is due. One more than two days overdue stays prepared for a person, and the next counts
  from when the last really went.

Both keep to the agent's daily send cap and count toward it. The runtime's other actions are not picked up: Recruiter's
application links and replies, and the other agents' actions, end with the run.

## Tools per agent (`convex/agents/tools/`)

Tools reuse the executors each agent's approval queue already calls, so the gate is the one decision point.

| Agent | Can do | Cannot do |
|---|---|---|
| Recruiter | read applications, the inbox and interview times; score; screening question, invitation, reminder, interview scheduling; draft an offer; start onboarding | send an offer (a person approves every offer) |
| Sales | read and price an opportunity, list waiting ones, check availability; prepare and send a quote; message; follow up; request a booking | quote a price the company's pricing did not produce (held for the Owner) |
| Dispatch | inspect visits, rank eligible cleaners, read responses; offer (first, replacement, backup, after reassignment); open coverage; propose reassignment; escalate | break a hard rule (availability, skills, areas) |
| Care | read a request; answer, acknowledge, update; reschedule inside the notice; escalate a complaint; hand off | promise a remedy or refund |
| Retention | find quiet customers, read signals and cases; open a concern; check in on a case | move money (no money tool yet) |
| Quality | read visit evidence and pass rates; review a visit; suggest a finding; ask a cleaner for evidence; prepare a customer question for Retention | close a visit, approve pay, decide a finding |
| Marketing | read context; draft a post into the content queue | publish, launch or spend |
| Prospector (behind its flag) | list and read accounts; record research into the review list | any outreach |

Every agent also has `remember`, `recall` and `notify_owner`.

## Beyond the fixed workflow (`convex/agents/tools/workspace.ts`)

Owner's direction, December 10, 2026: agents take tasks no routine covers. Every agent also has these (none of
them sends a message or moves money):

| Tool | Risk | What it does |
|---|---|---|
| `look_up` | read | Runs any of Company Chat's read tools (schedule, customers, cleaners, jobs, invoices, pipeline, quality, services, hiring setup). In a run a person's agent chat started (directly, or through `ask_agent` and `follow_up_later` from it), the tool runs as that person would run it in Company Chat: their role and areas, so a manager's chat never reads what only the Owner may. A run nobody started in a chat (an event, a schedule) reads at the Owner's level. Arguments are a JSON object, checked against that tool's own input. |
| `prepare_draft` | internal write | Every Company Chat drafting tool, saved drafts and agreements included (recorded as the agent's, `lib/chat/origin.ts`), and Recruiter's role, application and message wording. A draft sends nothing. |
| `view_visit_photos` | read | Ten of a visit's photos at a time (after-photos first, `from` for the next ones) with its checklist, shown to the model. Off when the Owner switched photo review off. |
| `search_saved_drafts` | read | Words in the title or text of the acting person's saved drafts. Off when document search is off. |
| `ask_agent` | internal write | Starts a run of another agent, Prospector included, with a task (`trigger.name` `agent.ask`), for the same person. Work can be passed on at most 3 times (`MAX_ASK_DEPTH`). With `needAnswer`, while agents may work together, it waits for the answer and goes on in the same chat: see [collaboration.md](collaboration.md). |
| `reply_to_agent`, `request_clarification`, `share_context`, `get_shared_context`, `get_agent_activity`, `get_agent_status`, `subscribe_to_event`, `list_subscriptions`, `cancel_subscription` | read or internal write | Agents working together. Offered only while it is on for the company ([collaboration.md](collaboration.md)). |
| `follow_up_later` | internal write | Starts this agent again in 1 hour to 30 days with a note (`agent.follow_up`). |
| `repeat_work`, `stop_repeating` | internal write | Repeats work on a schedule a person asked for (daily to monthly, up to a year, at most 104 times; `agentRoutines`, `runtime/routines.ts`). Each time a run starts for the same person under every run check; if the agent can't start then, that time is skipped. Listed with a Stop button in Settings › Agents; 25 per company at most. |

Not offered (`NOT_FOR_AGENTS`): reading or handing work to agent chats (that is Selestial AI's), applicant briefs,
video review, Company Chat's photo review and document search (the agent looks and searches itself, above), and
the configuration plan.
The prompt treats the lane as a focus, not a script: plan the steps, use any tool that fits, and say what is left
when no tool covers it. A run a person asked for, and every run started from it, gets at least 60 steps
(`PERSON_STEPS`). An action may run ten minutes at most, so longer work is handed to a new one between turns (`loop.handOver`).

Recruiter builds a missing role and application (`recruiterSetup.ts`): `look_up recruiter_setup_state`, then
`prepare_draft save_role_draft / edit_application / save_message_wording`, asking the Owner for pay, engagement
and openings. `publish_application` (`recruiter.publish_application`, fixed at propose, Owner only) always waits for
the Owner's approval; publishing emails no one. Setup changes made this way are recorded with `via: "agent"`.
The drafting tools are the shared setup actions (`lib/actions/recruiterSetup.ts`) run from a background origin,
which allows drafts a Manager could make and nothing owner-only (live reminder wording and timing wait for a
person). `publish_application` shares its name with the shared publish action: a run a person asked for uses the
shared action (as that person, with the setup revision), any other run this Owner-approved proposal (`registry.ts`).

### Doing what the person asked in the app (`appActions.ts`, December 11, 2026)

Production showed agents answering "I can't" to plain requests: Sales asked twice to create a booking form, Recruiter
asked to match an application to a role and to clear out 189 pending applicants. Every agent now has
`use_app_action`, which runs any of Company Chat's write and draft actions (the same functions, input checks, role
rules, specialist and area limits), including messaging a client, refunds and credits, and sending an agreement for
signature (`lib/chat/actionTools.ts`), each after approval of its exact preview. Marketing and Prospector get the same
set. Only the applicant briefs and `hand_to_agent` are left out (`NOT_OFFERED`).

Agent chat takes up to 8 pictures or documents per message: PDFs go to the model as documents, Word and text files
as their text (`loop.ts` `readForModel`), up to 12 files per request. A run a person asked for has $2 of model spend
and 20 minutes (`PERSON_LIMITS`).

Who decides, under the catalog action `<agent>.app_action` (standard: act):

- In agent chat or Selestial AI, the action runs as the person who asked (`agentRuns.requestedBy`), with their
  current role, when Company Chat would run it for them without a confirmation. After an approval it runs as the
  person who approved it.
- Shared actions (`lib/actions`) keep their own rule for work the agent started on its own: it only reads and
  prepares drafts, and only the actions that name that agent. A person's request runs as their agent chat, and any
  agent may take any shared action for them (`authorize` in `lib/actions/contract.ts`), with their role and the
  action's own approval. Publishing a role or booking form goes through the lane tools below, which always wait for the Owner.
- An action Company Chat asks a person to confirm becomes an approval, using Chat's own preview as the summary, bound
  to that preview (`agentRunSteps.bindsTo`): on approval the preview is made again and, if what it would change
  differs, nothing is done (`STALE_APPROVAL`, `runtime/approvals.ts`).
- Work the agent started on its own (an event, a schedule, another agent), and any run carrying outside content,
  waits for a person.
- The Owner can set `<agent>.app_action` to "Ask me first" or off in Agent permissions.

There are three more lane tools:

| Tool | Action | What it does |
|---|---|---|
| Recruiter `assign_role` | none (internal write) | Matches an application to an open role and routes it, as the Applicants screen does. |
| Recruiter `close_applications` | `recruiter.close_applications` (fixed at propose, Owner only) | Closes applications by id or by stage and age, optionally erasing details. Contacts nobody. |
| Sales `publish_booking_form` | `sales.publish_booking_form` (fixed at propose, Owner only) | Publishes a booking form built with `create_booking_experience` and `edit_booking_experience`, with the builder's full publish check. |

The prompt tells every agent to check `use_app_action` and `look_up` before saying it can't do something.

Each lane's own setup is offered from its chat as well (`tools/configuration.ts`), as the person who asked and always
through approval of the exact preview, bound as above: Sales publishes services and approves service changes
(`sales.configure`); Dispatch saves its rules (`dispatch.configure`); Customer Care sets messaging rules, email names
and signature, and approves company knowledge (`care.configure`). The same shared actions reached through
`use_app_action` run as the person's agent chat (`lib/actions/chatAdapter.ts`), under the same rules.

### No lanes (the Owner's direction, December 11, 2026: "remove the static workflow restrictions on the agents")

An agent's lane is what it usually works on, not a limit:

- **Any agent's tools.** Every agent has `use_agent_tool`, which lists the other agents' own tools (`lentTools` in
  `runtime/registry.ts`). The gate unwraps the call and runs that tool exactly as its own agent would: its input
  check, its review, the catalog action it names and the Owner's level for it, that agent's pause and plan, the send
  cap, and the same approvals. An approved step is carried out by the same agent's tool of that name (the step's
  `toolAgent`), never a same-named tool a later deploy gives another agent. A borrowed send is held to both agents'
  daily send caps, and a lending agent paused or switched off lends nothing. Each agent's
  `prepare_configuration_plan` is not lent, because a plan is made from one agent's own setup actions.
- **Selestial's actions for everyone:** `use_app_action` for all eight agents, Marketing and Prospector included.
- **The prompt** describes each lane as "usually" and drops the rule "act only with your own tools". Agent chat and
  Selestial AI hand-offs no longer tell the agent to send anything outside its lane elsewhere.
- **What stays fixed** is enforced in code, not by lane: the Owner's level for each action, approvals and their
  previews, consent and STOP, money and price decisions to the Owner, the person's role and area, the plan, pauses and
  kill switches, and the narrower scope of a hand-off contract (`allowedActions`). Marketing publishes and runs
  campaigns only through `convex/marketingExecution.ts`, under Agent Controls and, for spending, the Owner's ad-spend
  authorization (`marketingBoundaries.test.ts`, docs/marketing/02-execution.md).

## Safety

- **Hard rules** (`runtime/safety.ts`, checked in every send's review): no guarantees, no invented statistics, and
  no claiming to be a person.
- **STOP and consent** go through `lib/messaging/policy.ts`, before any approval is made and again on approval.
- **Prompt injection:** anything a customer, applicant, cleaner or prospect wrote reaches the model only inside an
  `<untrusted>` wrapper, and a send to a recipient who is not on the run's record is held for approval.
- **Owner-only decisions:** anything that moves money, and a message naming a price the company's rules did not
  produce, waits for the Owner, not any manager (the approval's `ownerOnly`, checked in `approvals.ts` `ownerDecides`).
- **Holds the older routing layers keep:** Sales holds every message for the Owner until they have approved one
  (the first review batch); Recruiter sends an application link on its own only with automatic invitations on and
  when nothing about the application needs a look (`lib/recruiter/invitations.ts` `autoEligible`).
- **Act and notify me** sends the Owner the same "agent acted" notice as the older workflows (`lib/notify/fromEvents.ts`).
- **The run log** (`agentRuntime.runs`, `run`) shows a manager only the agents their areas include, and a run started
  from someone's own chat shows its words only to that person and the Owner.
- **PII:** logs store redacted input and output (`runtime/redact.ts`).
- **Kill switches:**
  - global: the `AGENT_RUNTIME_PAUSED` environment variable;
  - company: Settings › Agents › Stop all agents;
  - per agent: pause (as before), or turn the runtime off.

  The global and company stops (`agentsStopped` in `runtime/settings.ts`) stop all agent work, not only the runtime:
  `takeover.ts` reads them before the runtime switch, so turning the runtime off never hands work back to the older
  workflows during a stop; `lib/authority.ts` reads every agent as paused to an automatic path; and the sending policy
  (`lib/messaging/policy.ts`) refuses any agent's message at the moment it would go, queued and retried ones included.
  Refused, not held, so resuming sends no backlog. A person's own sends, answers to STOP/HELP/START, inbound records,
  suppressions and texts that only follow someone else's action (origin `dispatch` naming no agent) are not stopped.
  A message already handed to a provider before the stop is recorded as sent; it is not recalled.

  | Runtime | Stop | Who does automatic work |
  |---|---|---|
  | on (default or switched on) | none | runtime, or the workflow when the runtime can't work (credits, plan, daily cap) |
  | switched off | none | workflow |
  | any | company or global | nobody (`stopped`); workflows read the agent as paused; agent messages refused at send |
  | any | agent paused | nobody for that agent; the policy refuses its messages (`agent_paused`) |

## Learning from decisions

Before a run starts, the agent reads how people decided its own recent proposals (`decisionLessons`,
`convex/lib/controls/trust.ts`): for each action, how many were approved as proposed, and the last 8 reasons people gave
for a no or a change. This holds for every agent on the runtime. It is read from the approvals of the last 60 days each
time, so nothing is stored and nothing goes stale.

- Reasons are redacted (phone numbers, email addresses) and marked as being about one piece of work. The proposal's own
  words, which can carry a customer's details, are not included.
- It changes how the agent writes and what it proposes. It never changes what the agent may do: see "Earned trust" in
  `docs/foundation/07-agent-controls.md`.

## Memory

`agentMemories` holds company memory (rules, pricing notes, tone, service area) and memory about one record. Every
run reads the 25 most recent of each. When Staff's embedding model is on, each entry is embedded, and a run also gets
the entries most like its goal (vector search). The Owner can add, edit and delete company memory in Settings › Agents.
An agent may save memory about the record it works on. Company-wide memory and rules are read by every later run of
every agent, so an agent saves one only when the Owner tells it in their own chat (a run with no outside text); a
customer's or applicant's message can never plant one.

## Configuration

- **Daily ceiling:** every company's agents together stop for the day at $20 of model use (`COMPANY_DAILY_CAP_MICROS` in `runtime/settings.ts`, the owner's decision of December 10, 2026). The Owner's per-agent daily budgets apply under it.

| Variable | Meaning |
|---|---|
| `AGENT_LLM_PROVIDER` | `anthropic`, `openrouter`, `mock` (tests), or `off`. Unset: `anthropic` when its key is set, else `openrouter`. On Anthropic, OpenRouter answers a step Anthropic can't (rate limited, down) when `OPENROUTER_API_KEY` is set |
| `AGENT_LLM_API_KEY` | API key; falls back to `ANTHROPIC_API_KEY` (or `OPENROUTER_API_KEY` on OpenRouter) |
| `AGENT_LLM_MODEL` | model id; falls back to the platform's chat model. On OpenRouter a registry id (`claude-sonnet-5-5`) is sent as OpenRouter's (`anthropic/claude-sonnet-5.5`) |
| `OPENROUTER_AGENT_MODEL` | on OpenRouter only: pins one model (any OpenRouter id) for every run |
| `AGENT_RUNTIME_PAUSED` | `on` stops every runtime action everywhere |
| `AGENT_RUNTIME_PROSPECTOR` | `on` offers Prospector's runtime before Prospector is released |

## Owner functions (`convex/agentRuntime.ts`)

- `overview` and `setAgent`: on/off, daily budget, send cap and tone, per agent.
- `setKillSwitch`.
- `runs` and `run`: the run log, every step.
- `proposal` and `editProposal`: Edit and approve, for a proposal's words only. Recipients, ids and amounts can't be
  edited.
- `memories`, `addMemory`, `editMemory` and `deleteMemory`.
- `metrics`: 30 days per agent of runs, actions done alone, proposals, approval rate, refusals and cost.

## Pictures, cards and contracts

- `read_visit_evidence` shows Quality up to six of the visit's photos, after-photos first. The stored conversation
  names files by id only. The loop reads them into bytes before each request, at most eight per request
  (`loop.ts withImages`).
- A tool may return `display` (record cards, a few numbers, a small chart, pictures) for agent chat. It is stored
  redacted on the step and never sent to the model.
- `enqueueAgentRun({ allowedActions })` limits a run to the listed catalog actions, for example a handoff's
  contract. Reads and action-less internal writes such as memory stay allowed.

Talking to an agent directly is described in [chat.md](chat.md).

## Known gaps

- Model cost is tracked per run and per day against the runtime's own budget. It is not yet charged as plan credits
  through a rate card.
- Retention has no money tool. Remedies, refunds and payment recovery stay with the existing approval flows.


## Intelligence hooks

The runtime uses the intelligence layer's three hooks:

- **Routing** (`convex/intelligence/router.ts`): `enqueueAgentRun` asks `routeRun` for the run's reasoning level from what started it, and records it on the run as `route` (level, tier, the model chosen, why, router version). A run whose caller set no limits takes the level's limits, which are never above the runtime defaults; chat and handoff runs keep their own. When the run starts, the routed model replaces the deployment's default, unless `AGENT_LLM_MODEL` pins one or another provider is set. Rates come from the registry's entry for that model, so cost and budgets stay exact.
- **Pre-run check** (`mayRun`): the checkpoint before every turn stops the run when the company is closed, its plan no longer covers the agent, or its known credit balance is empty. Nothing is charged here. Prospector keeps its own entitlement path.
- **Business context** (`convex/intelligence/context.ts` `agentContext`): the agent's own sections of what the business knows now, with sources, go into the system prompt as data.
- **Credits** (`convex/intelligence/charging.ts`): the first time a run starts, `begin` opens its charge (`agent-run:<runId>`, attributed to the person for agent chat) and stores `executionId`. The run action holds the credit before the first model call, and `finish` settles it: only a run that ends `done` is charged (1 credit on rate card 2026-12r); a stopped or failed run releases the hold. A refusal (out of credits, a budget, the plan) stops the run before any model call, with the reason shown. When billing isn't connected, or the card in force has no `agent_run` price (2026-12b and 2026-12k), the run goes ahead uncharged, as before. A resumed run keeps its charge, unless the hold lapsed while it waited on an approval (`chargeLapsed`). Then it settles the lapsed one, which charged nothing, opens the next attempt (`agent-run:<runId>:<n>`, stored as `chargeAttempt`) and holds it before the next model call. A finished run is always charged exactly once.
