# All workflows: one place to find each workflow and the work running under it

Phase 5's discovery and per-record intervention. The page is `/app/agents/workflows`. It is reached from
the work-under-way line in every Workflows section ("See each one in All workflows"). Like Agent runs and Agent chat,
it has no navigation entry of its own (`AGENT_RUN_PAGES`).

The Playbook stays the place where a workflow is built. This page finds every workflow, says where each stands and
links to its Playbook.

## What it shows

`workflowsActivity.overview` (a `managerQuery`) returns:

- **The switch.** Whether Workflows are switched on for the company. When they're off, the page says that drafts
  and Test runs work and publishing waits for the rollout.
- **Each workflow.** It shows:
  - the agent and who the workflow reaches;
  - its state (*Draft*, *Revision N running*, *Paused · revision N*, or *Follows the Playbook*);
  - the work under way, in the same words the pause and delete previews use (`inFlight.words`);
  - a link to its agent's Playbook.
- **Running now.** The records running under a published revision, at most 50 per workflow:

  | Workflow | Record | Its own control on this page |
  | --- | --- | --- |
  | Callout cover | the visit being covered (open `coverageRequests` with a `rule`) | Take over / Hand back to Dispatch (`dispatch.takeOver`, `dispatch.handBack`) |
  | Quote follow-up | the waiting quote reminder (`salesFollowUps` scheduled, purpose `quote`, with a `rule`) | Cancel this reminder (`salesFollowUps.cancel`) |
  | Application reminders | the invited applicant (`applications` at `invited` with a `reminderRule`) | Take over / Hand back to Recruiter (`applications.takeOver`, `applications.handBack`) |

  Each row shows:
  - when (in the company's time zone);
  - the revision it is pinned to;
  - what happens next;
  - *With you* when a person has it;
  - a link to the record.
- **The agents that follow their Playbook.** Care, Retention, Quality and Marketing have no workflows yet. Each is
  listed with a line on what its Playbook governs and a link to it. The Retention line includes the cross-agent rule
  from [09](09-cross-agent.md).

## Who sees what

- Only Owners and Managers can open the page. Office is told who can, and the page asks the server nothing.
- A workflow is listed when the company's plan includes its agent, and the person's areas reach its area.
- The Playbook-only agents are listed by plan.

## Interventions are the agents' own controls

The page adds no new way to act on a record. Each button calls the mutation the record's own screen uses. That
mutation checks its own permission and the record's current state again when it is used ("Revalidate every
intervention").

- **Take over a visit.** Dispatch asks nobody until the visit is handed back.
- **Take over an application.** Recruiter sends nothing until it is handed back.
- **Cancel a quote reminder.** That reminder is never sent. The workflow's other records are untouched.

## Not here yet

- Editing an unsent message in place.
- Skipping one optional step.
- Retrying a failed step from this page.

Each needs a per-record control in the agent's own domain first. Workflow-wide pause, resume and delete stay in the
Playbook's Workflows section ([08](08-running-work.md)), where their previews are shown.

## Checks

- `workflowsQuoteFollowUp.test.ts`: "lists the waiting reminder on All workflows, where a person cancels it, and
  Sales sends nothing".
- `workflowsApplicationReminders.test.ts`: "lists an invited applicant on All workflows, where a person takes it
  over and hands it back".
- `workflowsChat.test.ts`: "shows All workflows to Owners and Managers, only for the agents the plan includes".
- Harness (`tests/interaction/run.mjs`, three "all workflows" checks):
  - Take over sends exactly one `dispatch.takeOver`, and the row then offers Hand back.
  - A failed cancel shows its error on its own row.
  - A 375-pixel phone has no sideways scroll.
  - Office asks the server nothing.
