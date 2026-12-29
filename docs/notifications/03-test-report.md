# Test report

**Result: every check that could run here passes. The hosted sandbox was not used, so nothing here is a hosted result.**

Run on December 29, 2026, on one Linux machine with 4 cores and 15 GB: Node 22, Convex's in-memory test backend with the app's
own functions, mocked providers and Chromium 159. People, companies and numbers are made up. No message, charge or deployment left
the machine.

| Kind of result | Status |
|---|---|
| Local, simulated | Done; below |
| Hosted sandbox | **Not run**; see "Not verified" |
| Provider sandbox (Telnyx, Resend, Gmail, HighLevel) | **Not run.** No provider was called |

## 1. Code tested

| | Revision |
|---|---|
| Where the work began | `311c134` |
| `main`, merged in twice | `4ecc44a7`, then `431196b2` |
| **A**: the first merge | `5d94d593` |
| **B**: the second merge, which adds three small pull requests (contractor pay, the updates page, open quotes) | `c5ac039d`. After it: documents, an unused import removed, and the changed-address check below with its test. The notice, messaging and dispatch suites, the backend typecheck and a load run of 200 visits pass with them; the pull request's CI runs everything on its head |

## 2. Commands and results

| Command | On | Exit | Result |
|---|---|---|---|
| `npm run typecheck` (site and backend) | A, B | 0 | No errors |
| `npx tsc --noEmit -p convex` | A, B | 0 | No errors |
| `npx eslint --max-warnings 50`, as CI runs it | A | 0 | 0 errors, 47 warnings. One was in a file this changes, an unused import, since removed. The other 46 are older |
| `npm test`, before any change | `311c134` | 0 | 8,927 passed, 28 skipped |
| `npm test` | A | 1 | 9,688 passed, 28 skipped, **1 failed**: `docs/reliability/40-coverage.md`, a generated list, hadn't been made again |
| `npm test`, that list made again | B | 0 | **9,707 passed, 28 skipped, 0 failed** |
| `npm run build`, with every key removed from its environment | A, B | 0 | Built. It cannot deploy without a key |
| `tests/journey`: notices, live-jobs | A | 0 | 15 of 15 in a real browser |
| `tests/journey`: booking, existing | A | 0 | 5 of 5 |
| `tests/stress/notifications.stress.ts`, four full seeds | A | 0 | 4 of 4; section 4 |
| The same, a fifth seed (424242) with 200 visits | B | 0 | Passed |
| `tests/stress`: booking and journey, the suites already here | A | 0 | 13 of 13 |
| `convex/noticesSmoke.test.ts` | A, B | 0 | 3 of 3. The hosted check itself, run against the local backend, and its refusals |

The 28 skipped tests were skipped before this work too. The groups the brief names (email, booking, workflows, dispatch, messaging)
are all inside `npm test`.

**Failures that were not the code.** Running two browsers beside two load runs and lint, two journeys timed out on their first
page. Alone they pass, as the same file does on `main`. In an earlier full run `convex/creativeSets.test.ts` failed once and has
passed every time since: it forbids "gpt" anywhere in a page that holds random file hashes. This doesn't touch either.

## 3. Defects shown first, then fixed

`convex/noticeDefects.test.ts` has 14 checks. On `311c134`, 13 failed. On today's `main`, 11 fail, one of them only for its
wording. Here all 14 pass.

| Defect | Now |
|---|---|
| Cleaners taken off by a Sales plan's pause, change, skip or end were never told | One text for all the dates |
| "Tell the office" decided whether the customer heard, and told the office nothing | Two switches |
| A second booking email broke the link in the first | Each has its own |
| Moving a visit from Jobs said nothing about the client | The same preview as Calendar |
| A cleaner was told an offer was withdrawn that they had never received | Nothing is sent |
| A late cleaner's draft stayed after they arrived or left (`main` fixed this too) | Closed, or turned into the next thing to say |

**Found by this work's own checks, fixed, each with a test**

| Found by | Defect |
|---|---|
| Load run | A draft nobody approved stayed "waiting" after the arrival time in it had passed |
| Load run | A second move left the first one's to-do open, about a time that no longer existed |
| Load run | Moved twice before anything was sent, the client was told it moved from a time they had never heard |
| Load run | Moved and put back, when nobody knows if the first text arrived, would have said nothing |
| Sample comparison | The company's own email address showed the legal account name to customers |
| Browser | Cancelling lost its result when the visit closed behind it |
| Browser | A late cleaner's delay gave two different drafts, one of them naming the cleaner to the client |
| Full suite | The Retention playbook page broke on a version saved before a new choice existed |
| Reading the merge | A client given an arrival time was never put right when that cleaner then came off |
| Review after the merge | An email notice, or one to a cleaner, still waiting when the address changed went to the old address, private link and all |

## 4. Load

Ten companies in five time zones, two branches each, 1,000 visits on one day, single cleaners and crews, and similar
names. Every customer's phone and email is also a customer's of a second company, so a message under the wrong name would show. Every run mixes moves, cancellations, delays, approvals, STOPs,
repeated submissions, replayed and late delivery reports, an outage, and workers lost between a provider accepting and
Selestial writing it down. What each person should have got is worked out separately, in `notificationsModel.ts`, without the
product's own code.

| | Seed 1 (fixed order) | Seed 7919 | Seed 104729 | Seed 1299709 |
|---|---|---|---|---|
| Visits | 1,000 | 1,000 | 1,000 | 1,000 |
| Notice decisions | 11,864 | 11,737 | 11,909 | 11,823 |
| Things owed to a person | 4,285 | 4,180 | 4,228 | 4,227 |
| Messages planned | 5,591 | 5,467 | 5,675 | 5,510 |
| Taken by the mock providers | 3,716 | 4,106 | 4,164 | 4,053 |
| Compared with the independent ledger | 4,361 | 4,352 | 4,398 | 4,388 |
| Repeated submissions | 5,274 | 5,238 | 5,265 | 5,265 |
| Delivery reports replayed | 2,583 | 1,485 | 1,440 | 1,548 |
| Most at once | 50 | 50 | 50 | 50 |
| Workers lost after a provider accepted | 389 | 248 | 192 | 176 |
| Left blocked, failed or unknown | 600 | 330 | 319 | 353 |
| Retried in the outage | 3 | 2 | 4 | 3 |
| Dropped for newer news in the outage | 2 | 3 | 0 | 4 |
| Work, seconds | 691 | 710.9 | 841.9 | 792.9 |
| Drain, seconds | 0.5 | 0.7 | 0.7 | 0.6 |
| Decisions a second | 17.2 | 16.5 | 14.1 | 14.9 |
| A step, ms: p50 / p95 / p99 | 275 / 2225 / 10536 | 283 / 2452 / 9997 | 314 / 2411 / 12558 | 312 / 2268 / 11903 |
| Backlog cleared after the outage, simulated minutes | 1.6 | 1.6 | 2.2 | 1.7 |
| **Broken rules, all 14 kinds** | **0** | **0** | **0** | **0** |

**Left blocked, failed or unknown** is mostly by design: some made-up phones never work, some replied STOP, and some workers were
lost. A reminder that fails that way leaves no to-do; a move, a cancellation or a delay always does.

**Rules checked, none broken in any run:** the ledger agrees; nobody told twice; nothing under another company's name or to its
customer; nothing after STOP; no old time after a move; nothing after a cancellation but the cancellation; no late message once
they arrived; quiet hours; no address, code, pay, note or cleaner's name; nothing left stuck; the right to-dos; every
move, cancellation and delay that couldn't be told has a to-do; one row for each thing owed; each displaced cleaner told.

**Read the timings with care.** The clock is simulated and the providers are mocks, so queue lag and backlog say nothing about real
providers. Step times are the in-memory test database's, which reads whole tables and so slows as they fill: 76 decisions a
second with 200 visits, 14 to 17 with 1,000. Three things were not measured, because this backend can't show them: database reads,
write conflicts, and how many functions truly run at once. 50 at once is how many were started together. There is no "before" for
these figures: the decisions didn't exist.

Run it again: `NOTICE_SEEDS=1 npx vitest run --config tests/stress/notifications.config.ts` (`NOTICE_VISITS=10` for a minute's
run). A broken rule prints its seed, company, visit and script.

## 5. Previews and what was sent

`convex/noticeSamples.test.ts` compares the preview with what the mock provider was handed, for two companies: Cedar Lane Cleaning,
and Harbor & Pine Home Care, whose account name is HPHC Holdings LLC. Subject, From, words, button, HTML and plain text match.
Each customer email has one button and one "Powered by Selestial"; no text has it. The samples are in `previews/`, with private
links replaced. Links were opened as the browser and the app's own functions would open them, never over the internet.

Screenshots are in `screens/`: Settings, a blocked notice, an overlap, the editor and its previews, a cancellation, a recurring
change on a desk and a phone, and Live Jobs with an approval, a partly told crew, and a client who can't be reached.

## 6. Migration and rollback, rehearsed locally

- `notices:migrateForms`: a dry run changes nothing, the first run writes what each form already does, the second changes nothing.
- `VISIT_NOTICES` removed with messages and timers waiting: automatic ones are refused, a person's own still go, delivery
  records stay, and putting it back replays nothing.
- Pause with messages waiting: they stop, and on resuming only what is still true goes.

## 7. Not verified

| What | Why | What would settle it |
|---|---|---|
| Anything on the hosted sandbox (`terrific-avocet-835`) | It holds other work's code and settings, and `MOVED_TO` sends its public pages on to production. Deploying this branch would have replaced that work. Only its settings' names and function list were read | Agree a time with whoever uses it, unset `MOVED_TO`, confirm it has no allowed hosts or test recipients, deploy this branch, then `npx convex run noticesSmoke:run` |
| Real Telnyx, Resend, Gmail and HighLevel behaviour | No provider was called | A provider test account and an approved test recipient |
| Real inboxes (Gmail, Outlook, dark mode, images off) | Rendered in Chromium only | A test send to each |
| Convex's own limits under this load | See section 4 | A load run on a deployment of its own |
| Contractor payouts failing for real | Off everywhere. The notice was tested with made-up records | The payout work's own live checks |

## 8. Left over

- Nothing that waited was left at the end of any run. The in-memory backends end with their tests. Nothing was written to a hosted
  deployment, so there is nothing to clean up.
- What a provider already took can't be called back. If the news changes in that moment, the next message corrects it.
- A failed payment that Stripe reverses only in part is not noticed (`docs/finance/connect-pay.md`), so nobody is told.
