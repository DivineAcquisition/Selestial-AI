<!-- Made up. This is what a draft looks like: scripts/release-notes.mjs wrote it from invented history. A real one is private and stays in .release-notes/. -->

# Release notes: private draft

For Selestial staff. It holds internal references and must not be published, pasted into public copy, or committed.

- Window: 0000000000000000000000000000000000000000 to 6666666666
- 6 commits read. 1 ready to propose, 1 held, 1 held earlier, 3 left out.
- Newest public note: 2030-01-01. Its date doesn’t say which releases were reviewed.

| Item | What changed (technical words) | Say it? | Still to show |
| --- | --- | --- | --- |
| pr:101 | Dispatch: a backup cleaner is proposed first, and waits for approval | Propose | Nothing |
| pr:102 | Recruiter: an applicant's answers in the order they gave them | Hold | that production has what it reads: APPLICANT_ANSWERS (+3) |

## Ready to propose

### pr:101 · Dispatch

- Dispatch: a backup cleaner is proposed first, and waits for approval

- Private references: 1111111111
- Merged by 2030-01-01. That is not the day it became available.
- For: people using Selestial. Changes something people using Selestial can meet.
- Evidence: Set a backup on a production test company and saw the proposal wait in Approvals
- Available on 2030-01-09 to Owners and Managers, on Launch, Operate and Expand
- Files: convex/dispatch.ts, src/components/app/dispatch-view.tsx

## Entries to write

A frame for each, for convex/lib/docs/changelog.ts. Write the title and body for the person doing the work, then have them reviewed. Nothing adds them for you.

```ts
{ id: "2030-01-09-choose-who-dispatch-asks-first", date: "2030-01-09", audience: "product", category: "", area: "", title: "", body: "", links: [] },
```

## Held

### pr:102 · Recruiter

- Recruiter: an applicant's answers in the order they gave them

- Private references: 2222222222
- Merged by 2030-01-02. That is not the day it became available.
- For: people using Selestial. Changes something people using Selestial can meet.
- Reads these settings, new or changed here: APPLICANT_ANSWERS
- Still to show:
  - that production has what it reads: APPLICANT_ANSWERS
  - that someone saw it working for a customer in production
  - who can use it: plan, role, and anything to connect or turn on first
  - the day it became available to them
- Files: src/components/app/recruiter/applicant.tsx

## Held earlier: look again

- pr:88: Texting: pictures in replies. Held 2030-01-02: Waiting for the carriers to approve it

## Left out

- pr:105: Tests: more booking cases. Tests, documentation or tooling, by its own title.
- pr:103: HQ: a wider contacts table. For Selestial staff, by its own title.
- pr:104: Booking: a new calendar. Taken back by 5555555555.
