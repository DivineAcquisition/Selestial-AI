# 14 · Evidence for the AI limit

Run December 30, 2026 in an isolated worktree, on one 4-core machine. Companies are made up, AI providers are stand-ins, Autumn and
Stripe are fakes. **No real provider was called, nothing was charged, and nothing was sent to anyone.** None of this proves what a
real provider will bill.

## Results

| Check | Result |
| --- | --- |
| Unit and server tests (`vitest run`, four parts) | 10,786 tests: 10,758 passed, 0 failed, 28 skipped |
| of which, written for this work | 145 in nine files |
| Browser journeys (11 of the 22 suites) | 52 passed, 0 failed |
| Type check, app and backend | clean |
| Lint (`--max-warnings 50`) | 0 errors, 48 warnings |
| Production build, as CI runs it, and its smoke check | built; 67 of 67 |
| Contention on a real local Convex backend | every spending check passed |

After the full run, three small edits were made to satisfy lint and to tighten the contention script. The types, the 111 ledger
tests, the build and the journeys were run again after them; the other tests weren't.

The 28 skipped were skipped before this work too. Nineteen are evaluations that call real models and need a key and approval.

**Not run**: eleven journey suites (`all-eight`, `checklists`, `creative-sets`, `go-live`, `launch`, `live-jobs`, `protection`,
`public-pages`, `recruiter-pages`, `responsive`, `screening`), the backend journeys that need Clerk's test keys, the stress
suites, and any evaluation on a real model.

## Contention, on a real Convex backend

`tests/ceiling/contention.mjs`, against Convex's own open-source backend with this code deployed. Four worker processes use the
product's own ledger and Claude client. The stand-in provider keeps its own bill and a list of every request it received.

| Scenario | Result |
| --- | --- |
| $0.10 of room left, 100 different calls of up to $0.03 at once | exactly 3 sent, 97 refused. $44.99 of $45.00 |
| The same with the limit set to $50 for the test, $49.90 used (an earlier build the same day) | exactly 3 sent, 97 refused. $49.99 of $50.00 |
| 3 pieces of work, each asked for 20 times at once | 3 sent, 57 refused as repeats |
| One millionth of a dollar more than is left | refused 20 of 20 |
| Exactly what is left | sent once, then refused 19 times |
| 25 companies, 2 calls each at once, 400 calls | all 400 finished; half within 2.2 s, 95% within 3.0 s, on this machine |
| 25 companies, 100 calls each, about 500 at once, a tenth each billed then lost, billed then failed, billed without saying, or turned away | no company over its limit after any wave. 2,047 requests reached the provider and all 2,047 had been allowed, once each |

**What it cost in completed work.** In that last run 1,433 of 2,500 calls finished. 441 didn't fit in what was left, which is the point.
361 gave up waiting for room other calls were holding. 123 gave up because this machine's database couldn't keep up, and weren't
sent. The rest are failures the test put in. So under a crush the limit holds and some work is refused that could have run. One
company making twenty calls in the same second is far from normal use; two at a time all finish.

The first run of this scenario failed badly: 6 calls of 2,500 finished. The Claude client's own time limit was running while the ledger was
being asked. That is fixed and has its own tests.

## Failures put in on purpose

Lost answers, half answers, broken streams, 429, 500 and 529, a worker that dies after sending, the ledger unreachable, a bill
higher than was allowed, a cost reported twice, late or out of order, a price out of date, an unknown model, an unknown field in a
request, two workspaces of one owner, midnight on the last day of a month, a trial that becomes a paid plan, an upgrade, a
cancellation, a restart, credits bought when the room is used, and a month that had spending before the limit began.

Failed payments, annual renewals, a checkout opened twice and an early price running out are covered by the existing billing tests, which
pass. None was written again with the ledger in view: nothing in billing can write to it.

## Faults found and fixed on the way

- The first picture, clip or research of a month counted itself as earlier work of unknown cost and held the whole company.
- Selestial's own video renderer has no price on record, which would have held every company that made an ad.
- Someone attaching a PDF or a picture while using another maker's model would have been refused. Claude answers now, and says so.
- The contention script had a check that could never fail. It is a real one now.

## Quality before and after

**Not measured on real models**, because that spends money and wasn't approved. What was checked: with the room used, incoming
customer messages, booking, offers, reminders and records follow the same rules as before AI was added, and their existing tests
pass. The efficiency changes behind the $42.50 figure are simulated, and one of them failed a case of its evaluation in December.
