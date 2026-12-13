# Workflows from chat

How a person reads, explains, drafts and tests a workflow from Company Chat or from the chats of Dispatch,
Sales and Recruiter. Chat prepares a draft. Nothing anyone receives changes until the Owner reviews it
and publishes it in the workflow's own Workflows section. Publishing needs a passing Test run of exactly
that draft, and Selestial staff must have switched Workflows on for the company.

The code is in `convex/lib/actions/workflows.ts`. It uses the shared action contract
([../chat/configuration-actions.md](../chat/configuration-actions.md)), so Company Chat, each agent's chat
and configuration plans reach the same functions through their usual adapters. Each workflow joins with
one `WorkflowAuthoring` entry (`convex/lib/workflows/authoring.ts`), placed next to its screen functions:

- `CALLOUT_AUTHORING` in `convex/workflows.ts`
- `QUOTE_AUTHORING` in `convex/workflowsSales.ts`
- `APPLICATION_AUTHORING` in `convex/workflowsRecruiter.ts`

## The tools

| Tool | What it does | Who | Where |
| --- | --- | --- | --- |
| `read_workflow` | With no workflow, an overview. For each workflow it gives who it can message, what is live, the draft and what the draft changes, and what always stops it. It also says which agents aren't Workflows yet, and how Retention's win-back waits on an open complaint. With a workflow, it gives the live settings and the draft setting by setting, what the draft changes, whether the draft is stale, where it was prepared, the last Test run, what to know before publishing, readiness, and the `draftVersion` to edit on. | Office and up | Company Chat; Dispatch, Sales and Recruiter chats |
| `draft_callout_cover` | A scoped edit of Dispatch's “Cover a cleaner callout” draft. Fields: `withinHours` (0 means every drop-out), `offerMinutes`, `maxAttempts` (0 means everyone eligible) and `careUpdate`. | Manager and up, with Dispatch, gated by `dispatch.configure` | Company Chat; Dispatch's chat |
| `draft_quote_follow_up` | A scoped edit of Sales' “Follow up a sent quote” draft. Fields: `kinds` (homes, offices, rentals), `steps` (the whole reminder list) and `message` (the wording, as in the designer). | Manager and up, with Sales, gated by `sales.configure` | Company Chat; Sales' chat |
| `draft_application_reminders` | A scoped edit of Recruiter's “Remind applicants to finish” draft. Fields: `hours` (the reminders, in hours after the link) and `message`. | Manager and up with Recruiting access, with Recruiter, gated by `recruiter.prepare_setup` | Company Chat; Recruiter's chat |
| `explain_sales_follow_up` | Why Sales did or didn't follow up with a customer, from Sales' records. For each follow-up it gives the decision, its time, the reason kept, the rule it ran under (a published revision or the Playbook's timing), what Sales' run recorded, and a link to the record. When nothing is recorded, it says there is no evidence. | Office and up, with Sales | Company Chat; Sales' chat |

There is no publish tool. The model never publishes, whatever anyone types. A sentence in chat is not an
approval, whether the model wrote it or a person did.

## A scoped edit

1. The model reads the workflow first and passes its `draftVersion` as `revision`. With no `revision`,
   the edit is refused. The plan executor checks the version itself (`lib/plans/engine.ts`), so plans
   don't pass one.
2. If someone saved the draft since it was read, from the screen or from another chat, the edit is
   refused and names who saved it: "*manager-a saved this draft since it was read (it is now version 3).
   Read it again with read_workflow, show the person what changed, and make the change on top of it.*"
   A newer draft is never overwritten.
3. The edit names only the settings the person asked to change (`entry.apply`). Every other setting stays
   as it is, and so does every earlier edit. The workflow's own `checked` rules run, as they do on save,
   and their words come back as the refusal: "*Reminder 1: wait a whole number of business days from 1
   to 10.*"
4. An edit that changes nothing saves nothing ("*That is how the draft already reads*").
5. Otherwise the draft is saved through the same `writeDraft` the screen uses, with `origin: "chat"`.
   The free Test run then runs on the saved version. It sends, schedules and charges nothing.
6. The answer carries:
   - `thisEdit`: before and after for this edit only;
   - `changesFromLive`: the whole draft against what is live;
   - `review`, built from the workflow's contract:
     - the changed steps (the ones the map marks *Changed*), each with its owner and the permission it runs under;
     - who the workflow can message;
     - hand-offs to other agents;
     - which changed steps can cost a message;
     - who approves;
   - the settings in words;
   - the Test run's cases;
   - what to know before publishing;
   - a link to *Review and publish* in that agent's Workflows.

The Workflows screen says "Draft saved by … from chat" on a draft prepared in chat.

## Who may do what

The same rules apply as on each screen, checked on the server for the signed-in member and company:

- Reading needs Office.
- Drafting needs Manager, the agent on the plan, and the agent's configuration permission.
  - When that permission is off, the agent's chat can't draft. Company Chat still can, for the person themselves.
  - A Manager without Recruiting access can neither read nor draft Recruiter's workflow.
- On the Recruiter-only plan, only Recruiter's workflow is offered. The other two read as unavailable, with
  the plan's words.
- Publishing stays the Owner's control in the Workflows section. It is bound to the reviewed draft
  version and its passing Test run.

The labels of `dispatch.configure`, `sales.configure` and `recruiter.prepare_setup` now say they cover workflow drafts.

## In a configuration plan

`prepare_configuration_plan` can include a `draft_*` step. The plan's preview shows what the step
changes and who it can message. After the Owner approves the plan, the step saves only the draft. The
live revision is unchanged, and publishing is still a separate decision in the Workflows section
(`workflowsChat.test.ts`).

## The four requests in the brief

All four run through Company Chat with the mock model in `convex/workflowsChat.test.ts`.

1. *"For residential quotes, follow up the next business day, then once more after three days. Stop when
   they reply or book."*
   - The edit is `kinds: ["residential"]` with `steps: [1 business day, 3 days]` on revision 0. It saves
     draft version 1 and its Test run passes.
   - The stops are always on (`alwaysStops`: a reply, acceptance, booking or decline).
   - A second edit, *five days instead of three*, changes only the reminders and keeps *Homes*. This is
     the second edit that preserves the first.
   - After that, these are each refused, and nothing is saved:
     - a stale `revision`;
     - an edit with no `revision`;
     - an edit after the manager saved the draft on the screen;
     - a bad step;
     - an edit that changes nothing.
   - Office members can't draft.
2. *"Email the application link right away. Remind applicants once after 24 hours only if they haven't
   finished. Let me decide who advances."*
   - `hours: [24]` saves *Reminders: 1 day after the link*.
   - *Right away* is a permission, not a workflow setting. The answer says where the Owner sets it:
     "*Application links are prepared for you to send: automatic links are off (What Recruiter sends ›
     Send application links).*"
   - *Only if they haven't finished* and *a person decides who advances* are among the workflow's stops.
3. *"Show me which workflows can contact a customer after a complaint. Hold win-back messages while a
   complaint is open."*
   - The overview lists who each workflow messages: cleaners for Dispatch's, customers for Sales', and
     applicants for Recruiter's.
   - Sales' quote reminder stops on any reply, a complaint included. Dispatch's never messages the
     customer itself.
   - The win-back is Retention's return offer, and Retention isn't a Workflow yet. The offer already
     waited on an open concern when it was prepared (`lib/retention/relationships.ts`).
   - This phase closes a gap found while testing that request. An offer could wait for approval, the
     customer could then report a problem, and approving the offer still sent it.
     - `carryOut` in `lib/retention/actions.ts` now checks again at the last moment before sending. The
       offer is held (`blocked`) with "*No offer goes out over an unresolved concern*".
     - Without the check, the new test in `retentionAgent.test.ts` fails because the email is sent.
   - The overview says this hold is built in and that there is nothing to set.
4. *"Why did Sales skip Dana's follow-up?"*
   - With a published rule, a quote and a reply before the reminder was due, the answer gives the
     reminder as *Stopped*, the time it was decided, the reason Sales kept, and the rule ("*“Follow up a
     sent quote”, published revision 1*"). It also links to `/app/agents/sales/pipeline?open=…`.
   - For a name with no follow-ups recorded, the answer says there is no evidence rather than guessing.
   - Two matching customers get a question back.

## Not built here

- **Pausing, resuming or deleting a workflow.** By the owner's decision, agents will be able to do these, from
  their chats and from the Playbook's Workflows section. They are built in Phase 4. Pausing falls back to the
  agent's Playbook. Resuming brings back only an already-published revision. Deleting keeps the revision history
  (see the ledger).
- **Comparing two published revisions in chat.** Chat compares the draft with what is live. The revision
  history stays on the screen.
- **Retention, Care, Quality, Marketing and Prospector as Workflows.** These are Phase 5.
