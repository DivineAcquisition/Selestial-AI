# Failures: one vocabulary, reported rather than thrown away

Added December 13, 2026 (Batches 04, 05 and 08; audit finding 07).

## The kinds

`convex/lib/failures.ts` is shared by the browser and the server. A failure is described by its **kind**, never
by its words: an exception's message can hold a person's data, a provider's answer or a stack trace.

| Kind | Comes from | Retry | What the person sees |
|---|---|---|---|
| `network` | The request never reached Selestial (offline, a dropped socket) | Now, if the request is safe to repeat | "Selestial couldn't be reached…" |
| `signed_out` | The session ended | Never: sign in again (`gate.tsx`) | The sign-in recovery card |
| `not_allowed` | `userError(…, "not_allowed")` | Never | The refusal's own words |
| `not_found` | `not_found`, `gone` | Never | "This item is unavailable…" |
| `invalid` | `invalid` | Never: change the input | The refusal's own words |
| `limit` | `limit` | Later | The refusal's own words |
| `plan` | `plan`, `billing_locked` | Never: change the plan | The refusal's own words |
| `conflict` | `conflict` | Never: review both versions | The screen's conflict view |
| `server` | Convex's uncaught "Server Error" | Later | "We couldn't confirm the result…" |
| `unknown` | Anything else | Never | "We couldn't confirm the result…" |

The browser reads the kind with `failureKind(error)` in `src/lib/app/request-error.ts`. It uses the server's code
first; words are used only to recognize a lost connection or Convex's own "Server Error". When a retry happens
is decided by the shared policy (`02-retry-policy.md`), and only for requests that are safe to repeat or that
carry an idempotency key.

## Background failures are reported, not discarded

Before this change, about 60 calls in the app ended in `.catch(() => undefined)`, so a failing read marker, refresh
or tracking call vanished without trace. Now:

- **Work the person needs to know about is shown.** Examples:
  - Inbox keyboard shortcuts (E, S) say "Not marked done" or "Not snoozed".
  - A failed billing workspace refresh says the details may be a few minutes old and offers "Try again".
- **Work in the background uses `quietly(work, "area.name")`** (`src/lib/app/report-failure.ts`). If it fails
  with a watched kind (`server`, `unknown`, `network`), the screen reports the kind, the area and the route
  to `clientFailures.report`.
  - One report per failure per tab every 5 minutes.
  - At most 20 a person every 10 minutes; past that, reports are dropped quietly.
  - A report that can't be sent is dropped. Reporting never becomes a failure of its own.
- **The `client_failures` check** (`docs/operations/02-incidents.md`) opens an incident when the same failure
  reaches 3 or more people (or, for a lost connection, 3 or more companies) within 30 minutes, and after a single
  report where it stops the person (`BLOCKING_AREAS`). It closes as “No further reports” 30 minutes after the last
  one, which is not proof of a fix.
- **Setup** reports a failed save (`setup.save`) and a failed button (`setup.action`) as well as showing them, with
  “Tell Selestial” beside the message. It opens a support request, or, before the company has a plan (when requests
  aren't open yet), gives a reference to quote by email.

What a report holds:

- the kind;
- the area;
- the route with every identifier replaced (`/app/customers/:id`), with no query string or fragment;
- the refusal's code;
- the person and company as one-way hashes, for counting.

It never holds the error's words, a record id, a token or message text. Reports are kept for 7 days in
`opsSignals`.

## Links sent to customers and cleaners

Added January 1, 2027. On `/c/quote`, `/c/pay`, `/c/sign` and `/c/portal`, a watched failure is reported to error tracking
with `reportLinkFailure` (docs/operations/14-error-tracking.md), and the person is told:

- **The page breaks:** "This page didn’t load", with Retry (`src/app/c/error.tsx`).
- **It never answers:** after 8 seconds, "We couldn’t load your quote" (or what it is), with Retry.
- **A press fails:** the words are beside it and the same button works again. They say to look at the page first, because the
  request may have gone through.
- **Stripe's card form doesn't load:** "Nothing was charged", with Retry.

`tests/backend/customer-links.mjs` breaks each one on a throwaway Convex deployment.

## What a press must do

Added January 1, 2027. A press works, or says it didn't where it was pressed.

- **`useRun()`** runs it, and **`<FormError message={error} onRetry={again} />`** says what went wrong. A form has its own
  button to press again, so it needs no `onRetry`. `useRun({ repeatable: true })` is for work that is the same done twice; anything
  that moves money or sends a message leaves it out, so an unclear result still says to look first.
- **Something a page does when it opens, and then waits for** (services copied from Settings, the first application form, the
  client list), shows `<LoadProblem>` with Retry when it fails, never a skeleton or "now" for good.
- **A section beside others** whose read fails says so in its own place, with Retry (`Section` in `buildings/site.tsx`). Only a
  read the person's access refuses leaves its space empty.
- **`quietly()`** is only for work nobody asked for.

The lint rule `selestial/no-silent-failure` (`tools/eslint/no-silent-failure.mjs`) refuses the rest in `src/`: `quietly()` from a
press, a mutation whose promise nobody reads, an empty catch, and `useRun()` without its `error`. Where silence is right, the
reason is written at that line. `tests/journey/failed-press.journey.ts` makes presses fail on a computer and a phone, and
presses Retry.

### What was left as it was, and why

| Where | Why it stays silent |
|---|---|
| Public link pages (`sign-page`, `proposal-page`, `pay-page`), cleaner training | "Opened" and "viewed" markers on pages without a workspace; nobody to report as |
| `navigator.share`, `exitFullscreen`, `video.play` | The browser refuses these when the person cancels; not a failure |
| `response.json().catch(() => null)`, `file.text()`, the QR code | The null is handled right after, as "unreadable" |
| `recordToken`, the password policy fetch | Handled as "not available" by the caller |
| Removing the previous email address after a change | The new address is confirmed and already primary when this runs. If removing the old one fails, it stays on the account, unused |
| Opening an applicant's file | Handled: a failure shows "This file can't be opened right now…" |
| Staff growth inbox read marker | A staff screen, outside any workspace |
| Marketing chat choices | The error is already shown; the catch only stops a duplicate unhandled rejection |
| `useReportFailure` itself | See above |

## Not done yet

- A report from most pages outside a workspace. Creating a company (signed in) and the public booking, agreement,
  application and text sign-up forms (through Selestial's own web server, which holds `PUBLIC_FORM_SECRET`) do
  report since December 27, 2026. Quote, pay, sign and portal links report to error
  tracking only, once it is switched on. They are not in Selestial's own count above, so they don't open an incident: no
  open endpoint was added for them. Sign-in itself still doesn't report.
- Server-side severity on `userError`. Severity is set per kind in `FAILURE_RULES`, not per call.
