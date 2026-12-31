# The audit log

Who changed what in a company, for its Owner: Settings › My account & security › Activity history › **Changes by people**.
By person (people who left included), by part of the business, by date, and as a CSV file.

Code: `convex/lib/audit/`, `convex/auditLog.ts`, `src/components/app/settings/audit-log.tsx`. Tests: `convex/auditLog.test.ts`.

## Why nothing gets past it

Every change a member makes, from a page or through Company Chat, passes one gate: `runAsMember` in
`convex/lib/builders.ts`. The line is written there, in the same transaction, not by each feature. So:

- a feature written tomorrow is in it without anyone remembering;
- a change that is refused, or fails halfway, leaves no line, because nothing happened;
- a support session's changes are in it too, as **Selestial Support**.

When the change also recorded activity (`recordEvent`), the line uses those words. Otherwise it says what kind of change it
was and in which part of the business. Left out are presses that change nothing: marking read, preparing an upload, asking
for a fresh look, typing a draft, talking to an agent (`countsAsChange` in `convex/lib/audit/places.ts`).

A new file with a change in it has to be given a part of the business, or a test fails.

## What it doesn't hold

- **What agents and outside services did by themselves.** That is the "Everything" side of the same page.
- **IP addresses and devices.** The Privacy notice says what is kept about how someone signs in, and this isn't in it. Adding
  them means changing that notice first.
- **Old and new values.** It says a client was updated, not what the phone number was before.
- **Anything before it started** (the page says when that was for each company). The activity history goes back further.
- **Reading.** Who looked at something isn't recorded, only who changed it. Taking a copy of this log, and exporting the
  company's data, are.

## How long, and who

As long as the company exists. Lines are never changed or deleted before that (a test checks that only one file writes them
and none edits them), and they go with the company's data when it is exported or deleted. Only the Owner can read them.
