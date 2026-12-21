# Running work: publish, pause, resume and delete

How a published workflow is controlled once it runs. You can do this in the Workflows section of the agent's
Playbook, or through the agent: Company Chat or the chat of Dispatch, Sales or Recruiter. The owner decided
that **agents run the whole workflow builder for people**: they draft, test, publish, pause, resume and
delete. Each control that changes what runs takes effect only once a person approves its exact preview.
That preview is bound to the draft version or revision it acts on.

## What each control does

**Publish**
- **Effect:** the reviewed draft becomes the next revision, and new work follows it. Work already started keeps
  the revision it started under.
- **Who:** the Owner.
- **Needs:**
  - the draft version that was reviewed;
  - a passing Test run of exactly that version;
  - a draft that isn't stale;
  - Workflows switched on for the company.

**Pause**
- **Effect:** new work follows the agent's Playbook as if nothing were published. Work already started finishes on
  its revision. The rule stays stored.
- **Who:** a Manager or the Owner.
- **Needs:** the live revision the person saw.

**Resume**
- **Effect:** the revision that was already published applies to new work again. Nothing new is published.
- **Who:** the Owner.
- **Needs:** the live revision, and Workflows switched on.

**Delete**
- **Effect:**
  - the rule is removed, so new work follows the agent's Playbook;
  - the draft is discarded;
  - work already started finishes on its revision;
  - every revision stays in the history and can be restored as a draft, tested and published again. Revision
    numbers carry on.
- **Who:** the Owner.
- **Needs:** the live revision.

Before anyone pauses, deletes or publishes, the screen and the chat preview say how much work is under way on a
published revision. That work finishes on its revision whatever the control does:
- covers still open;
- quote reminders still waiting;
- invited applicants with pinned reminders.

Each workflow's `inFlight` in `WorkflowDef` reads these from the agent's own open records through an index,
counting at most 200 ("more than 200" past that).

A control named with a revision that is no longer live is refused. The refusal gives the current revision, so
the person looks again before acting. Every control is recorded in the company's history as
`workflow.published`, `workflow.paused`, `workflow.resumed` or `workflow.deleted`.

## Where it lives

- **Storage.** `companies.pausedWorkflows` holds which workflows are paused, at which revision, when and by whom.
  The published rule stays where it was: `coverRule`, `quoteRule` or `applicationReminderRule`.
- **Rule readers.** For new work, each agent's rule reader returns nothing while its workflow is paused, so the
  Playbook applies. The readers are `coverRuleOf`, `quoteRuleFor`, `reminderPinFor` and `workflowWording`.
  Work already started reads its pinned rule and is unchanged (`ruleForRequest`, `quoteRuleUsed` with a pin, and
  `remindersFor` for an invited applicant). See `convex/lib/workflows/pause.test.ts`.
- **Staff switch.** Selestial's switch, `workflows.enabled`, is still the emergency stop. Off, every behaviour a
  published workflow added stops at once, pinned work included.
- **Store.** The functions are `pauseWorkflow`, `resumeWorkflow` and `deleteWorkflow` in
  `convex/lib/workflows/store.ts`. Each workflow module exposes them as `pause`, `resume` and `remove`, beside
  its `publish`. Each module's publish is also a function (`publishCallout`, `publishQuoteFollowUp`,
  `publishApplicationReminders`), so the screen and an approved chat request use the same code.
- **Screens.** `RunningControls` in `src/components/app/workflows/parts.tsx` shows the state and the Pause,
  Resume and Delete buttons on all three Workflows sections. Delete asks once more and says the history is kept.
  The header badge reads "Paused · revision N".
- **Agents.** `convex/lib/actions/workflows.ts` has one tool per workflow and control:
  - `publish_<workflow>`, `pause_<workflow>`, `resume_<workflow>` and `delete_<workflow>`;
  - each is risk `live` with `exact_preview` approval, gated by the workflow's agent and its configure
    permission (`dispatch.configure`, `sales.configure`, `recruiter.prepare_setup`);
  - the preview lists exactly what changes, and the step runs only after the approval card is approved
    (`lib/chat/steps.ts` re-runs the preview and checks it is unchanged);
  - `read_workflow` reports whether a workflow is paused.
  - `stop_test_<workflow>` stops a running one-setting test the same way; starting and promoting a test have no
    chat tool ([15-one-setting-tests.md](15-one-setting-tests.md#from-chat)).

## Cutting over from the Playbook

Before a workflow is published, each agent works from its Playbook, as it always has. Publishing changes only
the work that starts afterwards:

| | Started before the first publish | Started after it |
| --- | --- | --- |
| Callout cover | The cover request has no pinned rule, so Dispatch's usual cover applies to the end | Pinned to the revision when the drop-out came in |
| Quote follow-up | A sequence that began on the Playbook's timing keeps it (its pin is "none") | The first reminder pins the revision for the kind of work |
| Application reminders | An invited applicant with no pinned rule keeps the Playbook's times | Pinned at the invitation |

Selestial staff turn Workflows on for each company and can turn them off again. Off, every agent goes back to
its Playbook at once, pinned work included. This is the rollback, and the tests rehearse it:
- `workflowsOakStreet.test.ts`: "goes back to how Dispatch always worked…";
- `workflowsQuoteFollowUp.test.ts`: "…when staff switch Workflows off, even mid-sequence";
- `workflowsApplicationReminders.test.ts`: "…even for applications already invited".

Revisions are never deleted. Any earlier revision can be restored as a draft, tested and published again, which
rolls the workflow back without losing history.

## Testing has no external effects

A Test run is a simulation on a virtual clock, over fictional people. `workflowsNoEffects.test.ts` checks this
for a company whose texting and email are ready and whose Workflows are switched on. That company saves and
tests a draft of every workflow, including AI-written wording. The test reads every table in the schema, and
the scheduler, before and after.

The only rows that appear are:
- the three drafts;
- their three Test runs;
- the company's own history note that each draft was saved.

Nothing else is written:
- no message, send intent or outbox row;
- no charge, metering row or AI execution;
- no action link;
- no scheduled function.

Links show as `[secure link]`, and no token appears in what is shown or stored.

## Tests

- **`convex/workflowsChat.test.ts`, "runs the builder for the owner".** This runs the whole lifecycle through
  chat:
  - publishing is refused before the rollout switch;
  - publish waits for approval, then applies;
  - a Manager pauses, and a stale revision is refused;
  - the Manager can't resume, and the Owner resumes;
  - delete keeps the history;
  - a restored revision publishes again as revision 2;
  - the history events are recorded.
- **`convex/lib/workflows/pause.test.ts`.** New work goes to the Playbook and pinned work keeps its revision, for
  all three workflows, and only the paused one is affected.
- **Interaction harness, "sales Workflows, running".** Pause sends one call naming the revision on screen. The
  paused state shows Resume. Delete asks first, and keeping it sends nothing.
- **`convex/lib/workflows/pause.test.ts`, "cutting over from the Playbook".** Work started before the first publish
  stays on the Playbook, and new work starts on the revision.
- **`convex/workflowsNoEffects.test.ts`.** Covers the zero-effects check above.
