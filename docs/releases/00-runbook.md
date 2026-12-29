# Release notes: from a shipped change to the people it helps

One list of public notes, `convex/lib/docs/changelog.ts`, feeds four places: the weekly updates page
(`updates.selestial.io`), the changelog (`docs.selestial.io/changelog`), **What's new** in Help & Support, and the emails sent
from HQ. There is no second list. A note becomes public only through a normal reviewed release of this repository.

| Step | Where | Who | What it proves |
| --- | --- | --- | --- |
| Candidate | `npm run release:notes` | Anyone with the repository | It was merged. Nothing more. |
| Verified | The operator's evidence file, or an edition's staff-only evidence | Someone who saw it working in production | It is available, to whom, and since when |
| Approved | HQ › Release notes | Holds `releases.approve`, second factor in the last 10 minutes | These exact words may be published, or published and emailed |
| Published | The public page itself, read by the worker | Nobody: it is checked | The approved words are what visitors see |

A merge, a passing test, a build or a preview address moves nothing along this table.

## Every week

```sh
npm run release:notes                                          # since the last reviewed release, or the last 7 days
npm run release:notes -- --base <last reviewed> --target <live revision> --evidence .release-notes/evidence.json
```

1. **Draft.** The command reads git only: no network, no key. The report goes in `.release-notes/`, which git ignores. It
   groups commits by pull request, drops what was reverted, repeated, staff-only or test-only (listed at the end with the
   reason), and marks what may already be public as uncertain. In a cloud or CI checkout run `git fetch --unshallow` first;
   the report says so when history is cut short.
2. **Check that it is live.** For each item worth telling people about, find the release of the **site** (Vercel,
   Production, not rolled back) and of the **backend** (Convex, pushed after the site builds) that contain it. Check any
   setting, plan or connection it needs. Then use it in production as the person it is for. Write that down in
   `.release-notes/evidence.json`; the shape is in [evidence.example.json](evidence.example.json). Put no customer in it.
3. **Decide about the rest.** What isn't ready is held with a reason, and comes back in every later draft until decided:

   ```sh
   npm run release:notes -- decide --item pr:552 --as hold --because "Flag is off in production"
   npm run release:notes -- decide --item pr:553 --as skip --because "Nobody outside staff can see it"
   ```

4. **Write.** Give the report to Claude with [the instruction](claude-instruction.md) (it is at the end of every report), or
   write it yourself. The command never writes copy and never sends the source anywhere.
5. **Approve in HQ.** Release notes › New edition. Write the note, choose who it is for, add the evidence, preview it as
   different readers, then approve: **Publish only**, **Approve & send when live**, or **Approve & schedule**. An email always
   needs its own yes: approving a note for publication never sends one.
6. **Publish.** Copy the entry HQ shows into `convex/lib/docs/changelog.ts` in a pull request, exactly as approved. Review,
   merge and release as usual. HQ reads the public page every five minutes and carries on by itself once the words match.
7. **Record it**, and commit `docs/releases/ledger.json` with the review. Drafting never moves the baseline; this does:

   ```sh
   npm run release:notes -- decide --item pr:552 --as published --entry 2026-12-29-book-another-visit
   npm run release:notes -- baseline --set <revision that was live> --because "Read against production on 2026-12-29"
   ```

**Confirm it agrees.** Open the updates page and the changelog at the note's own link. In a company whose plan has it, open Help & Support ›
What's new. In HQ the edition says **Live on the changelog**. All three show the same title and words.

## What makes a note

`convex/lib/docs/releaseNotes.ts` holds the rules, checked by the tests and again by HQ before an approval:

- `id` never changes. It is the note's address, and how the workspace and email know who has had it.
- `date` is the calendar day it became available to the people it names. Notes of one day keep the order they are written in.
- `audience` is `product` or `developers`; API changes get a note of their own. `category`, `area` and `who` are optional, and
  older notes were not given any afterwards.
- Links are `doc:<guide id>` or a path on Selestial's own hosts. A guide that is withdrawn takes its link with it on the page.
- Pull requests, commits, settings, file names, addresses and phone numbers are refused.

**Limited releases are never announced**, publicly or by email (the Owner's decision, December 29, 2026): a beta, a pilot, or
anything switched on for some of the companies it names. Hold it until everyone it is for has it. HQ refuses to approve a
note that reads like one. Being on certain plans isn't limited: say which.

**Action required** is for something an owner has to check or do. Say what already applies or by when, what happens if they do
nothing, and where to go. Product news reaches only people who turned it on, so it can't be the only way an owner hears about
a change to their money or their customers: send a service notice too (below). Its steps are required.

**Before:** "Booking: a page that loses a piece of its code comes back by itself, and another visit starts fresh after Square"

**After:** "**Fixed · Book another visit after paying with Square.** After paying with Square, select Book another visit to start
a fresh booking. Before, the form could say your booking was open in another tab." (An example of the wording. It still needs
production evidence before it can be used.)

### Correcting or withdrawing a note

- **Wrong words:** change them in place in the changelog, keeping the `id`. Nobody sees it as new, and nobody is emailed again.
- **Shouldn't be public:** remove the entry in a release. An edition part way through stops by itself: at once if the backend
  released first, otherwise at the next reading of the page. Prefer correcting, so links people have keep working.
- **Already emailed and materially wrong:** write a new note that says so, as an announcement. The old email can't be recalled.

## The updates page

`updates.selestial.io` shows every product note, week by week: what someone has to do first, then new, improved and fixed. Each
week runs Monday to Sunday and has a page of its own, named by its Monday (`/2026-12-28`), so links never change. A week with
nothing in it isn't shown. Developer notes stay on the changelog.

It is made from the same list, so publishing a note puts it there. Nothing is written twice and nobody sends anything.

- **Steps.** Give a note `steps` whenever something moved, works differently or has to be done: where to go and what to press, in
  the words on the screen. Open the screen and follow them before you write them down. They show here, in What's new and in the
  email.
- **Major.** Mark a note `major: true` when it deserves an email of its own. HQ refuses to email anything else as product news.

**Its address needs no setting.** In production the site takes `updates.` in front of its own name for this page
(`src/lib/hosts.ts`), sends `/updates` on every other host there, and never shows another page of the site on it. The name has to
be on the Vercel project, with its DNS record; both were done on December 29, 2026. `UPDATES_ORIGIN` is only for using a different
name: set it last, on Vercel and Convex, once that name answers. The same name also sends Selestial's email, on records of their
own underneath, so neither gets in the other's way. On a preview the page stays at `/updates`.

## Who gets an email

There is no weekly email. The page is weekly; an email goes only for one of these, each approved on its own in HQ:

| | Major update | Service notice |
| --- | --- | --- |
| For | A change worth knowing about | Something an owner has to act on |
| Goes to | People who turned on **Product news**. It is off until they do | Everyone it affects, whether or not they want news |
| May hold | Notes marked `major` | **Action required** notes only. Never news, never anything to sell |
| From | The news address (`RELEASE_EMAIL_FROM`) | The address account notices come from (`NOTIFY_EMAIL_FROM`) |
| Unsubscribe | In every email | None: it is about their account |

A service notice must say what makes a company affected, and that is read from the company's own records as each email goes.
Someone who has dealt with it in the meantime gets nothing. Today there is one: a live form that books instantly, with no
payment chosen for something customers can see and book on it. Companies whose customers ask for a preferred time are left out,
because nothing is charged there. Add another in `convex/lib/releases/affected.ts`, with a test.

Only active members of companies are ever looked at. A company's clients, applicants and cleaners never are.

- Each note has a rule: roles, and any plan, a full plan, a plan with certain agents, or a plan with a certain feature.
  Someone on Recruiter hears about recruiting. Nobody is told about something their plan doesn't have.
- One person is one email, whatever number of companies they are in. It names none of them.
- Someone who gets only some of an edition's notes gets a subject, preheader and button made from those alone.
- Developer notes go to Owners with developer access who asked for them, in emails of their own.
- Left out: closed, suspended, locked and test companies, bounced and reported addresses, Growth's do-not-email list, and
  anyone who already had the note. All of it is read again for each address just before it goes.
- A service notice leaves out only bounced and reported addresses, closed and unpaid companies, and anyone it isn't true of.
- What one company's own activity causes (a failed payment, an approval) is not a release: that is an account notice
  ([notifications](../email/02-notifications.md)).

There is no Dispatch-only plan today; Recruiter is the only plan with one agent. HQ's "Dispatch only" reader is an example.

## Turning it on

It ships off. Nothing is sent until an admin does this. HQ › Release notes › News settings lists
what is missing and refuses to turn on before all of it passes.

1. In Resend, use a news address on a sending domain already verified for Selestial, apart from the one notices use. Turn on
   click tracking for it only if you want link counts.
2. On the Convex deployment set `RELEASE_EMAIL_FROM`, `DOCS_ORIGIN` and `RELEASE_EMAILS`. `RESEND_WEBHOOK_SECRET`,
   `ACTION_LINK_SECRET`, `APP_ORIGIN` and `SITE_ORIGIN` are used too, and are normally there already.
3. Make sure the Resend webhook sends delivered, bounced, complained, failed, suppressed and (if tracked) clicked events.
4. Admins hold `releases.edit` and `releases.approve`. An admin can grant either to a Support person in Admin console › Staff,
   with `growth.read`, which opens HQ. The Growth role can hold neither.
5. Open News settings. When every line passes, type SEND. That approves nothing by itself.
6. Send one real edition to a small audience you control, such as one internal company's Owner. Check the inbox, the
   unsubscribe link, the mail program's own button, and that HQ shows it delivered.

## Stopping

| To stop | Do this | Who |
| --- | --- | --- |
| Everything, now | HQ › Release notes › **Pause every update email** | `releases.edit` |
| One edition | Open it › **Pause**, or **Cancel the rest** (final) | `releases.edit` |
| Everything, without HQ | Unset `RELEASE_EMAILS` on the Convex deployment | Whoever manages it |

Each is read again before every single email. One already handed to Resend can't be called back. Going on again needs
`releases.approve`. An edition whose time passed while paused goes back for a new time and a new approval.

## When it went part way

Open the edition. **Accepted** means Resend took it; **Reported delivered** is Resend's own report.

- **Waiting to go:** still in line. Lift the pause, or wait: lost timers are found every five minutes.
- **Not confirmed:** the send got no answer. It was asked about once more under the same key, which makes Resend repeat its
  answer rather than the email. After that it is never sent again by itself. Look the address's time up in Resend's own log
  if it matters. Treat it as sent.
- **Failed:** refused, or still busy after four tries. Fix the cause and use a new edition: people who had the note are left
  out of it automatically.
- Never edit `releaseDeliveries` by hand to "retry". The row is what keeps someone from getting two.

Addresses are deleted from `releaseDeliveries` 180 days after an edition, and its counts go with them.

## Where it lives

| | |
| --- | --- |
| `convex/lib/docs/changelog.ts`, `releaseNotes.ts` | The public notes, and their rules |
| `src/app/(docs)/changelog`, `src/components/docs/changelog-list.tsx` | The page. `data-revision` on each note is the fingerprint HQ compares |
| `src/app/updates`, `src/components/updates`, `convex/lib/docs/weeks.ts` | The weekly updates page |
| `convex/releaseFeed.ts`, `src/components/app/help/whats-new.tsx` | What's new, and what each person has seen (`notificationPreferences.releaseNotesSeen`) |
| `convex/releases.ts`, `src/components/hq/releases` | HQ: drafting, approval, stopping, counts |
| `convex/releaseWorker.ts`, `convex/lib/releases` | Reading the page, listing, sending, reports. `affected.ts` says who a service notice is for |
| `scripts/release-notes.mjs` | The local draft |
| `samples/` | Made-up: a draft report, and one edition as a Dispatch-only and a full-platform reader get it |

Tests: `convex/releases.test.ts` (a stand-in clock, page and email service), `convex/releaseFeed.test.ts`,
`src/lib/docs/changelog.test.tsx`, `src/lib/docs/updates.test.tsx`, `scripts/release-notes.test.mjs`, and in a browser
`INTERACTION_ONLY='^releases' node tests/interaction/run.mjs`.

The backend can also gather a weekly digest and a monthly recap. Both are off, HQ and the notification settings don't offer
them, and nothing sends them: the updates page took their place on December 29, 2026.

Every approval, pause, cancellation and settings change is in HQ's audit log (`growthAudit`, kinds `release_…`), with who, the
revision, how many people, the time, the audience and the fingerprint.
