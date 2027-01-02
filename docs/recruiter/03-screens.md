# Recruiter: navigation and screen data contracts

**Since December 30, 2026 the pages an owner opens most are these** (the owner picked each from drawings). They share the
look in `src/components/app/agreements/look.tsx`: one headline that says how things stand, one outlined box for what needs a
person, few words, and a press that is held when it reaches somebody. The queries underneath are the ones described below.

| Page | Address | What it is | Code |
| --- | --- | --- | --- |
| Front | `/app/agents/recruiter` | "5 are waiting on you", the five stops people move along with how many are at each, the two to see to first, and doors to the rest. Everything Recruiter found, planned and wrote is at `?view=operations` | `home.tsx`, `src/lib/app/recruiter/front.ts` |
| Everyone | `…/applicants` | A sentence whose words change the list ("Everyone open for any role who can work any day"), one line a person, and the kept lists beside it. A board with `layout=board` | `everyone.tsx` |
| One applicant | `…/applicants?open=<id>` | Where they are, what the role must have, their points, and "Your turn". Answers, messages, files and history open at the side | `record.tsx`, `turn.tsx` |
| The call | from there | What is still open, situations from the work, and what happens then, on one page | `guided-call.tsx` |
| A role | `…/hiring-setup?role=<id>#roles` | The poster people apply from, and what decides who gets in | `role.tsx` |
| What it requires | `&section=screening` | Each rule as a sentence, and what the rules say about the people who applied, before anyone approves them | `role-screening.tsx` |
| How it hires | `&section=path` | Three ways, the switches, and one sentence for how many, how long and when | `role-path.tsx` |
| Its agreement, signed ahead | `&section=agreement` | | `role-agreement.tsx` |

**Offering from an applicant's page** (`hiringOffers.offerNow`): the Owner holds the button, and the decision, the offer and its
approval are one change. If any part is refused, none of it happened. Everything it sends is on the page before the press, and a
mark of those terms goes with it: if the role, its pay or its openings changed meanwhile, it is refused and shown again. A
Manager's press prepares the same offer and asks the Owner. No press here signs or accepts for an applicant.

A company that doesn't screen by rules has the same pages without the guided call, a hold with a day, looking again at someone
closed, or the role's rules and path.

**Since November 23, 2026 Recruiter has four tabs** (docs/recruiter/08-rework.md): **Overview** (a brief
from the records, new findings, messages ready to send, scheduled follow-ups, recent outcomes, a compact
pipeline), **Applicants** (filters by stage, role, source and who acts next; views for decisions, offers
and onboarding; the applicant panel leads with the prepared step), **Interviews**, and **Hiring setup**
(roles, the inbox boundary, the five automatic-send switches, the Hiring FAQ, the application and message
rules). Hiring Needs, Screening, Offers & Agreements, Onboarding & Readiness and Playbook redirect there.
The contracts below still describe the underlying queries.

**Since November 26, 2026 there is a fifth tab, Application forms** (docs/recruiter/09-application-builder.md):
the forms applicants answer and a builder for each (`src/components/app/recruiter-forms/`), which role uses
which, and each role's public application page. Applicants has a **Board** layout beside the list, and a
**Send application** button that emails the role's form to a list of people.

The owner-facing pages are built in `src/components/app/screens/recruiter/` (pages under
`src/app/(product)/app/agents/recruiter/`). This is what each reads and which actions it calls.

Shared pieces (`shared.tsx`): the connected **pipeline flow** (eight steps, counts, a dot for steps that
need the owner), the **who-acts badge** (Needs you · Recruiter is on it · Waiting on applicant · Closed),
the **journey timeline**, the collapsible **evidence trace** ("How Recruiter got here", each step with its
source), the **criteria list** (outcome plus the applicant's own words, never a score) and a progress ring.
Animation stops under reduced motion. `recruiter.test.tsx` renders every screen with sample data.
All functions exist and are tested. Arguments omit `companyId`, which every call takes.

**Sidebar:** Team → Recruiter. Clicking Recruiter opens the overview. Tabs: Hiring Needs · Applicants ·
Screening · Interviews · Offers & Agreements · Playbook (already in `src/lib/app/navigation.ts`). Agent
chat, activity, approvals and settings come from the shared workspace header.

## Overview — `recruiter.overview`

`openHiringNeeds`, `newApplications`, `contactNeeded`, `invitationsAwaitingApproval`,
`incompleteApplications`, `incompleteNeedingFollowUp`, `awaitingScreening`, `awaitingInterview`,
`decisionsAwaitingOwner`, `offersOut`, `awaitingOnboardingHandoff`, `inOnboarding`; `inbox[]` (address,
provider, status, problem, last read, whether the connector is built); `inboxConnected`; `failures`
(messages not delivered, flagged messages, unread inboxes); `connections` (links, email, texting,
calendar, signing, reader: each a name or null, so the screen can say "not set up yet"); `paused`.
Every number is counted from records when asked.

Also: `recruiter.staffingRequests` (Dispatch's open requests), `recruiter.urgentRequest(taskId)` (who is
in the pipeline, each with qualification gaps and readiness gaps), `recruiter.prepareUrgentOutreach`.

## Hiring Needs — `hiringNeeds.list`, `hiringNeeds.get`

Per role: title and aliases, responsibilities, service types, location, coverage areas, required
availability, skills, experience, equipment or transportation, worker type, approved pay (who and
when), openings, target start, application questions, screening criteria, interview process, status,
the Dispatch request it came from, and counts of applications (all, active, hired). `get` adds the
application form as applicants will see it.

Actions (Owner): `create`, `update`, `setCompensation`, `setStatus`.

## Applicants — `applications.list({ stage?, needId? })`, `applications.get`

List row: person, role (and the role as the notification named it), source, stage, contact (status,
plain-words meaning, address, bounced), completion (invited, started, submitted times), next action
(what, by whom, due), with a person, waiting on a reply, closure.

Detail adds: contact evidence, facts with provenance, the form (answered of required, answers),
attachments (`verified: false`), the conversation (outbound with purpose, channel and delivery status;
inbound with classification, subject, excerpt, flag), reminders sent, screening, interviews, offers,
handoff, decisions.

Actions: `addManually`, `resolveContact`, `assignRole`, `takeOver`, `handBack`, `inviteAgain`,
`revealLink`, `markReplyAnswered`, `askApplicant`, `recordWithdrawal`, `setDoNotContact`, `close`,
`removeApplicantData`, `attachmentUrl`; `recruiter.inboxMessages` for what the inbox run saw;
`recruiterTools.forApplication` for the agent's actions.

## Screening — `applications.screeningQueue`

Each submitted application with its latest screening: per criterion the outcome (meets, does not meet,
needs clarification, not applicable), the answer quoted as evidence, its source and whether it is a
fixed requirement; missing information; contradictions; the summary (experience, availability, met,
concerns, suggested next step); and the recommendation (advance, clarify, review requirement). This
reading carries no score. A role whose Owner approved screening rules also shows its result beside it
([15-screening-and-hiring-path.md](15-screening-and-hiring-path.md)); a role without them never does.

Actions: `applications.decide` (interview, hold, offer, reject with reason), `rescreen`, `askApplicant`.

## Interviews — `interviews.board`

Interviews by status (awaiting slots, proposed, reserving, confirmed, completed, no-show, cancelled)
with applicant, time, interviewer, reschedules, reminder, feedback, whether it is in a calendar; open
and booked slots; how many times can be offered; which calendar is connected; the time zone.

Actions: `addSlots`, `removeSlot`, `schedule` (set a time by hand), `cancelTime`, `feedback`.

## Offers & Agreements — `hiringOffers.board`, `onboarding.queue`

Per application from decision onwards: the role's approved terms, each offer (status, terms, approval,
sent, expires, responded, agreement status), the handoff (status, outstanding requirements, due), next
action; which signing service is connected. The onboarding queue shows approved terms, what the
applicant told us, each requirement with who recorded it, the responsible person, next action, due
date, the worker's status and `dispatchReady`.

Actions: `hiringOffers.draft`, `requestSend`, `withdraw`, `sendAgreement`, `recordAgreement`;
`onboarding.record`, `onboarding.complete` (Owner). Sending happens only in `approvals.decide`.

## Playbook — `recruiter.playbook`

Invitation mode, reminder hours and limit, sending hours and days, time zone, sender name, reply
address, confirmed job-board relays, link and offer lifetimes, retention days, interview length and
reminder lead, decision window, onboarding requirements, and the Owner's own recruiting rules,
communication policy and escalation rules.

Actions (Owner): `updatePlaybook`, `connectMailbox`, `reconnectMailbox`, `disconnectMailbox`;
`readInboxNow` (Manager); `permissions.set` for approval boundaries.

## Applicant pages (built)

| Page | Address | Functions |
|---|---|---|
| Application | `/c/apply/<token>` | `applicantPages.application`, `saveDraft`, `fileUploadUrl`, `attachFile`, `removeFile`, `submit`, `withdraw` |
| Interview time | `/c/interview/<token>` | `applicantPages.interview`, `pickTime`, `cancelTime` |
| Offer | `/c/hiring-offer/<token>` | `applicantPages.hiringOffer`, `acceptOffer`, `declineOffer` |

Served on the link host with the cleaner pages (owner's earlier decision: `link.selestial.io` under
`/c`). Screenshots: `docs/screenshots/recruiter/`.
