# 14 · Evidence for the AI limit

Run December 30 and 31, 2026, on one 4-core machine. Companies are made up, AI providers are stand-ins, Autumn and Stripe are fakes, and
nothing was sent to anyone. The few real requests are under "Real requests" and cost $0.50 of the $10 approved. None of this proves
what a real provider will bill.

## Results

| Check | Result |
| --- | --- |
| Unit and server tests (`vitest run`, four parts), with main of December 31 merged | 11,078 tests: 11,046 passed, 3 failed and were fixed, 29 skipped |
| of which, written for this work | 145 in nine files |
| Browser journeys (11 of the 22 suites) | 52 passed, 0 failed |
| Type check, app and backend | clean |
| Lint (`--max-warnings 50`) | 0 errors, 48 warnings |
| Production build, as CI runs it, and its smoke check | built; 67 of 67 |
| Contention on a real local Convex backend | every spending check passed |

The three were found by that run: two expected numbers from before main changed (Operate $299, and how many files the generated list
may name), and one real fault, below. They pass now, and CI runs the whole suite again on the final commit.

The skipped tests were skipped before this work too. Most are evaluations that call real models and need a key and approval.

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
- Main gave Company Chat many more tools. They made every message to another maker's model longer than the 200,000 bytes its price covered, so each
  would have been refused. The dearer price past 272,000 tokens (GPT) is recorded now, and long requests are allowed at it.

## Real requests, December 31, 2026

Made-up prompts only, with the development keys, which are the same as production's.

| Request | Billed | What it showed |
| --- | --- | --- |
| One picture, 1024 × 1024, high (OpenAI) | $0.0528 | 1,756 output tokens, exactly the published figure. $0.21 would have been set aside |
| One edit of it, low (OpenAI) | $0.0330 | The source picture counted 1,024 tokens. No figure for that is published |
| One web lookup (Grok), 4 turns allowed, one search at a time | $0.0870 | 4 searches |
| One lookup of X through the web (Grok), the same limits | $0.1460 | **7 searches**, nothing found. So its limits don't hold, and it isn't used for research |
| The quality check below, until OpenRouter's credit ran out | $0.18 | Not enough runs to judge |

**Couldn't be tried:** clips and watching a video (the Google account has no credit), and Claude's web search (Anthropic can't be reached
from the build environment). Their limits come from the providers' pages. The first real ones will show in Platform economics with
what was set aside and what was billed.

## Quality before and after

**Not measured.** The four passes that would decide on the cheaper model for routine agent runs were started on December 31, 2026
and stopped when OpenRouter's credit ran out. So every routing change stays off in production. With the room used, incoming customer
messages, booking, offers, reminders and records follow the same rules as before AI was added, and their existing tests pass. The
$40.81 for an ordinary Operate month needs those changes on: with today's routing it is $105, and the limit lets 75% of the work through.
