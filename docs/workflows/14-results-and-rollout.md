# Results, staged enablement and rollback

Phase 6: what each published revision achieved, how Selestial switches Workflows on for a company, and how to stop
or roll back. Nothing here sends a message or changes a company's settings by itself.

## Results by revision

Each workflow screen has a **Results** panel, below the running controls, for people who may see workflows. It reads
`api.workflowsResults.results({ companyId, workflow })`. The query is read-only and returns null when the person's
plan or role doesn't reach the workflow. It counts the agent's own records, one row per start, each pinned to the
revision it started under (`lib/workflows/measure.ts`).

| Term | Meaning |
| --- | --- |
| Window | Starts in the last 90 days (`WINDOW_DAYS`) |
| Started | One per visit, deal, applicant, complaint or case. A second reminder to the same deal is not a second start |
| Still running | Not ended yet. Never counted in a rate |
| Finished | Reached an ending |
| Came to a person | Ended with a person, without the outcome ("unresolved") |
| Stopped early | Cancelled, opted out, declined, or every offer declined |
| Outcome rate | The workflow's business outcome, out of finished plus came-to-a-person |
| Answered | They replied, out of starts that are no longer running. Only for workflows that read replies |
| Messages, cost | Messages the workflow sent, and an estimate at today's price of one text. Cover offers are billed with Dispatch's usage, so callout cover shows no cost |
| Time to approve | Median hours from an approval request to its decision. Return offers only |

The outcome per workflow:

| Workflow | Outcome counted | Records read |
| --- | --- | --- |
| Callout cover | Covered before the visit started | `coverageRequests` with `rule` |
| Quote follow-up | Deal won (while the reminders ran, not because of them) | `salesFollowUps` with purpose `quote` and `rule`, grouped by deal |
| Application reminders | Application submitted | Recruiter stages with `reminderRule` |
| Complaint handling | Resolved | `careRequests` of category complaint with `complaintRule` |
| Return offers | Came back: reactivated, recurring started, or another service completed | `retentionCases` of kind reactivation with `returnOfferRule`, their `retentionActions`, and decided approvals |

What the panel never claims:
- **No rate under 20.** Below 20 judged starts (`MIN_SAMPLE`), the counts are shown and the rate is withheld. The
  panel says how many more it needs.
- **No cause.** Two revisions are compared only when both have a rate. The comparison is a two-proportion normal
  95% interval. It is called a clear difference only when the interval excludes zero. The words always say "This is
  what happened while each ran, not proof that the change caused it", because revisions run one after the other,
  not side by side.
- **Partial reads are flagged.** Each reader reads at most 500 records of a kind. Past that, the panel says the
  counts are a floor.
- **Influenced revenue is not shown.** A won quote or a returning customer is counted as an outcome, not as
  revenue the workflow earned.

### Controlled tests

Revisions run one after the other, so comparing them is never proof. To test one change fairly, the Owner can run
it on half of new records against live: [15-one-setting-tests.md](15-one-setting-tests.md).

## Switches and stops

From widest to narrowest:

| Control | Who | Where | Effect |
| --- | --- | --- | --- |
| Platform stop | Selestial engineers | Deployment setting `WORKFLOWS_STOPPED=on` (also `1` or `true`) | Every company's published workflows, built-in and the ones it made itself, stop at their next step, as if each company were switched off. Companies' switches, drafts and revisions are untouched. Unset it to lift the stop |
| Company switch | Staff admins, with a reason | Staff console → company → Selestial Workflows (`api.workflows.setEnabled`), stored in `companies.workflows` | The same, for one company. Off by default, unless `WORKFLOWS_DEFAULT=on` ([16](16-workspace-build.md#release-and-rollback)). The Owner can only publish while it is on |
| Pause | Whoever the Owner lets, an Owner or Manager to begin with, or the agent from chat | The workflow's screen (`pause` / `resume`), stored in `companies.pausedWorkflows` | New work follows the Playbook. Work already started finishes on its revision |
| Hold | The same | The same | New work follows the Playbook. Work already started waits until it is resumed |
| Stop | The same | The same | New work follows the Playbook. Work already started ends |
| Delete | Owner | The workflow's screen | Goes back to the Playbook. Revisions are kept |
| Per record | Owner or Manager | All workflows → Take over / Hand back / Cancel | One visit, deal, applicant, complaint or case |

Under the platform stop, customers' screens show Workflows as not switched on. The staff console shows the stop in a
banner, with each workflow as "Platform stop".

### Diagnostics

The staff console's Selestial Workflows section lists every workflow for the company. It reads
`api.workflowsStaff.diagnostics` (staff only, read-only), and for each workflow shows:
- whether new work starts, and the first reason it doesn't: platform stop, company switch off, nothing published,
  or paused, held or stopped;
- the live revision and when it was published;
- the draft;
- the last Test run, and whether it passed;
- what is still running.

## Runbook

**1. Enable in a demo workspace.**
- Use a company with fictional records only. In the staff console, open it and switch Selestial Workflows on, with
  a reason ("Demo workspace").
- Nothing runs yet: nothing is published.

**2. Check it in shadow.**
- There is no live shadow mode: a published workflow acts. The shadow check is the Test run.
- In the workflow's screen, draft a change and run the test. Each scenario runs the real rule through the
  simulator against fictional records. It sends nothing and costs nothing (`workflowsNoEffects.test.ts` checks
  this).
- Read each case's steps and the messages it would send.
- The diagnostics show the Test run and whether it matches what would be live.

**3. Cut over one workflow for one pilot company.**
- Switch Workflows on for the pilot company only, with a reason.
- Its Owner publishes one workflow from its screen: draft, Test run, review, then Publish. Publish is bound to the
  tested draft version.
- Watch All workflows and the diagnostics. The Results panel fills in as work finishes; read nothing into rates
  before it shows them.

**4. Stop it safely.** Use the narrowest control that is enough:
- one record: Take over;
- one workflow: Pause, so started work finishes on its revision;
- one company: the company switch, off with a reason;
- everything: `WORKFLOWS_STOPPED=on`.

None of these deletes drafts, revisions or records. Switching back on resumes from the live revision.

**5. Roll back a change.**
- On the workflow's screen, find the revision to return to and choose Restore as draft. Run the test, then
  publish.
- The restored settings become a new revision. For example, restoring 1 when 2 is live publishes 3, marked
  "restored from 1".
- Work that started under 2 finishes on 2.
- Rehearsed end to end in `workflowsOakStreet.test.ts` ("rehearses a rollback"). That test also covers the
  platform stop and lifting it.

## Migration and code rollback

- No data migration. Every field Workflows added is optional (`companies.workflows`, the rules, `pausedWorkflows`,
  the pins on records) or lives in its own tables (`workflowDrafts`, `workflowRevisions`, `workflowTestRuns`).
- Rolling the code back to before Workflows leaves those fields unread. The agents work as they did, which is the
  same as every company switched off.
- Before a code rollback, set `WORKFLOWS_STOPPED=on` so nothing pinned keeps running on the old code path.

## Tests

| Test | What it checks |
| --- | --- |
| `lib/workflows/measure.test.ts` | Counts, withheld rates, unresolved and replies, median approval time, and a clear versus a noisy comparison |
| `workflowsRetention.test.ts` | Results for a case run end to end: one start, both messages, both decisions, the rate withheld |
| `workflowsOakStreet.test.ts` | Rollback rehearsal, results under the pinned revision, diagnostics, and the platform stop |
| Harness "workflow Results" | The panel over synthetic counts: rows per revision, the rate with its counts, the interval, no cause claimed, nothing sent |
