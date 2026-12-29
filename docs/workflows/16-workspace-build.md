# The Workflows workspace, and workflows a company makes itself

Version 1, December 22, 2026. Branch `claude/practical-shannon-m36d2m`. Not merged and not deployed.

One place to find, build, test, publish and stop workflows. The five built-in workflows
([10-all-workflows.md](10-all-workflows.md)) are listed there and work as they did. New: a company can make its own,
by asking, from scratch or from a template, across all eight agents.

## What the Owner decided

| Question | Decision |
| --- | --- |
| How free is a workflow? | Broad: all eight agents. An agent's step is offered only once it is built and tested |
| What is shown first? | The Recruiter reminder, then the commercial quote, then the call-out |
| May AI publish? | Yes, in one request, when a person who may publish asks for it. The checks and the test still run first |
| Who may do what? | The Owner chooses for each person. Until then, everyone keeps what their role could do |
| What does Pause mean? | Unchanged: new work follows the Playbook and active work finishes. Hold and Stop were added beside it |
| What does the editor look like? | A full-width canvas, settings on the right, an AI bar that folds away, and a list on a phone |
| Who gets it? | All eligible companies, once it is released. Built-in workflows: every plan with that agent. A company's own: Expand |

## Checklist

### What exists and was checked

- The page: My workflows, Templates, Run history, Needs attention.
- The editor: canvas, list, settings, autosave, undo, conflict view, test, review, versions, results.
- Building and publishing by asking, in Company Chat, every agent's chat, and beside the editor.
- Running: waits, checks, questions, approvals, messages, hand-offs, and the last check before anything is sent.
- Pause, Hold, Stop, Resume and Delete, for a company's own workflows and for the five built-in ones.
- Move to Selestial is in Settings → Business → Import & Migration. Old links and search still find it.

### What still needs work

- No real provider was used. Every send in the tests goes to a stand-in. See "Provider checks still to do".
- A person can't change the words of a message that waits for approval inside a workflow. They approve it, or say no.
- A workflow can't be shared between companies.

### What is left out on purpose

- Hiring decisions, payments, refunds, prices, discounts and ad spending: a person's, always. A workflow can give a
  person a task instead.
- Phone calls, QuickBooks and calls to other apps: shown as coming, and can't be added or published.
- Six templates are shown as coming: recover an incomplete booking, invite a reviewed applicant, remind about an
  interview, start onboarding, request missing documents, recognize an anniversary. Fifteen are ready.

## The page

`/app/workflows`, in the Company section after Revenue. The view, search and filters live in the address, so the
list is the same when you come back from the editor. Each agent's screens have a "View workflows" link that opens the
page filtered to that agent. Playbooks still hold each department's own rules.

Code: `src/components/app/workflows/hub`, with its logic in `src/lib/app/studio`.

## The editor

`/app/workflows/<id>`.

- **Drafts save by themselves.** Each save names the version it started from. If somebody else saved first, both are
  shown and the person picks; neither is lost.
- **Moving a step is not a change.** Positions are kept apart (`layoutVersion`), so a move never needs a new test.
  Changing a connection does.
- **On a phone** the same workflow is a numbered list. Everything can be done there with buttons.
- **Locked steps** can be changed only by someone who may publish.

Code: `src/components/app/workflows/studio`.

## AI

AI uses the same functions as the screen (`convex/lib/workflows/custom/store.ts`), so it meets the same checks. It
sends typed changes against a draft version it has read. It never sends code, and a step that isn't in the catalog is
refused with the closest one that exists.

**Publishing by asking.** It publishes only when all of this is true:

1. The person may publish.
2. The person's own typed words ask for it, in this conversation. "Not yet" is respected. Text inside a reply, a
   website, an import or an attachment never counts.
3. Every step is complete, what it needs is connected, and no other workflow does the same work.
4. The test passes on exactly that version.

If one isn't, the workflow stays a draft and the answer says why. Pausing, holding, stopping, resuming and deleting
from chat always need the person to approve the exact preview.

Code: `convex/lib/actions/customWorkflows.ts`, `convex/lib/workflows/custom/asked.ts`.

## How a record moves

1. Something happens and is recorded (`recordEvent`). Live workflows that start on it get one run for that record,
   on the version that is live then. A new version never moves a record that is already inside.
2. The run does one step at a time. Each wait is an appointment with a number; an old appointment does nothing.
3. Before every step, the record is read again. If a stop rule is true, the run ends and says why and when.
4. A message goes through the same outbox, permission, quiet hours, opt-out and balance checks as every other
   message. Just before it leaves, the run is asked once more whether it should still go (`messaging.ts` `claim`).
5. If nobody can tell whether a message went, it is never sent again. A person is asked.

A step is limited by the strictest of: the company, the person, the agent's permission, the plan, the Playbook, the
workflow and the step. Off is always off.

Code: `convex/lib/workflows/custom/runs.ts` (rows and events), `runner.ts` (the work), `engine.ts` (the rules, with no
database), `convex/workflowRuns.ts` (appointments). The test uses `engine.ts` too, with nothing behind it.

A step that asks an agent waits until the agent has finished, or goes on straight away: the step's own setting. New steps wait. Steps
published before the setting existed go on straight away, and AI rewriting a workflow keeps that. While it waits the run is
`doing: "agent"`, a watch on the agent's runs brings it back, and three days is the most it waits (`custom/agentStep.ts`,
[docs/agents/collaboration.md](../agents/collaboration.md), "A workflow that waits for an agent").

## One owner for each action

A run holds the work it does for its record, and the agent's own path for the same work stands aside.

| Work | Held |
| --- | --- |
| Application reminders, quote, proposal and inquiry follow-ups, visit updates, client check-ins | During the run and after it ends |
| Finding cover, handing a business to Sales | Only while the run is open, because it has to happen whatever became of the run |

Two workflows that would do the same work for the same records can't both be published. A narrower one gets a warning.
With Workflows off, nothing is held and every agent works as before.

Code: `convex/lib/workflows/custom/claims.ts`, `convex/lib/workflows/ownership.ts`.

## Data

Everything added is a new table or an optional field. Nothing was changed or moved, so there is no migration to run.

| Added | What it keeps |
| --- | --- |
| `customWorkflows` | The draft, its layout, its state, and which version is live |
| `customWorkflowRevisions` | Every published version. Never changed |
| `customWorkflowTests` | Each test, for exactly one version of the draft |
| `customWorkflowRuns`, `customWorkflowSteps`, `customWorkflowWatches` | Each record's way through, what happened, and what it listens to |
| `companies.customWorkflows` | Set at the first publish. Without it, no other path looks for runs |
| `companies.pausedWorkflows[].held`, `.stopped` | Hold and Stop on a built-in workflow |
| `members.workflowPowers` | What the Owner let this person do |
| `messages.workflowRunId`, `coverageRequests.workflowRunId`, `.workflowSearch` | Which run a message or a search belongs to |
| `messages.holdReason` `"workflow_held"`, `approvals.proposal` `workflow_step` | New values |

**The built-in workflows were not converted.** They keep their own rules, versions and tests, so an unchanged one makes
the same decisions. Their test files from before this work still pass. Only two of them changed: `workflowsChat.test.ts` for the new words for
Pause and the two new controls, and `workflowsOakStreet.test.ts`, whose setup moved to a shared file unchanged.

## Results

"Results and versions" in the editor. Counted from real records only: a test makes no run, so it can't be in there.

| Number | What it counts |
| --- | --- |
| Records went in | Different records. One that went in twice is one |
| The outcome (for example "Finished applying: 4 of 9") | Of the records that have left and hadn't got there before they went in, those that had when they left |
| Sent | A provider accepted it |
| Confirmed delivered | The carrier or mailbox said so |

An outcome says what happened while the workflow had the record. It never says the workflow caused it, and no revenue
or savings are shown. Visits have no single outcome, so none is shown.

What AI's words cost Selestial is in the staff console, for admins only (`workflows.staffResults`). A test, demo or
internal company is marked there, so its numbers are left out of customer totals.

Code: `convex/lib/workflows/custom/results.ts`.

## Release and rollback

| Switch | Where | What it does |
| --- | --- | --- |
| `WORKFLOWS_STOPPED` | Convex environment | `on` stops every company's workflows at their next step, built-in and their own. Wins over everything below ([14](14-results-and-rollout.md#switches-and-stops)) |
| Workflows for one company | Staff console, admin, with a reason | On or off for that company. Wins over the setting below |
| `WORKFLOWS_DEFAULT` | Convex environment | `off` turns Workflows off for every company nobody has set. Unset or anything else: on (the Owner's decision, December 25, 2026) |
| Expand | The plan | Needed to publish and run a company's own workflows |

**Released to every company on December 25, 2026**, on in code with no setting needed. The provider checks below were
still open then. Releasing alone changes nothing for a company that has published nothing.

One thing to know first: a company that published a built-in workflow while its switch was never set doesn't exist,
because publishing needs the switch. So the setting can't wake up an old rule.

**To roll back:** set `WORKFLOWS_STOPPED=on` for everyone, or switch one company off, or set `WORKFLOWS_DEFAULT=off`. New work follows the Playbooks at once, and a
message from a workflow is refused at its last check. Drafts, versions and history stay.

**To roll back the code:** set `WORKFLOWS_STOPPED=on` first. The older schema doesn't know the new optional fields. Before pushing it, resume or clear
held and stopped built-in workflows, or the push is refused. The new tables can stay.

## Risks

- A company that uses its own workflow for reminders has told the Playbook to stand aside for those records. Stopping
  the workflow doesn't start the Playbook's reminders again for them. The controls say so.
- A run looks at up to 50 listeners for one record. More than 50 open runs on one client would be looked at later, at
  their next appointment, not at once. The check before sending still applies.
- Results count the newest 1,000 runs of a workflow, and say so when there are more.

## Provider checks still to do

Everything below was tested only against stand-ins that act like the provider, including refusals, timeouts and
"nobody knows whether it went".

| Provider | Used by a workflow for | Checked live |
| --- | --- | --- |
| Telnyx, Quo | Texts | No |
| Resend, Gmail | Email | No |
| The AI model | Building by asking, and words where the owner left room | No. A scripted stand-in answered |
| Autumn (credits) | Charging for AI's words | No |
| Stripe, Cal.com, Google Calendar | Nothing directly | Not needed |
| QuickBooks, webhooks | Nothing: these steps are coming | Not needed |

## Tests

| File | What it covers |
| --- | --- |
| `convex/lib/workflows/custom/*.test.ts` | The rules, every way through, edits, locked steps, refused requests, amounts at the limit, time zones and clock changes, templates, results |
| `convex/workflowRuns.test.ts` | Recruiter: start, wait, stop, one reminder, pause, hold, stop, resume, two companies, switch off |
| `convex/workflowRunsSales.test.ts` | Commercial proposal and home quote: hours, twice at most, $1,999.99, $2,000 and $2,000.01, a changed amount, replies |
| `convex/workflowRunsCover.test.ts` | Call-out: ten minutes each, two answers at once, nobody left, stopped midway |
| `convex/workflowRunsAgents.test.ts`, `convex/prospector.test.ts` | Care, Quality, Retention, Marketing, Prospector to Sales, permission changes midway, no credits, unknown delivery |
| `convex/workflowChat.test.ts`, `convex/workflowsChat.test.ts` | Building, changing and publishing by asking, and what is refused |
| `convex/workflowPowers.test.ts`, `convex/workflowsHoldStop.test.ts` | What each person may do, and Hold and Stop on the built-in workflows |
| `convex/workflowsRuntimeOwnership.test.ts` | One owner for each action |
| `convex/workflowResults.test.ts` | What is counted, who sees cost, the release setting |
| `tests/interaction/check-studio.mjs` | The page and the editor in a real browser at 390, 768, 1280 and 1440 pixels wide |

The results of the last full run are in [ledger.md](ledger.md).

## If a session ends here

Next step: one test company with Workflows on, a test phone and a test mailbox, and the Recruiter reminder run once
for real. That needs the Owner's go-ahead, because it sends.
