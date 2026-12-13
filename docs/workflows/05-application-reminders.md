# Remind applicants to finish

Recruiter's first Selestial workflow: **Recruiter › Playbook › Workflows › Remind applicants to finish**. Built end
to end (saved settings, Test run, owner review and publish, revisions, live behaviour, browser check), and it runs
for a company only once Selestial staff switch Workflows on for that company.

## What the owner gets

> Email the application link right away. Remind applicants once after 24 hours only if they haven't finished. Let me
> decide who advances.

| Part of the sentence | Where it lives |
| --- | --- |
| "Email the application link right away" | What Recruiter sends › *Send application links* (automatic links and the `recruiter.send_invitation` permission). The workflow reads it and shows it; it does not change it |
| "Remind applicants once after 24 hours" | `companies.applicationReminderRule.hours` (0 to 5 reminders, each 12 hours to 30 days after the link, in order) |
| (how the reminder reads) | `companies.applicationReminderRule.message`: Recruiter's standard words, the owner's exact words, a template AI personalizes, or words AI writes from instructions. See [the communication designer](06-communication-designer.md) |
| "only if they haven't finished" | Recruiter's own checks: the sweep skips a submitted application and `lib/recruiter/outbox.ts#sendProblem` refuses a reminder at the moment it would go |
| "Let me decide who advances" | Always: a finished application is screened and becomes a decision for a person. The workflow cannot change that |

Whether reminders go by themselves is the *Remind applicants* switch (`recruiter.follow_up`). Off and Ask first both
mean Recruiter prepares each reminder for a person to send: publishing the timing approves no message.

## It is not a second engine

Publishing writes one setting Recruiter already reads through `lib/recruiter/reminderRule.ts#remindersFor`:

- `lib/recruiter/invitations.ts#followUpSweep` (every 30 minutes) finds who is due and prepares the reminder as a
  finding; `lib/recruiter/act.ts#automate` sends it only where the switch allows;
- `lib/recruiter/findings.ts` shows "Reminder N of M" with the same times;
- `lib/recruiter/outbox.ts#sendProblem` checks the limit again before sending;
- the hand-off to a person (not finished two days after the last reminder, or the link closed) is the sweep's, as
  before.

**Pinning.** When the email service accepts an application's link (`lib/recruiter/delivery.ts`), the application
keeps the rule in force (`applications.reminderRule`: revision, hours and wording). A revision published later changes links
sent from then on. Sending a new link clears the pin so the new link follows what is live. Switching Workflows off
stops the rule at once: Recruiter goes back to the Playbook's reminder times (Application & messages), pinned or not.
While a rule is in force, Follow-ups in Application & messages says so (`recruiter.playbook.reminderRule`).

The ownership of every step is in `convex/lib/workflows/catalog.ts#APPLICATION_CONTRACT`, checked by
`catalog.test.ts`.

## Suppression of a pending reminder

A reminder due outside Recruiter's sending hours is queued for when they open. It is checked again at that moment
(`convex/messaging.ts` calls `sendProblem` at claim time), so an applicant who finishes in between gets nothing:

`convex/workflowsApplicationReminders.test.ts` sends the link on Friday at 10 AM, the reminder falls due Saturday and
is queued for Monday 9 AM, Maria finishes the form on Sunday, and on Monday the reminder is marked *not sent: The
application was already submitted.* No reminder email goes, `followUpsSent` stays 0, and a review task asks the
Owner who advances. The Test run case *Maria finishes on Sunday* shows the same steps and times.

## Draft, test, review, publish

`convex/workflowsRecruiter.ts`, on the shared store: `applicationReminders` (query), `saveDraft`, `discardDraft`,
`keepDraftOnLive`, `restoreRevision`, `testRun` (Owner or Manager) and `publish` (Owner only), all in the recruiting
area. Every plan with Recruiter may use it, the Recruiter plan included. Publishing needs Workflows on, the reviewed
draft version, a draft that isn't stale, a passing Test run of that exact version and a real change.

## Test run

`lib/workflows/applicationSim.ts` walks a fictional applicant (Maria Test, House Cleaner (sample role)) on a virtual
clock with Recruiter's sending hours, link life and reminder wording. It sends, schedules, charges and records
nothing, and links show as `[secure link]`. Cases: never finishes, finishes Monday afternoon, finishes on Sunday
while Saturday's reminder waits, asks a question, asks not to be contacted, you take over, the role closes, a late
application, a short-lived link and a repeated wake-up. A case fails if a reminder goes after the form was finished
or the link closed, goes outside sending hours, goes twice, or exceeds the rule.

## Data

| Table / field | Purpose | Export | Deletion |
| --- | --- | --- | --- |
| `companies.applicationReminderRule` | The published rule | with the company | cleared on the tombstone |
| `applications.reminderRule` | The rule (and wording) an application's link was sent under | with the application | with the application |
| `recruiterFindings.draft` | Whether AI is writing a reminder's words, or why they weren't used | with the finding | with the finding |
| `workflowDrafts`, `workflowRevisions`, `workflowTestRuns` | Shared with every workflow (key `recruiter.application_reminders`) | yes | yes |

All fields are optional; no migration runs.

## Known limits

- The wording is the workflow's while a rule is published: publishing updates Recruiter's reminder template (What
  Recruiter sends) to match, and that template is edited in the workflow until Workflows are switched off.
- AI writing costs 1 credit per reminder AI writes, on rate card `2026-12w` once a deployment puts it in force ([06](06-communication-designer.md)).
- The Test run's cost is an estimate from today's email rate; nothing is charged by a test.

## Tests

`convex/workflowsApplicationReminders.test.ts` (11, 5 of them for the wording), `convex/lib/workflows/applicationSim.test.ts` (10),
`convex/lib/workflows/catalog.test.ts`, `src/lib/app/application-flow.test.ts` (3), the Recruiter suites
(`convex/recruiter*.test.ts`, unchanged and passing) and the browser check *recruiter Workflows* in
`tests/interaction/run.mjs`.
