# Jobber integration — Phase 3: owner experience and agent findings

December 3, 2026. Builds on [phase-2.md](phase-2.md). Like Phase 2, nothing here writes to Jobber or contacts
anyone. Agents read and point things out; a person decides what happens next.

## What was built

| Piece | Where | What it does |
|---|---|---|
| Settings › Jobber | `src/app/(product)/app/settings/jobber`, `src/components/app/jobber/` | One page for everything Jobber, reached from Connected apps (the Jobber card now links here) and from Setup. |
| Guided setup | `jobber/setup-flow.tsx` | Six steps: **Connect Jobber** (what Selestial reads, that nothing changes in Jobber and nobody is contacted) → **Confirm your business** (the account name Jobber reported after sign-in) → **Choose what to bring over** (clients and properties always; jobs with their visits, quotes, requests, team members and invoices on by default) → **Your AI team's role** (Sales, Dispatch, Retention, Care; what each uses; how much they may do) → **Review your setup** (who owns what, messages, history, the Calendar) → **Start syncing**. No OAuth, scope or webhook wording. Operate only, and only the Owner can connect or start. |
| How much agents may do | step 4 | "Read and point out" is the only option that works. "Prepare changes for approval" and "Make changes in Jobber" are shown locked as **not available yet**, never as switches that do nothing. |
| The Owner's choices | `jobberSync.start({kinds, agents})`, `jobberSync.updateSetup`, `connectorConnections.jobberSetup` | Only the chosen record types are read, and webhooks for the others are accepted and ignored. A type added later is imported on its own (12 months plus upcoming). Turning off a type that's already syncing is refused: the way out is disconnecting, with its keep-or-remove choice, so nothing goes stale without saying so. |
| Health | `jobber/workspace.tsx` | The seven states (Not connected, Importing, Connected, Partly synced, Needs your attention, Reconnect required, Disconnected) with a dot and words. Progress per record type while importing and counts afterwards, both only from real records. The problem is shown in words, with Try again and Reconnect where they help. |
| Findings | `convex/lib/jobber/findings.ts`, `convex/jobberFindings.ts`, tab "What agents noticed" | See below. |
| Records | `convex/jobberReview.ts` `records`, tab "Records" | Visits (upcoming first), jobs, clients, properties, quotes, requests, invoices and team members, with Jobber's own status words, recurring and unassigned marked, deleted and snapshot records labelled. Amounts for the Owner and for Managers whose areas include Finance only, as other money in Selestial (`convex/lib/areas.ts`); everyone else sees the records without amounts. No currency sign (Jobber's currency isn't read yet). Read-only: "Kept in Jobber: change them there." |
| Waiting for you | `jobberReview.review`, tab "Waiting for you" | Clients held as possible duplicates: **Same client** or **A new client** (Owners and Managers). Jobber team members: confirm a suggested cleaner, choose another, or leave unlinked (Owner). A Jobber user is never made a cleaner, applicant or hire. |
| Settings tab | `workspace.tsx` | Change what comes over and which agents use it. Disconnect with **Keep the records** or **Remove the records**, and the same choice when Jobber was disconnected from inside Jobber. |
| Calendar | `convex/calendar.ts` `jobberVisits`, `lib/calendar/model.ts` kind `jobber_visit` | Jobber's scheduled visits appear in the one Calendar, in the visits' colour but lighter and outlined, labelled "In Jobber" and not draggable. The panel says they change in Jobber. A visit with no one assigned, or with people not linked to cleaners, says so. A linked cleaner's Jobber visit counts against a Selestial visit at the same time, so the conflict shows. |
| Dispatch | `lib/jobber/busy.ts`, `lib/dispatch/facts.ts`, `eligibility.ts`, `assignmentState.ts` | A linked cleaner on a Jobber visit is not offered an overlapping Selestial visit ("is on a visit in Jobber then"), and an offer accepted later is refused with the same check, read again at acceptance. Only visits being kept in sync count. Snapshots and deleted visits don't, and an all-day Jobber visit holds the whole day. |
| Return from sign-in | `connectors.startJobber({page})`, `afterJobber` | Jobber's sign-in brings the Owner back to the page they started on: Setup or Settings › Jobber. |

## Findings

Worked out again after each import, at most once a minute after Jobber reports changes, and when a person
settles a held client or a team member. A finding whose condition no longer holds resolves by itself. One a
person marked **Not needed** stays dismissed. Disconnecting closes the open ones. Findings are written for
the agents the Owner turned on, and nothing is ever sent.

| Finding | Agent | Shown when | What it says it can't know |
|---|---|---|---|
| Quote may need a follow-up | Sales | Awaiting a response, or changes requested, for 3+ days, and no job was made from it | Whether anyone has been in touch (Jobber shares no messages). The age counts from creation, because Jobber doesn't give a sent date. |
| Request waiting | Sales | Still "new" after 2+ days | Whether anyone has been in touch |
| Visit with no one assigned | Dispatch | In the next 14 days, not completed | Someone may be arranged outside Jobber. Selestial doesn't change assignments yet. |
| Visit with no date | Dispatch | Unscheduled and not completed | It may be waiting on the client on purpose |
| Nothing booked after the last visit | Retention | No upcoming or unscheduled visit, and the last completed one is older than: 30 days for recurring home and commercial clients, 60 for short-term rentals, 120 for one-time clients | They may have paused on purpose or booked another way. Messages aren't known. |
| Concern may be about a visit | Care | An open Care request within 7 days of a Jobber visit for that client | A completed visit doesn't show how the clean went. The request may be about something else. |
| Clients that may already be here | For you | Possible duplicates held | Selestial doesn't merge on a guess |
| Team members not linked | Dispatch | Jobber users without a confirmed cleaner | A Jobber user isn't always a cleaner |
| No way to reach a client | Dispatch | A visit in the next 14 days, and the client has no phone or email in Jobber | Details may be kept elsewhere |

Each card shows what was detected, why it matters, what the records show, what isn't known, the Jobber
records it rests on, the responsible agent, whether it needs a decision or more information, and one next
step. The step links to a Selestial page or says what to do in Jobber. There is no "Open in Jobber" link
yet, because Jobber's record web address isn't verified.

## Tests

The full suite passes: 2,671 tests in 269 files, 24 skipped as before. **All mocked.**

- `convex/jobberSync.test.ts`, five new tests:
  - Historical records become findings with evidence and stated limits, and **no message to any client or cleaner is queued**. (The only message row is the Owner's own welcome notice from creating the company.)
  - A quote accepted in Jobber resolves its finding through a webhook, and a dismissed finding stays dismissed through a refresh.
  - Only the chosen types are imported, findings go only to the chosen agents, a webhook for an unchosen type is ignored, turning a syncing type off is refused, and adding one imports it.
  - The retention threshold depends on the kind of client, and a newer visit resolves the finding.
  - Jobber visits show in the Calendar with the linked cleaner, and Dispatch rules that cleaner out of an overlapping Selestial visit.
- `src/components/app/jobber/jobber.test.tsx`, six render tests:
  - Plain-language connect step with no technical terms.
  - The Owner-only connect.
  - The confirmed account.
  - Real progress and counts.
  - The partial-sync problem shown.
  - Finding cards with evidence and unknowns, and no send action.
  - Records with Jobber's status.
  - Held clients and team matches, with Office members unable to decide.
  - Reconnect.
- `src/components/app/settings/settings.test.tsx`: Settings now has 14 pages, and each is linked and real.

The screens were also rendered with the app's own styles and checked visually.

## Still depends on external setup

- Everything in phase-2.md's "Not verified live yet": the GraphQL field names, and so the status words the
  findings compare against (`awaiting_response`, `changes_requested`, `new`, `completed`, `archived`). If
  Jobber spells one differently, that finding won't appear, but nothing wrong is shown. Check them against
  the schema output and a testing account.
- The webhook URL and topics in the Developer Center (phase-2.md).

## Known limitations

- Retention reads up to 6,000 visits from the last 400 days and the next 400, and the other findings read up
  to 1,000 to 5,000 records of a kind. A very large account gets findings for what fits, and the rest on
  later passes as records change.
- Jobber's amounts are shown without a currency.
- Visit times use Jobber's start and end. A visit with a start and no end counts as two hours.
- Recruiter doesn't use Jobber data.

## Next: Phase 4

Approved actions, only for mutations verified in the schema. Each one goes through an outbox with a persisted
action id, is reconciled by reading the record back before any retry, and starts on "Ask me first" in Agent
permissions. Messages go through Selestial's connected messaging, with consent and with Jobber's own
reminders in mind.
