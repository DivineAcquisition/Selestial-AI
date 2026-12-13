# Follow up a sent quote

Sales' first Selestial workflow: **Sales › Playbook › Workflows › Follow up a sent quote**. Built end to end (saved
settings, Test run, owner review and publish, revisions, live behaviour, browser check), and it runs for a company
only once Selestial staff switch Workflows on for that company, as with [the callout workflow](03-callout-cover.md).

## What the owner gets

> For residential quotes, follow up the next business day, then once more after three days. Stop when they reply or
> book.

| Setting | Where it is stored | What it changes |
| --- | --- | --- |
| Which quotes (homes, short-term rentals, commercial spaces; at least one) | `companies.quoteRule.kinds` | Quotes for other kinds of work keep the Playbook's quote timing (Follow-ups) |
| Reminders (0 to 4; each a wait in hours 1–336, days 1–30 or business days 1–10) | `companies.quoteRule.steps` | When each reminder goes, counted from the message before it |
| Reminder wording (standard, the owner's exact words, a template AI personalizes, or words AI writes from instructions) | `companies.quoteRule.message` (absent: standard) | What each reminder says; the price, service and date are always the quote's own. See [the communication designer](06-communication-designer.md) |

A *business day* is a weekday on which the company lists operating hours (Business & hours), or Monday to Friday
when it lists none; a business-day reminder goes when the company opens, or at 9:00 AM. *Days* keep the clock time,
on the company's clock, across daylight saving. Quiet hours are applied afterwards, as for every Sales reminder.

Always, whatever is set: Sales stops the moment the customer replies, accepts, books, declines or opts out, or a
person takes over; it never reminds about a revised, withdrawn or expired quote; it follows up on the channel the
customer used; it sends each reminder once even if its wake-up repeats; after the last reminder it comes to a person.

## It is not a second engine

Publishing writes one setting Sales already reads. `lib/sales/agentFollowUps.ts#planFollowUp` stays the one planner:
for a quote reminder it asks `quoteRuleUsed` (the pinned rule, or the published rule for the opportunity's kind of
work) and computes the due time with `lib/sales/quoteRule.ts#stepDueAt`. `salesFollowUps.due` and
`lib/sales/actions.ts#sendAction` check and send exactly as before; a reply, booking or takeover stops the pending
reminder through Sales' own checks.

**Pinning.** Each reminder row keeps the rule it was planned under (`salesFollowUps.rule`: revision, steps and wording),
and the next reminder in the sequence is planned with the same pin. A revision published later changes quotes sent
from then on. Switching Workflows off stops the rule at once: the next reminder Sales plans follows the Playbook, and
a reminder already planned goes in Sales' standard words.

**The Playbook says so.** While a rule is in force, Follow-ups shows "Quotes for homes follow your published workflow
(revision N): …" over the quote sequence (`salesInquiries.playbook.quoteRule`), with a link to Workflows.

The ownership of every step is in `convex/lib/workflows/catalog.ts#QUOTE_CONTRACT`, checked by `catalog.test.ts`.

## Draft, test, review, publish

`convex/workflowsSales.ts` uses the shared store (`convex/lib/workflows/store.ts`, also used by Dispatch and
Recruiter): `quoteFollowUp` (query), `saveDraft`, `discardDraft`, `keepDraftOnLive`, `restoreRevision`, `testRun`
(Owner or Manager) and `publish` (Owner only). Publishing needs Workflows on, the reviewed draft version, a draft
that isn't stale, a passing Test run of that exact version and a real change. Every plan with Sales may use it
(the owner's decision: built-in templates on every plan with the agent).

## Test run

`lib/workflows/quoteSim.ts` walks a fictional quote on a virtual clock with `stepDueAt`, the company's quiet hours,
Sales' own reminder wording and segment counting. It reads and writes no record and sends, schedules or charges
nothing; links show as `[secure link]`. Cases: Dana never answers (quote Friday 4 PM), Dana replies on Saturday,
Dana books on Sunday, STOP after the first reminder, you answer Dana yourself, a quote open for 2 days, a quote sent
at 10:45 PM inside quiet hours, an office quote (another kind of work), and a wake-up that fires twice.

`convex/workflowsQuoteFollowUp.test.ts` runs the brief's sentence through Sales' real functions: a Friday 4 PM quote
gets its first reminder Monday at 9 AM and its second Thursday at 9 AM, the sequence keeps revision 1 after revision
2 is published, the wake-up firing twice sends once, and then it comes to a person. A Saturday reply stops the
reminder pending for Monday (nothing is sent); the simulator tells the same story in both cases.

## Data

| Table / field | Purpose | Export | Deletion |
| --- | --- | --- | --- |
| `companies.quoteRule` | The published rule | with the company | cleared on the tombstone |
| `salesFollowUps.rule` | The rule a reminder was planned under | with the opportunity | with the opportunity |
| `workflowDrafts`, `workflowRevisions`, `workflowTestRuns` | Shared with every workflow (key `sales.quote_follow_up`) | yes | yes |

All fields are optional; no migration runs.

## Known limits

- Kinds of work come from the opportunity Sales classified; an opportunity with no kind follows the Playbook.
- Wording covers the quote reminder only; Sales' other messages keep their own words (Voice & answers). AI writing
  costs 1 credit per reminder AI writes, on rate card `2026-12w` once a deployment puts it in force ([06](06-communication-designer.md)).

## Tests

`convex/workflowsQuoteFollowUp.test.ts` (9, 5 of them for the wording), `convex/lib/workflows/quoteSim.test.ts` (10),
`convex/lib/workflows/catalog.test.ts`, `src/lib/app/quote-flow.test.ts` (3), and the browser check *sales
Workflows* in `tests/interaction/run.mjs`.
