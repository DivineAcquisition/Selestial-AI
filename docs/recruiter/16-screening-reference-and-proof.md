# Screening and hiring path: what came from Novara, and what was proved

Companion to [15-screening-and-hiring-path.md](15-screening-and-hiring-path.md). Built from Selestial
`dd7e91ff59cab5fd4782010c0859363ccbc697c4`, comparing `DivineAcquisition/novaracleaningui` at
`311083412126995659e9251b1955683357e34b16` (read only; nothing was changed or copied from it as code). An earlier review of
the same reference is [01-reference-review.md](01-reference-review.md).

## Compared with Novara

Paths on the left are in the Novara repository at that commit.

| Novara | What it does | Here |
| --- | --- | --- |
| `src/lib/contractor-intake/decide.ts:82` `decideApplication` | One function in code decides pass, not a fit, waitlist or needs review from the answers | **Retained**: rules in code, no model. **Adapted**: the rules are each company's, versioned and approved; anything unmet goes to a person |
| `decide.ts` `not_a_fit`, `countsAsRejection`, `reapplyOn` | Rejects at once and sets a date to apply again | **Excluded**: nobody is turned down on this path, and no reapply lockout |
| `decide.ts` `REQUIREMENTS`: age, smartphone, vehicle, own kit, 1099 terms, background-check consent | Fixed for one company | **Excluded**. Who supplies equipment is shown, never scored |
| `decide.ts` `daysAvailable < minDaysAvailable`, `jobsPerWeek < minJobsPerWeek` | Counts days and jobs | **Adapted**: named days with hours, every day or any or at least so many, overnight, and jobs a week. Days never stand in for hours |
| `decide.ts` `zipInServiceArea` → waitlist | Postal code decides the area | **Adapted**: areas the applicant agrees to cover. Where they live is never read. The waitlist is a person's choice with permission to get back in touch |
| `src/lib/phone-screening.ts` sections, scripts, `BEFORE_YOU_DIAL` | A full script for each call | **Adapted**: only what is still open is asked, in the Owner's approved wording |
| `phone-screening.ts:358` `breakage_answer`, `breakage_rating` | "Say you accidentally break something", rated 1 to 5 | **Retained**: the question and what to listen for. **Excluded**: the 1 to 5 rating. The caller ticks actions and says how it went |
| `phone-screening.ts` `AGE_GATE_KEY`, `TRAVEL_GATE_KEY`, non-solicitation read aloud | Gates and a legal notice on the call | **Excluded** |
| `src/components/admin/ApplicantsPipeline.tsx:96` `hold_pending`, `hold_follow_up_at` | A hold names what is pending and a day | **Retained**, with a reason, a person, and exclusion from reminders and staffing messages |
| `ApplicantsPipeline.tsx:321` `.limit(500)`, then filtered in the browser | Anyone past 500 can't be found | **Replaced**: filtered and ordered on the server over everyone, with exact counts |
| `src/lib/urgent-hire.ts:7` | "Background check is deliberately NOT required on this path" | **Excluded**: the fast path skips the interview and no onboarding check |
| `src/app/api/talent/actions/route.ts:517` `activate` | Activates once the agreement is signed and payouts are set | **Adapted**: every check the company's own onboarding needs before work, read again in the same change |
| `src/lib/hiring/application.ts:19` street address, licence, photo ID at application | Collected from every applicant | **Excluded** |
| Airtable and Supabase storage, fixed areas and pay | | **Excluded** |

## Overlap with other work

- **#569** merged to main on December 29, 2026 (`4ecc44a7`), while this was being built. Main was then brought in here: five
  files conflicted (`lib/recruiter/{offers,approvals}.ts`, `lib/trust/exportTables.ts`, and two generated files), each because
  both sides had added something, and both additions were kept. Everything below was run again on the result.
- **#571** merged later the same day (`ff64e6b1`). One import line conflicted (`lib/chat/tools.ts`).

## Proof

Synthetic companies and applicants, in-memory email and texts, no model, no payment, no deployment. The commands had no
backend keys and no route off the machine.

| Question | Where |
| --- | --- |
| Every worked example, 79.6 against 80, day and hour edges, overnight, the end of the week, clock changes, wording that is refused | `convex/lib/recruiter/match/evaluate.test.ts` |
| Drafting, stale approval, copies of shared forms, clarification, conflict, override, earlier applications, 50 submits, 20 approvals, two windows, late saves, another company | `convex/screeningRules.test.ts` |
| 201, 501 and 2,501 applicants against answers worked out by hand, steady pages while people apply, bulk actions, rebuild and repair, removed details | `convex/applicantSearch.test.ts` |
| Calls, holds, waitlist, looking again, the daily note, who sees a caller's words | `convex/phoneScreens.test.ts` |
| Both no-interview paths end to end, 100 qualified for one opening with a person's offer at the same moment, 20 acceptances, freed openings, every way to turn it off, lost checks, unknown delivery, no email | `convex/hiringPath.test.ts` |
| An agreement signed ahead: the exact words, one copy each, the company's signature only after theirs, and everything it leaves to the Owner | `convex/hiringAgreement.test.ts` |
| Each sentence in the brief, through the tools the chats are given | `convex/screeningTools.test.ts` |
| Set up on a computer, applied to on a phone, found, asked, called and held; phone to active cleaner with no click at the company; hundreds on a phone | `tests/journey/screening.journey.ts` |
| 10,000 applications, then 10, 50 and 100 people working for ten minutes | `tests/load/screening.load.ts` |

### Results on December 29, 2026

On the code with #569 and #571 in it:

- Unit suite: 9,997 tests passed and one failed, a list the new `hiringAgreement` module had to be added to; it was, and
  passes. 28 tests are skipped, as before this work. Run with a 30-second limit a test: on this machine one test in
  `recruiterForms.test.ts` takes longer than the default 5 seconds with or without these changes.
- Browser journeys: the three here, and the existing recruiter and onboarding ones. Before the merges, also existing,
  responsive, chat and public pages. The other journey files were not run.
- Whole-app typecheck and lint of every changed file: clean. A production build with no keys and no backend passed before
  the merges, and CI builds the result.
- The load run below was made before the merges and before agreements signed ahead, and was not repeated.

### The load run

December 29, 2026, on one 4-core machine: 10,000 applications for one company and 200 for another, then ten minutes with 10,
50 and 100 people working, each taking one to three seconds between clicks. 3,884 calls: no fault, nobody from the other
company in any list, 270 people applied, 25 of 25 openings given once each, the other 245 in line, nobody turned down, and
no row of the search copy out of step. An earlier run with nobody pausing gave no other fault, only the application page's own
limit (300 new applicants a role an hour, there before this) refusing the rest in words.

| Milliseconds | One at a time, p95 | 10 people, p50 / p95 / p99 | 50 people | 100 people |
| --- | --- | --- | --- | --- |
| Filtered first page (budget: p95 under 1,000) | 43 (129 by role match) | 142 / 386 / 740 | 144 / 5,812 / 13,997 | 152 / 12,473 / 13,991 |
| Sent in, screened and in the list (budget: under 5,000) | 393 | 507 / 1,249 / 1,492 | 13,451 / 25,564 / 27,093 | 27,043 / 33,501 / 35,221 |
| Opening an applicant | | 69 / 472 / 1,388 | 71 / 5,817 / 6,362 | 74 / 13,285 / 15,122 |

**Both budgets hold one at a time and with 10 people, and neither holds here with 50 or 100** (they do on a real backend,
[below](#the-load-on-a-real-backend-december-30-2026))**.** Everything shares one thread,
and the in-memory database reads whole tables where Convex uses an index, so past about 10 people the time is spent waiting
in line. This says nothing either way about a deployment: the budgets for 50 and 100 people are unproven until the same mix
runs on a development deployment.

### What this doesn't prove

- **A real Convex deployment.** The functions run in `convex-test`, one process, with Convex's read and write limits
  enforced. It runs one change at a time, so conflicts between changes on several servers, the scheduler surviving a crash,
  index speed and real latency are not exercised. Timings from the load run are this machine's. The backend image CI uses
  was not reachable where this was built.
- **Real delivery**: Resend, Gmail and texting. A "sent" here is the stand-in's.
- **Clerk sign-in and the Next.js server.** The browser journeys run the real pages and components without them.
- **A model.** Each chat test makes the call the tool's description asks for. Whether a model picks it from an owner's
  sentence needs a live evaluation.
- **That any set of rules is valid, fair or lawful as a hiring test.** Passing tests say the code does what it says.

## On a real backend (December 29, 2026)

The numbers above are one process on one machine. `tests/backend/hiring.mjs` runs the same way through the sandbox's own
Convex deployment (`terrific-avocet-835`) with the public functions the app calls, made-up companies and `.invalid` people:

```bash
node tests/backend/hiring.mjs flow,races,load --minutes 2 --applications 5000 --report hiring.json
node tests/backend/hiring.mjs tidy      # takes away what a stopped run left
```

It needs `CONVEX_DEV_URL` and `CONVEX_DEV_DEPLOY_KEY`, and the backend must have `RECRUITER_SCREENING` and
`RECRUITER_AUTO_HIRING` on, `EMAIL_PROVIDER` and `MESSAGING_PROVIDER` at `mock`, and no live AI, test recipient or allowed host.
`convex/hiringLoad.ts` refuses otherwise, and doesn't exist off the sandbox. It takes its companies away when it ends.

**On this machine instead** (`--local`): a throwaway Convex backend with no account and no cloud key, for the flow and the
races. The transactions, conflicts and scheduler are the real ones; the times are one machine's.

```bash
env -u CONVEX_DEPLOY_KEY CONVEX_AGENT_MODE=anonymous npx convex dev --once   # then set the settings above, with SANDBOX=on
node tests/backend/hiring.mjs flow,races --local
```

Don't commit what `convex dev` writes to `convex/_generated/api.d.ts`.

What only a real backend showed, all fixed with tests:

| Found | Was | Now |
| --- | --- | --- |
| A message whose sending job lost a write race each time it asked | It read "queued" for good and nothing looked for it: an offer email never went while the offer read "sent". Every message in Selestial, not only hiring | The job asks again (`steady`, then a minute later). `sweepWaiting` finds one that still has no job: it goes within the hour, never later, and what waited on it is told. After a restore it leaves every earlier message to a person (`docs/operations/05-recovery-runbook.md`) |
| The same loss, elsewhere: a message on hold, an agreement on its way to be signed, a reply being drafted (found by looking for the same shape, not by the run) | Each had one job and nothing that looked for it: a held message waited for good, an agreement read "sent" with nobody asked, a question read "Drafting…" | A hold keeps the time of its next look and the same sweep finds it. An agreement is handed over again, or a day later said to have failed. A draft that never came goes back to a person, who sees why |
| Fifty people applying within seconds as the last openings go, while others sign | Eighteen sat at "checking" for over a minute: each look counts the openings, that count read the onboarding of everyone hired, and every signature made the looks under way start again until the database gave some up. The five-minute sweep picked them up; a freed opening whose look was lost could have waited hours | The count asks only for the onboardings that were cancelled, and seconds after a look is asked for a small step sees whether it happened and insists if it didn't (`hiringPath.follow`, `insist`) |
| A person who presses Sign twice, or whose first press is answered late | The second answer said the agreement wasn't finished when it was. The record was right: one agreement, one signature each | It says what the record says |
| Fifty people pressing Start on one role in the same moment | 89 of 100 were shown an error: one shared rate-limit row, the agent's run started inside the click, and a name search over the role's applications | The ceiling is kept in several rows, the run and the name search happen right after the click, and the site's server asks again when it was turned away |
| A missing answer while Recruiter works in its own runs, which is the default | The path sent the person to the office instead of asking | The path asks, within Recruiter's daily limit, and the runs leave someone on a path alone |

### The load on a real backend (December 30, 2026)

The same script, `flow,races,load --minutes 2 --applications 5000`, on `terrific-avocet-835` with the code of #601: all 25
checks passed. 5,000 applications for one company, then 10, 50 and 100 people at work for two minutes each, 8,664 calls:
nothing broke, nobody saw another company's people, 90 of 90 openings given once each, 90 people joined with one agreement
signed by them first, and 149 told they are in line.

| Milliseconds | 10 people, p50 / p95 / p99 | 50 people | 100 people |
| --- | --- | --- | --- |
| Filtered first page (budget: p95 under 1,000) | 178 / 340 / 414 | 57 / 211 / 363 | 56 / 177 / 285 |
| Sending in an application | 395 / 590 / 1,051 | 393 / 571 / 901 | 400 / 487 / 625 |
| Opening an applicant | 281 / 435 / 525 | 62 / 286 / 498 | 56 / 262 / 478 |

Sent in until in the list (budget: under 5,000), over the whole run: 577 / 736 / 1,117. One person alone goes from sending
their application in to active in 9 seconds.

What it also shows:

- **Fifty people applying within seconds are offered the work one after another**, since each offer counts the openings
  first: half waited more than about 12 seconds for theirs. Signing in the same rush took up to 14 seconds for one person.
- **One visitor in 240 was told the page was busy** and to try again in a few minutes. The ceiling, 300 new applicants a role
  an hour, is shared out over eight rows, and one filled up first.
- Email and texts are stand-ins here, so nothing is said about how fast a real one arrives.
