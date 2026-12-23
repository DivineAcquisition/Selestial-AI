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
  | Quote follow-up | the waiting quote reminder (`salesFollowUps` scheduled, purpose `quote`, with a `rule`) | Edit the message (`salesFollowUps.editWording`), Skip this reminder (`salesFollowUps.skip`), Cancel this reminder (`salesFollowUps.cancel`) |
  | Application reminders | the invited applicant (`applications` at `invited` with a `reminderRule`) | Edit reminder N (`recruiterFindings.saveDraft`), Skip reminder N (`applications.skipReminder`), Take over / Hand back to Recruiter (`applications.takeOver`, `applications.handBack`) |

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

## Editing one waiting reminder

A person changes the words of one reminder before it goes. Only that reminder changes: the published revision, the
record's pin and every other record are untouched. Saving sends nothing.

- **Quote reminder.** `salesFollowUps.editWording` (Manager or Owner, full plan).
  - The words are checked like a published "exact" design (`designProblem` with `QUOTE_REMINDER_SPEC`): `{link}` once,
    `{price}` instead of a typed price, no typed links, only fields Sales can fill in.
  - They are kept on the reminder as `personWording`. When it is due, Sales fills them in from the quote and they go
    instead of the workflow's wording. No AI writes any of it, and no AI writing credit is spent
    (`workflowWriting.salesInput` returns nothing).
  - Sending still follows the Owner's follow-up permission, and the reminder's own due-time checks still run.
  - `body: null` goes back to the workflow's words ("Use the workflow's words").
  - The next reminder in the sequence uses the workflow's words again.
- **Applicant reminder.** Recruiter's own control on the prepared reminder, `recruiterFindings.saveDraft`. A person's
  words are kept while the facts stay the same, and the link still goes where `{link}` is.
  - **Fixed along the way:** a reminder a person had edited this way was sent in Recruiter's standard words unless they
    edited it again at send time. `lib/recruiter/act.ts` now sends any words not written by the template.

## Skipping one reminder

Skipping is for a reminder that has another after it. The last reminder can't be skipped, so a person cancels it or
takes the record over instead.

- **Quote reminder.** `salesFollowUps.skip`. The reminder is marked `skipped` ("Skipped by a person."), and the next
  one in the sequence is planned under the same pinned revision, its wait counted from now. A revision published since
  doesn't change it.
- **Applicant reminder.** `applications.skipReminder` with the reminder's number, so a reminder that went or was
  skipped meanwhile is refused.
  - It counts on the application as `remindersSkipped`; it never counts as sent.
  - The next reminder keeps its own time from the invitation. `nextReminderAttempt` (`lib/recruiter/reminderRule.ts`)
    numbers reminders as sent + skipped + 1 wherever Recruiter numbers them.
  - Sending a new link resets the count.

Each emits an event: `follow_up.wording_edited`, `follow_up.wording_reset`, `follow_up.skipped` and
`application.reminder_skipped`.

## Not here yet

- Editing or skipping a step of Dispatch's cover, Care's complaint updates or Retention's return offers from this page.
  A return offer is already edited in Approvals, where each one waits for a person.
- Retrying a failed step from this page.

Each needs a per-record control in the agent's own domain first. Workflow-wide pause, resume and delete stay in the
Playbook's Workflows section ([08](08-running-work.md)), where their previews are shown.

## Checks

- `workflowsQuoteFollowUp.test.ts`: "lists the waiting reminder on All workflows, where a person cancels it, and
  Sales sends nothing".
- `workflowsApplicationReminders.test.ts`: "lists an invited applicant on All workflows, where a person takes it
  over and hands it back".
- `workflowsChat.test.ts`: "shows All workflows to Owners and Managers, only for the agents the plan includes".
- `workflowsQuoteFollowUp.test.ts`: "sends a person's own words for one waiting reminder, checked first, with no AI, …"
  and "skips one waiting reminder: the next one is planned under the same revision, …".
- `workflowsApplicationReminders.test.ts`: "sends a person's edit of one applicant's waiting reminder by itself, …" and
  "skips one applicant's reminder: it never goes, the next keeps its own time, …".
- Harness (`tests/interaction/run.mjs`, three "all workflows" checks):
  - Take over sends exactly one `dispatch.takeOver`, and the row then offers Hand back.
  - A failed cancel shows its error on its own row.
  - A 375-pixel phone has no sideways scroll.
  - Office asks the server nothing.
  - A quote reminder's words start from the workflow's, are saved with one `salesFollowUps.editWording`, and a refused
    edit keeps the editor open with the reason; Skip sends one `salesFollowUps.skip`.
  - An applicant's reminder is saved with `recruiterFindings.saveDraft` and skipped by its number.
