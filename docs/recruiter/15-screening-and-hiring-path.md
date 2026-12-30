# Screening by approved rules, and the hiring path

What an Owner can approve for a role, what Recruiter then does by itself, and where it stops. Code:
`convex/lib/recruiter/match/`, `convex/{screeningRules,applicantSearch,phoneScreens,hiringPath}.ts`,
`convex/lib/chat/screeningTools.ts`, and under `src/components/app/screens/recruiter/`: `role-screening.tsx`,
`role.tsx`, `role-path.tsx`, `everyone.tsx`, `finder.tsx`, `record.tsx`, `turn.tsx`, `match.tsx`, `guided-call.tsx`, `hold.tsx`
([what each page is](03-screens.md)).

Both parts are off for every company until its Owner turns them on, and neither can be turned on unless the deployment
offers it (see [Release](#release)). A role without approved rules works exactly as before: no score, never a zero. Until a company
turns screening on, its applicants' page has none of what is here: no guided call, hold with a day, or looking at a closed
application again; and a role shows neither what it requires nor how it hires until Selestial offers them.

## What a result says

Three things, always apart (`match/evaluate.ts`, no model, no text read):

| | What it is | How it is worked out |
| --- | --- | --- |
| **Requirements** | Met, not met, unknown, two answers, or for a person | Every required rule and every check a person records. Points never make up for one. |
| **Role match** | Points for what is *preferred* only | Whole weights that add to 100. Low = earned ÷ applicable. High = (earned + unknown) ÷ applicable. Equal: one number. Different: "80–100 possible". A rule that doesn't apply leaves the total. |
| **Evidence** | How much of the points can be judged | (applicable − unknown) ÷ applicable |

A missing answer is unknown, never a no. A number is shown to one decimal, rounded down, so 79.6 is never 80. Days
never stand in for hours. Hours are a weekly pattern on the company's clock, so the weeks the clocks change read like any
other. Two sources that disagree stay a disagreement until a person says which stands; both are kept.

Results are compared only within one company, one role and one version of its rules. The "Ready to interview" list
(called "Meets requirements" on a role that skips interviews) is a saved filter with the Owner's line. Moving the line
moves nobody.

Each result is a new row in `matchEvaluations` and is never changed. Screening the same answers by the same rules again
records nothing. A person may set a result aside with a reason: the result stays as found.

## Rules

A rule reads one structured question on the role's application and is **required**, **preferred** (points) or **for a
person**. Names, contact details, addresses, files and written answers can never be read. Wording about protected
characteristics is refused in every rule (`lib/recruiter/fairness.ts`); wording about where someone lives, how they
speak, their personality, checks and papers, pay they'd accept or how fast they reply can never earn points
(`match/rules.ts` `NO_POINTS`, `AGE`). Four templates start a draft: recurring homes, turnovers, evening commercial, lead
cleaner. None assumes a car or a cleaner's own supplies.

Before approval, `checkRubric` names every problem beside its rule: a question or choice that is gone, hours checked on a
question that only asks days, a shift nobody could work, points that don't add up, one answer counted twice, two rules
nobody could meet together, a rule on a question some applicants never see, and a form that ends on the very answer a
rule accepts.

**Approving** binds the exact company, role, role revision, rules, draft revision, form, form revision and action into
one hash. If any of them moved since the Owner looked, nothing is approved. Approving publishes the questions the rules
need. A role that shares its application with others gets its own copy, so nobody else's applicants are asked anything
new. People who started before keep the form and rules they started on.

Earlier applications are screened only when the Owner asks: in batches, resumable, stoppable, sending and moving nothing.

An Owner or Manager gets here from the role in Recruiter's hiring setup, from the role's card, or from "Share and send" in
the application form builder. Pressing Approve twice is one approval.

**Once a day** (`match/watch.ts`) Recruiter looks over each open role screened this way and leaves one note: holds that are
due, people on the waitlist while an opening is free, answers nobody asked for, and a question many people stop at. The
same note is brought up to date while it is open and closes when nothing is left. It asks nobody anything and moves nobody.

## Finding applicants

`applicationSearch` is a copy of each application for filtering and ordering, kept only for a company whose Owner turned
screening on; every other company's Applicants page and records are what they were. It is rebuilt from the records at any
time, versioned (`SEARCH_VERSION`), updated in the same change as its application, and checked against the records every
hour; what the check has to put right is counted (`applicationSearchState.repaired`). It holds a name and no other
personal detail, and is emptied when details are removed.

One filter (`applicantFilterValidator`, checked by `checkFilter`) serves the Applicants list, the board, saved lists,
links (`match/link.ts`), Recruiter's chat and Company Chat. Each read walks an index in order and returns exactly where it
stopped. A count says "so far" until it is finished. Someone whose missing answer leaves the filter undecided is counted
apart and can be asked. Typed words never go in an address or a saved list.

Acting on several people (ask, hold, waitlist, take off hold, screen again) acts on the people reviewed, at the revision
reviewed. Anyone who changed is left out and named. There is no bulk decline, on the screen, in the API or in chat.
`close_applications` refuses to close several screened people as "not selected" or "requirement not met".

## On the phone

The guided call asks only what is still open, in the Owner's approved wording, then two situations from the work. The
caller writes what was said, ticks the actions described, and says how it went. Situations have no points and change no
result. Notes save as they are typed; an old copy never overwrites a newer one. Finishing records the answers as said on
the phone and carries out the caller's decision, all or none of it. Declining someone isn't on the call.

A hold keeps its reason, what is missing, who looks and when (7 days unless changed). A waitlist place keeps its scope
and whether the person said they may be contacted again. Someone on hold gets no reminders or staffing messages. Looking
at a closed application again makes a new one that names it; the earlier decision stays.

## Hiring path

One record per role (`hiringPolicies`), read by the role, Recruiter's settings, chat and the server alike:

| Path | Recruiter does | A person does |
| --- | --- | --- |
| Interview and review (every role starts here) | Prepares | Interviews, sends each offer, approves each new cleaner |
| Skip interview, review activation | Sends the approved offer to everyone who meets every requirement | Approves each new cleaner before they can work |
| Skip interview, activate automatically | The same, and makes them active once every check needed for work is done | Whatever the company's own onboarding leaves to the office |

The Owner approves the role, pay and terms, screening version, form version, onboarding version and steps, agreement
type, number of people and last day, as shown, and says yes to **two permissions separately**:
`recruiter.send_standing_offer` and `recruiter.activate_worker` (both start Off; approving sets them to "Act and notify
me"; turning either down in Agent Controls stops it). It ends by itself when any of those change, on its last day, or
when that Owner is no longer an Owner. The Owner is asked once per role, however many applicants are waiting.

Only people who apply after the approval are covered. A new approval with the same rules and form carries on the people
already on the path; the screen says how many.

`match/route.ts` `advance` does the one next thing from the records as they are. It is safe to run any number of times.

| Where someone is | What happened | Who acts |
| --- | --- | --- |
| Being checked | Sent in; the schedule finds it if the check is lost | Recruiter |
| Needs information | Asked once; after 5 days a person is told | Applicant |
| Needs your call | Not met, two answers, contradiction, likely duplicate, worked here before, rehire restriction, hired for another role, asked a question, no address, path off or out of date, message not delivered | Owner or office |
| In line for an opening | Everything met, every opening taken; first eligible, first offered. Points are not read | Recruiter |
| Offer going out, awaiting acceptance | An opening is held. If delivery isn't known, it stays held and no second offer goes | Applicant |
| Onboarding | Their own steps | Applicant |
| Needs verification | Only an office check is left; goes on by itself afterwards | Office |
| Waiting for the Owner | Ready; this path or its state leaves the last step to them | Owner |
| Active | `readyBy` says a person, or the approval and its version | |

**The same person twice.** Before an offer, every address someone has used on the application is checked against the
worker record, not only the last one they typed, and an applicant who shares an email or phone with another applicant goes
to a person first. That person can say they are two people, with a reason, and the path carries on.

**Openings** are counted from the offers each time, never kept in a counter: an offer that can still be accepted, or was,
holds one. A person's offers and the path's share them. Declined, withdrawn, expired and stopped-before-sending free one,
once.

**Turning it off**: one applicant, one role (a Manager may pause, only the Owner resumes), the company's switch, either
permission, Recruiter's pause, Stop all agents, or the deployment's switch. Each stops the next offer (checked again as
the email leaves) and the next activation. An offer someone already has can still be accepted, and they come to the
Owner.

It never declines anyone, ranks anyone, waives an onboarding step, sets aside a rehire restriction, brings back someone
paused, assigns work, or accepts or signs anything for an applicant.

### Working agreements

Without this, the Owner prepares, sends and countersigns each new worker's agreement, and the path waits at "Needs
verification" for it. On the role's Hiring path page the Owner can **sign ahead** (`match/agreement.ts`,
`convex/hiringAgreement.ts`, `role-agreement.tsx`): they read the exact agreement, answer what the records don't say, tick
the consent and type their own name. Then, for each person who accepts the role's offer, **on every path, interviews
included**, Recruiter prepares their copy, puts it on their onboarding page, and adds the Owner's signature after they sign.

- **What is approved is the words.** The copy is made from the kept clauses and answers with the person's name and start
  date filled in. If it can't be reproduced exactly, nothing goes out.
- **The record says how.** The agreement carries `standing` (which approval, by whom, when, and the hash). The company's
  signature keeps the name the Owner typed, their consent, when they gave it and when it was added. Events are Recruiter's,
  under that approval, never a member's. The worker is told before they sign, and their signed copy says it.
- **The worker's signature is only ever theirs**, and the company's never comes first.
- **It leaves to the Owner**: someone who worked here before, an offer that pays something else, someone who accepted before
  it was signed, a copy a person changed, a declined copy, and everything once it is stopped.
- **It stops** when the role's pay, title, place or work change, when onboarding asks for another kind of agreement, when
  that Owner is no longer an Owner or their name or email changes, and with the permission
  (`recruiter.send_standing_agreement`, Off until an Owner signs ahead), Recruiter's pause, Stop all agents or the
  deployment's switch. Copies already sent are then the Owner's to countersign by hand.
- **The text** is the company's approved template for that kind of agreement, or Selestial's starting text, which the page
  says no lawyer has reviewed. It lists what to ask a lawyer about for the state chosen.

A hiring path approved while an agreement was signed ahead is approved again if that agreement changes or stops.

### Office actions for each person

| Path | Per person | When an agreement is required and not signed ahead |
| --- | --- | --- |
| Interview and review | Interview decision, booking or call, offer draft, offer approval, readiness: at least 4 | + prepare, send, countersign |
| Skip interview, review activation | 1 (readiness) | + the same |
| Skip interview, activate automatically | 0 | The same steps, and nothing else |

Signed ahead, the agreement adds nothing for each person on any path.

## Chat

Recruiter's chat reaches these through `look_up` and `prepare_draft`; Company Chat has them directly:
`find_applicants`, `save_applicant_list`, `explain_role_match`, `read_screening`, `draft_screening`,
`preview_screening_change`, `change_screening`, `application_drop_off`, `ask_for_missing_answers` (approved by a person,
bound to the exact people and words), `read_hiring_path`, `shifts_needing_people` (Dispatch's counts, no customer).
`score_applicant` keeps its old answer and adds `match`, which says `configured: false` or `stale: true` when that is so.

No tool approves a role's rules or path: the Owner does that on the role.

## Permissions

| | Owner | Manager | Office |
| --- | --- | --- | --- |
| See results, lists, a role's rules and path | yes | yes | yes |
| Draft and change rules, preview, ask, record answers, call, hold, bulk | yes | yes | no |
| Approve rules, screen earlier applications, company switches | yes | no | no |
| Approve, resume or end a path | yes | no | no |
| Pause a path or one applicant | yes | yes | no |
| Read a role's agreement and sign it ahead | yes | no | no |
| Stop an agreement signed ahead | yes | yes | no |
| Share a list with the team | yes | yes | no |

Recruiting access applies to all of it (`areaBuilders("recruiting")`). An approved offer's pay is shown to the Owner only,
as on the offers board. Call notes, and why an answer was recorded or a result set aside, are shown to Owners and Managers.

## Data

New tables: `screeningRubrics`, `screeningRubricVersions`, `matchEvaluations`, `matchEvidence`, `matchBackfills`,
`applicationSearch`, `applicationSearchState`, `applicantViews`, `hiringPolicies`, `hiringRoutes`, `phoneScreens`,
`standingAgreements`. New optional fields on `companies.recruiter`, `applications`, `formSessions`, `applicantLinks`,
`hiringOffers`, `onboardingHandoffs`, `agreements` and `agreementSigningLinks`. Nothing existing changed shape or meaning, so older clients keep working. All are in the company
export (except the search copy, which is derived) and in company deletion. Removing an applicant's details removes their
results, evidence, calls and search text.

## Release

Off by default at three levels: the deployment (`RECRUITER_SCREENING=on`, `RECRUITER_AUTO_HIRING=on`), the company, the
role.

**Screening** needs: an Owner decision to offer it; counsel's review of the templates and of the notice applicants see
(`applicantPages.ts` `readBy`). Tests show the rules do what they say. They don't show a rubric is a valid or lawful
selection method, and nothing in the product says so.

**Automatic hiring and signing ahead** (`RECRUITER_AUTO_HIRING`). The published words were changed first, on the owner's
answer of December 29, 2026 to publish them: Privacy Notice and Security Overview `*-2026-12-29`, and the marketing, setup
and docs lines that said a person makes every hiring decision or approves every offer. They hold whether the switch is on or
off. Before it is turned on:

1. Counsel on the new wording, which no lawyer has reviewed; on automated employment decisions where customers hire (notice,
   audit, a way to ask for a person); on whether an offer sent this way is a decision under each; and on signatures given
   ahead.
2. The Terms still say anything legal always needs a person. That stands as long as a signature given ahead is read as the
   Owner's own decision, made for exact words. Counsel should confirm it, or the Terms change too, which every company's
   Owner is then asked to accept.
3. The load run on a development deployment: done December 30, 2026 ([16](16-screening-reference-and-proof.md)).

**Turning back**: set either variable to anything but `on`. New applicants are read as before; results, offers and
approvals already made stay on record. The new tables can stay; nothing older reads them. Reverting the code needs the
new optional fields left in the schema until those rows are gone.
