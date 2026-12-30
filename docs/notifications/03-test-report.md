# Test report

**Result: the code passes on the hosted sandbox and in every check on this machine that has finished. One is still running: the
two-day run, repeated on the final code (section 4b). Section 4b is the front-to-end run on a real Convex backend; the rest is the
earlier in-memory work it adds to.**

Run on December 29 and 30, 2026. The earlier work ran on December 29 on one Linux machine with 4 cores and 15 GB: Node 22, Convex's in-memory test backend with the app's
own functions, mocked providers and Chromium 159. People, companies and numbers are made up. No message, charge or deployment left
the machine.

| Kind of result | Status |
|---|---|
| Local, simulated | Done; below |
| A real Convex backend on this machine, real pages, stand-ins for Telnyx and Resend | Done; section 4b |
| Hosted sandbox (`terrific-avocet-835`) | Done; section 4b. Texts went to the product's own mock and every email address was refused, so it says nothing about delivery |
| Provider sandbox (Telnyx, Resend, Gmail, HighLevel) | **Not run.** No provider was called |

## 1. Code tested

| | Revision |
|---|---|
| Where the work began | `311c134` |
| `main`, merged in four times | `4ecc44a7`, `431196b2`, `ff64e6b1`, then `a556237c` |
| **Tested**: this branch with all of it, and the fixes of section 3 | `5c5757ee` |
| **On the pull request**: that, and Payment Protection from `main` | `90970011`. GitHub's checks passed on it, with 25 browser journeys and 402 tests of both features run here. The load runs were not repeated. Only this report changes after it |

## 2. Commands and results

All on `5c5757ee` unless it says otherwise.

| Command | Exit | Result |
|---|---|---|
| `npm test`, before any change (`311c134`) | 0 | 8,927 passed, 28 skipped |
| `npm test` | 0 | **9,974 passed, 28 skipped, 0 failed** |
| `npx tsc --noEmit -p convex` | 0 | No errors |
| GitHub's checks on the pull request: lint, both typechecks, tests, build, browser interactions | – | All passed. "Backend journeys" was skipped, as on other recent pull requests |
| `tests/journey`: notices, live-jobs, booking, existing | 0 | 20 of 20 in a real browser |
| `tests/stress/notifications.stress.ts`, four full seeds | 0 | 4 of 4; section 4 |
| `convex/lib/notices/planNews.test.ts` | 0 | 4,000 random runs of plan changes, each checked against a plain calendar |
| `convex/noticesSmoke.test.ts` | 0 | 3 of 3. The hosted check itself, run against the local backend, and its refusals |
| `tests/stress`: booking and journey, the suites already here (`5d94d593`, the first merge) | 0 | 13 of 13 |
| `npm run build` with every key removed (`c5ac039d`, the second merge) | 0 | Built. It cannot deploy without a key |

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
| Review by another session | A plan paused, then resumed, ended or given another time before the first message went, sent both, contradicting each other |
| Fixing that | A visit moved, then cancelled, before the client heard of the move: the wrong day was called off, and they would have waited on the right one |
| Fixing that | Resuming a plan showed one first day and sent another |
| Real backend, real pages | A message from "Cedar Lane Cleaning" opened a page headed "Cedar Lane Holdings LLC", the account's legal name |
| Real backend, real pages | "On the way" could be turned on and never happen: the cleaner's page had its button only while a separate Dispatch question was on, which it isn't to begin with |
| Load on the hosted sandbox | A message could stop between being picked up and being sent, when two of a company's messages met on its one balance: 3 of 268 in one busy burst. A text was looked at again after five minutes; an email ended as "nobody knows whether it went". Any message a company is charged for, not only notices |
| The same load, with messages made to meet there | A message that had gone could stay "being sent", because writing that down was given up on after under a minute. An email stayed unknown for good. The provider's answer is now left with the scheduler until it is written |
| Random plan changes | In the fix itself, before it was kept: a day listed twice, and a skipped visit said to be back when a pause ended |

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
| Work, seconds | 686.3 | 743 | 726.2 | 650.6 |
| Drain, seconds | 0.5 | 0.4 | 0.5 | 0.4 |
| Decisions a second | 17.3 | 15.8 | 16.4 | 18.2 |
| A step, ms: p50 / p95 / p99 | 279 / 2242 / 10418 | 301 / 2576 / 10306 | 273 / 2277 / 11042 | 259 / 1886 / 9808 |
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
second with 200 visits, 14 to 18 with 1,000. Changes to
a whole plan are not in this run; `planNews.test.ts` checks those. Three things were not measured, because this backend can't show them: database reads,
write conflicts, and how many functions truly run at once. 50 at once is how many were started together. There is no "before" for
these figures: the decisions didn't exist.

Run it again: `NOTICE_SEEDS=1 npx vitest run --config tests/stress/notifications.config.ts` (`NOTICE_VISITS=10` for a minute's
run). A broken rule prints its seed, company, visit and script.

## 4b. Front to end on a real backend

`tests/backend/notices`. The in-memory tests can't show write conflicts, lost jobs, the one-second limit, the scheduler's own
timing, or whether a button is on the page at all. These run the whole product on a real Convex backend.

**`screens`: one company, in real browsers.** Five customers book on the website at the same moment. The Owner turns notices on in
Settings. Cleaners take visits from the texts they get. The office moves one visit and cancels another. A customer replies STOP, and
the office cancels hers. The backend is killed the day before. A cleaner says they are on the way, then late; the Owner and a
Manager press "Approve and send" twice each, on two devices, at once. The visit is worked through and closed. Then two nights with
reminders waiting: paused and resumed, and the deployment's switch turned off and on. All eight steps pass. Each person got each
message once, from the right company, and only by a way they had agreed to.

**`days`: two days for four companies** that share customers and cleaners, compared with the separate ledger (section 4).

| Seed 7919, before the last fix | |
|---|---|
| Visits, and buttons pressed | 64, and 719, of which 323 were repeats |
| Things owed, and messages planned | 242, and 374 |
| Taken by the stand-ins for Telnyx and Resend | 265 |
| Compared with the ledger | 261, all agree |
| Signed delivery reports | 1,331 |
| Connections dropped, and the backend killed while sending | 129, and once |
| Broken rules | 0 |

Seed 1 agreed with the ledger on all 276, and left three to-dos the model didn't expect. The provider's answer to three texts was lost,
and the test's clock went past the product's own ten-minute look at lost answers before it was due. The product then did what it
should: it asked a person. The clock now waits for that look. *Both seeds are being repeated on the final code, and this table is to be
replaced with theirs.*

**`moments` on the hosted sandbox.** Four made-up companies, 96 visits, 228 presses in the same instant: reminders, moves,
cancellations, a race of all three, STOP then a cancellation, on the way, late. The closing run, on `cc7d84d3`:

| | |
|---|---|
| Things owed to a customer | 96, each planned once |
| Texts taken by the product's mock | 138 |
| Emails | 58. 56 refused by the backend's guard, which lets no address through; 2 held |
| Said again by the backend's own round five minutes later | 0 |
| Broken rules | 0 |
| Models asked | 0 |
| Left behind | 0 rows. The switch is off again |

Nobody made up was put on the list of who may sign in there. The office's part went through the code behind its buttons, so **the
office's own screens were not checked on the sandbox**; `screens` checks them here. `MOVED_TO` was left alone, and the sandbox's web
address, which passes on what it doesn't know to production, was never asked anything. `noticesSmoke:run` therefore still refuses
there, as it is meant to.

**The same load, twice the size, again and again:** 192 visits and 456 presses each time, without the five-minute wait.

| Code | Runs | Result |
|---|---|---|
| Before either fix | 8 | 2 failed: one to three messages stayed "being sent" |
| With the first fix | 10 | 7 passed. 2 failed on the second defect. 1 broke the rule that no model is asked |
| With both, `cc7d84d3` | 5, three of them crowded | All passed |

- **Why so few failed at first.** Messages meet only on a company's balance, and most of these companies had none: only a real one
  has it from the start. They now do. "Crowded" writes that balance over and over while the messages go, so that they must meet.
- **The fixes at work**, in the sandbox's own log of the last five. It caught 2,242 sends. The database gave up on the cost of 35 of
  them, and all 35 went. Four used up every try at writing down that they had gone, and the scheduler finished all four. None stopped
  part way.
- **The model that was asked.** Dispatch looked into this test's cancelled visits by itself and made 91 requests. The sandbox's daily
  AI budget was already spent, so all were refused and nothing was charged. The test's companies now have every agent switched off.
- A run in which nobody could be reached used to pass. One, in Guam, whose numbers Selestial doesn't text yet, obeyed every rule and
  showed little. The test now fails unless more than half were reached.

**What it found** is in section 3: four defects, all fixed. It also met one `main` had just fixed (#589): four texts of 181 were lost
when their send job gave up on a write conflict.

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
| The office's screens on the hosted sandbox | It admits only its own people, and a made-up person wasn't added | Someone on its list opens Settings, Schedule and Live Jobs there |
| A real sign-in | Stood in for on this machine. Nothing in this work changes it | The same person signing in |
| Real Telnyx, Resend, Gmail and HighLevel behaviour | No provider was called | A provider test account and an approved test recipient |
| Real inboxes (Gmail, Outlook, dark mode, images off) | Rendered in Chromium only | A test send to each |
| Contractor payouts failing for real | Off everywhere. The notice was tested with made-up records | The payout work's own live checks |

## 8. Left over

- Nothing that waited was left at the end of any run that passed. The in-memory backends end with their tests. On the hosted sandbox
  every company the test made was removed, `main` was put back without the test's own code, and its settings are as they were.
- Many messages at once make a company's messages wait for each other, on its balance and on its sending limits. Every one still
  goes, later. Spreading them out would be a change of its own.
- What a provider already took can't be called back. If the news changes in that moment, the next message corrects it.
- A failed payment that Stripe reverses only in part is not noticed (`docs/finance/connect-pay.md`), so nobody is told.
