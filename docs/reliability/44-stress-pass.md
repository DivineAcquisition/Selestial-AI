# Platform-wide reliability and stress pass, December 29, 2026

What was tested, what broke, what was repaired, and what only Malik or a live provider can settle. Earlier reports are
kept as they were and are linked where they still hold: `00-tracker.md`, `41-end-to-end-reliability.md`,
`42-owner-report.md`, `43-first-trial.md`, `../platform-review/`.

- **Starting point:** commit `e770275` (the brief's `a1d49f8` is an ancestor). Work: branch `claude/sleepy-meitner-mnrtzz`, pull request #569.
- **After the pass:** `main` had moved on by 32 commits (to `5ddc38f`), some repairing the same things. They were merged by hand, and
  section 1 says what was run again on the result. Then `main` gained #568 (Team Pay limits) and #570 (Pipeline). #568 covers more
  than this pass did in the same two Team Pay files, so its version was kept; the tests around both were run again.
- **Where it ran:** one container, 4 cores, 15 GB, Node 22, Vitest 4 with `convex-test` (Convex's functions in memory), Chromium.
  Every run had an empty environment, no keys, no proxy and a network namespace with loopback only.
- **What was touched outside:** nothing was changed. No provider, Convex deployment or live setting was contacted, and nothing was
  pushed during the pass; the pull request came afterwards, when Malik asked for it. Two things were only asked: a public image registry for Convex's local backend (refused), and GitHub whether this branch
  exists there.
- **What this can't prove:** real Stripe, Square, Autumn, Clerk, Telnyx, Resend, Google, Jobber, HighLevel or Quo; Convex's own
  concurrency, limits and speed (its local backend image could not be downloaded here); browsers other than Chromium; phones.

## 1. Results by layer

| Layer | Original code | Final code |
|---|---|---|
| Unit and backend integration (`npm test`, 4 shards) | 8,684 passed, 28 skipped. 20 first failed on a time limit while the machine was overloaded, and passed when rerun | **8,999 passed, 0 failed, 28 skipped**, in 955 files |
| Proof every test file ran (`scripts/test-evidence.mjs`) | - | passed |
| Owner journeys in a browser (`tests/journey`) | 70 of 70 | 70 of 70 |
| Booking and paying in a browser (`tests/booking`) | 60 of 60 | 60 of 60 |
| Browser stress, default size (`tests/stress`) | 12 of 13 (a test fault, section 5) | 13 of 13 |
| Site build without a deploy, then `tests/e2e/smoke.mjs` | not run | built; 66 of 66 |
| Local interaction scripts; objectives scripts | not run | 150 of 150; 18 of 18 |
| Site types, backend types, lint | lint: 46 warnings | clean; clean; 0 errors, 46 warnings (the repo allows 50) |
| Live or paid checks (`tests/backend`, `tests/sandbox`, `tests/load`, real models) | not run | **not run**: they need authorization (section 7) |

**Again after merging `main`, with the automatic balance (section 6, decision 2):** 9,244 tests passed, 0 failed, 28 skipped, in 969
files. Four more were added for the balance, and GitHub's own checks (every test, types, lint, build, interactions) passed with them; Owner journeys 70 of 70; booking and paying 60 of 60;
browser stress 13 of 13, after one test that still pressed Request balance by hand was changed to expect it done. The ten-minute
load, the fuzz seeds and the double-size stress were not repeated on the merged code.

**Read by others before release (`d582f3c`):** one session read all changed product code, and a reviewer who hadn't seen this report
read the payment code and ran about 850 random runs against stand-ins. Neither found a blocker in the payment code. This pass had
made these worse, and each is repaired, all but the last with a test of its own:

- A quote for a fully booked team of 30 stopped the lead's page from opening (and, before this pass, the customer's quote): each of 56
  times read the whole team and two weeks again. A week is read once now (`crewBetween` in `convex/lib/sales/capacity.ts`); old and new
  answers were the same for 25 random fortnights, over 20,000 questions.
- A plan start could wait 4.5 hours when the Owner changed the card while Stripe's answer to the $1 check was lost.
- One automatic top-up that was never paid held back every later one, also once its invoice was voided.
- An unpaid automatic top-up, paid by the Owner at the moment billing was being read, could be followed at once by another: the read
  showed the old balance beside the paid invoice. Found on the second and third look. When the invoice was settled is kept now, and
  the next one waits a week from the first try and an hour from then.
- A dispute Stripe calls "prevented" read as money kept. Stripe says that too when it refunded the customer, so a refund is refused again.
- Handing messages back to a reconnected inbox read everything a company wrote in two weeks. It has an index of its own now.

"Not run" is not "passed". The 28 skipped tests are 19 that call a paid model, 3 dry runs over a customer's exported files,
5 recorders and 1 with no sample file.

## 2. Coverage

`node scripts/surface-inventory.mjs` counts every way in from the code itself: exported Convex functions by who may call
them, pages, site routes, backend addresses and scheduled jobs. A surface is "named" when any test file calls or names it.
That is a floor for what nobody tests, not proof that the rest is tested well.

| Surface | Total | Named by a test | Not named, before | Not named, now |
|---|---|---|---|---|
| Backend functions: company members | 1946 | 1703 | 260 | 243 |
| Backend functions: internal | 1374 | 392 | 991 | 982 |
| Backend functions: links and public pages | 211 | 196 | 34 | 15 |
| Backend functions: presenter and internal tools | 25 | 22 | 3 | 3 |
| Backend functions: signed in | 29 | 24 | 6 | 5 |
| Backend functions: staff | 398 | 325 | 73 | 73 |
| Pages | 362 | 264 | 100 | 98 |
| Site server routes | 14 | 13 | 1 | 1 |
| Scheduled jobs | 146 | 129 | 24 | 17 |

Webhook, sign-in-return and file addresses on the backend: 46. Test files read: 1149.

The unnamed ones are mostly helpers reached through a tested function, staff screens and marketing pages. The list is
printed by `--untested`. Of the actions an Owner can permit, 25 are named by no test (`node scripts/capability-evidence.mjs` lists
them): among them `retention.apply_plan_change`, `care.update_access` and `dispatch.jobber_assign_visit`. Those come next, then staff
billing adjustments and the remaining public pages.

## 3. Critical journeys

Evidence: **U** unit, **B** backend integration with stand-in providers, **W** browser with local stand-ins,
**F** full local stack. No journey reached F here, and nothing is verified against a live provider. Counts are tests on the final code; a test file is
counted once, under its main journey.

| ID | Journey | Actor and ways in | Must hold | Backend owner |
|---|---|---|---|---|
| R01 | Sign-up, sign-in, invitations, workspace | Owner, member; sign-up, invitation and return links | no loop, no second membership, right workspace | Clerk, `convex/companies.ts` |
| R02 | Setup and drafts | Owner; every setup entry, two tabs, offline | the last saved answer survives; an older tab never overwrites it | `convex/setup*.ts` |
| R03 | Trial, plans, credits, cancelling | Owner; pricing, setup, Plan & Usage | billing record, plan and what the screen says agree; nothing is bought twice | `convex/billing*.ts`, Autumn, Stripe |
| R04 | First workspace and first result | Owner; after checkout or a closed tab | one build; the first result opens | `convex/activation.ts`, `setup*.ts` |
| R05 | Settings, services, forms, permissions | Owner, manager | saved settings reach what uses them; a permission holds at every entry | `convex/settings*.ts`, `services.ts`, `bookingExperiences.ts` |
| R06 | Leads, quotes, proposals, plans | customer; text, form, referral. Owner by hand | one lead, answered or owned by a person; the quote is the invoice | `convex/salesAgent.ts`, `quotePage.ts`, `servicePlans.ts` |
| R07 | Booking and calendar | customer; booking page. Office; Sales | no crew sold twice; the money taken is in the books | `convex/bookingSessions.ts`, `bookings.ts` |
| R08 | Hiring to a ready cleaner | applicant; application, interview and offer links | one history; nobody is hired or made ready unapproved | `convex/recruiter*.ts` |
| R09 | Dispatch and the visit | cleaner; offer and visit links, My Work. Office; Dispatch | one accepted cleaner a place; reminders reach the right person once | `convex/dispatch*.ts`, `assignments.ts` |
| R10 | Inbox and Customer Care | client; text, email. Office; Inbox | right person, right sender, never twice, STOP kept | `convex/clientCare*.ts`, `messaging.ts` |
| R11 | Quality, complaints, Retention | client, manager, Owner | one case, one responsible person; no promotion over a complaint | `convex/quality*.ts`, `retention*.ts` |
| R12 | Invoices, refunds, crew pay, payouts | Owner; Revenue, Team Pay. customer; pay link | cents reconcile with the provider's record | `convex/finance*.ts`, `teamPay*.ts`, `partners.ts` |
| R13 | Marketing, ads, Prospector | Owner, Selestial staff | limits, unsubscribes and pauses hold; a preview spends nothing | `convex/marketing*.ts`, `prospector*.ts` |
| R14 | Agents, chat, approvals, workflows | Owner, manager; Company Chat, Home, Approvals | an approval does what it showed, once | `convex/agents/`, `approvals.ts`, `workflow*.ts` |
| R15 | Integrations, knowledge, documents | Owner; Integrations | connected means it reads, writes and recovers | `convex/google*.ts`, `knowledge*.ts` |
| R16 | Migration, Jobber, HighLevel | Owner; import | held imports contact nobody; opt-outs and history are kept | `convex/migration*.ts`, `jobber*.ts` |
| R17 | Home, reports, staff, closure | Owner, staff | numbers reconcile; failures are visible; a suspended company sends nothing | `convex/overview.ts`, `operations.ts` |
| R18 | Everything else | visitor, partner, staff | demo never reaches live work; public pages say what is on sale | several |

| ID | Evidence | Result | Tests, before and now | Open decision | Next proof |
|---|---|---|---|---|---|
| R01 | B, W | Passed in the tested environment; verification incomplete | 205 → 205 | - | sign up with Google and Apple on production |
| R02 | B, W | Passed in the tested environment; verification incomplete | 166 → 166 | - | two real devices |
| R03 | B, W | Passed in the tested environment; verification incomplete | 567 → 571 | Q7: a bank payment over 24 hours | one real trial, start to cancellation |
| R04 | B, W | Passed in the tested environment; verification incomplete | 143 → 163 | - | the same real trial |
| R05 | B, W | Passed in the tested environment; verification incomplete | 377 → 377 | - | - |
| R06 | B | Passed in the tested environment; verification incomplete | 313 → 318 | tax on commercial proposals | a real lead by text, answered and booked |
| R07 | B, W | Passed in the tested environment; verification incomplete | 472 → 532 | - | a test-mode Stripe and Square booking |
| R08 | B, W | Passed in the tested environment; verification incomplete | 475 → 487 | - | a real application on a phone |
| R09 | B, W | Passed in the tested environment; verification incomplete | 457 → 485 | Q9: a late replacement's clock | two cleaners on real phones for a day |
| R10 | B | Passed in the tested environment; verification incomplete | 758 → 788 | Q3: a bare yes | a real number, with STOP |
| R11 | B | Passed in the tested environment; verification incomplete | 211 → 227 | Q8: reviews during a complaint | - |
| R12 | B, W | Passed in the tested environment; verification incomplete | 261 → 292 | Q1, Q2, Q5, Q6, Q10 | a test-mode payment, refund, dispute and payout |
| R13 | B, W | Passed in the tested environment; verification incomplete | 1338 → 1346 | - | a paused test campaign at Google and Meta |
| R14 | B, W | Passed in the tested environment; verification incomplete | 965 → 986 | Q11 | one real model run per agent |
| R15 | B | Passed in the tested environment; verification incomplete | 444 → 453 | - | connect, expire, revoke, per provider |
| R16 | B | Passed in the tested environment; verification incomplete | 258 → 262 | - | an import from a real test account |
| R17 | B, W | Passed in the tested environment; verification incomplete | 362 → 418 | - | staff incident email delivered |
| R18 | B, W | Passed in the tested environment; verification incomplete | 912 → 923 | - | - |

One company was followed from trial to reports with the same records throughout, beside a second company that must not change:
`convex/reliabilityBusinessJourney.test.ts`. The one command for the local critical set is `npm run test:critical`
(`-- --quick` leaves out the browser journeys, `-- --stress` adds the stress suite).

## 4. Defects found and repaired

Each has a test that failed on the original code for the reason given, with these exceptions, changed because they share the cause but
not seen failing themselves: Square's half of the payment and refund repairs, the limits on paying back expenses, refunds during
company deletion, and the photo and file removals that shared the "already deleted" fault. The jobs stopped by one bad record were
tested by breaking a record on purpose. P0 is lost or duplicated money, access or data; P1 a material workflow failure; P2
recoverable. Likelihood is a separate judgment, not a measurement.

### Money customers pay a cleaning company

| Sev. | Likelihood | What happened | Commit | Test |
|---|---|---|---|---|
| P0 | low | A saved card Stripe had charged was shown as declined after a lost answer, and the office was told to send a pay link: the customer could pay twice | d41374e | bookingBalance |
| P0 | medium | Changing a plan whose first visit was already paid online made that visit again, and the saved card was charged twice | 8cca51b | reliabilityBooking |
| P1 | medium | A quote for a taxed service said "Total $185.00"; the invoice asked for $200.26 | d2d0c92 | reliabilityMoney |
| P1 | medium | Cancelling a paid visit told nobody the customer's money was still held | 86eb92f | reliabilityMoney |
| P1 | medium | A finished visit whose balance was never requested looked the same as one still ahead | 86eb92f | reliabilityMoney |
| P1 | high past 300 payments a month | An open dispute never reached the Owner | 1430411 | reliabilityMoney |
| P1 | medium | A credit approved in Retention left the customer's old, larger card form payable | 84f4698 | retentionAgent |
| P1 | medium | A monthly plan started late was not billed for its first weeks | 7575c9e | bookingPlans |
| P1 | high at volume | Unpaid invoices and uninvoiced visits dropped out of view behind newer ones | 07019aa | reliabilityMoney |
| P1 | grows with time | 50 payments stuck on one disconnected account stopped the payment check for every company | 629f461 | reliabilityMoney |
| P1 | low | A refund notice that came before its payment's was dropped: the invoice stayed paid in full | 7a0c6d3 | reliabilityMoney, financeSquare |
| P1 | low | A refund handed to Revenue was called done while still being sent | 111efa3 | retentionAgent |
| P1 | medium | "Do them all" refused more rows than the page listed | 6c52f32 | teamPayRelease, reliabilityMoney |
| P2 | at volume | Team Pay totals, yearly totals cut short; a closed dispute still blocked refunds; a finished refund went back to pending | 622a61f, 6530a77, 5fa2ecf, 12c57aa | reliabilityMoney |

### Trial and what a cleaning company pays Selestial

| Sev. | Likelihood | What happened | Commit |
|---|---|---|---|
| P0 | low | A slow read of the billing record, finishing after the plan started, took the new plan away | ab8845c |
| P0 | low | An automatic credit top-up still unpaid was bought again as the month turned | 90c0b2c |
| P0 | low | Two plan starts waiting for the same card were both sent | db8d441 |
| P1 | high | Coming back from Stripe's portal said "Payment confirmed" when nothing had been paid | f6eb1fe |
| P1 | medium | The early-user price was confirmed before the first payment | 7181c1a |
| P1 | medium | Stripe's and Autumn's invoice numbers were confused; refunds and disputes to Selestial could be lost | 5b09877, 31a52b1 |
| P2 | medium | Returning to the wrong company; a cancellation with a lost answer called failed; setup calling an ended plan active | aadd4b9, 9788159, 78297dc |

### Booking and Sales

| Sev. | Likelihood | What happened | Commit |
|---|---|---|---|
| P1 | high | A lead who said "next month maybe" and then wrote anything, even "ok, let's go ahead", got no answer, nobody was told, and the promised check-in was cancelled | 71b4869 |
| P1 | high | A lead whose texts a person returned to the agents from the Inbox was never followed up again | 3135918 |
| P1 | medium | The last crew could be sold twice: once on the booking page, once by the office | bf14e3b |
| P1 | medium | Times were sold while the only cleaner was in training or on a Jobber visit, or for a ZIP code nobody serves | bf7845d, d78ec9e |
| P1 | medium | Sales kept chasing people who had already booked | d55b5ad |
| P1 | medium | Changing part of a Sales plan moved its weeks, its price or its clock time, including across clock changes | 98f8d11 |

### Dispatch and the day of service

| Sev. | Likelihood | What happened | Commit |
|---|---|---|---|
| P1 | medium | A crew visit that lost a cleaner after a teammate had checked in was never covered | 6cdbf17 |
| P1 | medium | A client heard nothing of a second move, or heard an old time after a newer one | c7feaa3, cc551b2 |
| P1 | medium | A late text was measured from the wrong moment; a bare "no" answered the wrong question | 60f7672 |
| P1 | low | One visit's trouble stopped every other visit's offers from ending | 1589cda |
| P1 | medium | A crew place already taken was proposed again; a changed visit kept a proposal at the old price | 1e3b379, d4a5be8 |
| P2 | medium | Client times on the wrong clock, stale "call them" tasks, wrong words on Live Jobs, reminders stopped by an early teammate, large teams | 8ef4688, 2e92e4a, bc9a64f, c8467cd, c0aba4f, d108541 |

The 10, 20 and 40 minute steps for a cleaner who doesn't arrive were already right: contact at 10, a person told at 20, nothing at
25, a possible no-show at 40, and a new arrival time starts them over.

### Messages, Customer Care and Retention

| Sev. | Likelihood | What happened | Commit |
|---|---|---|---|
| P1 | high | Customer Care acted on words a client didn't mean: "Yes, the second one" moved a visit to the first time. 23 of 27 reply cases went wrong before; a reply it can't read now goes to a person after one more question | d65512a |
| P1 | certain | A client message scheduled more than three days ahead was never sent | 927c28d |
| P1 | medium | Messages went to an old number, or named an old amount or due date | 06c1651, 0ee3e61 |
| P1 | medium | Retention texted into a conversation a person had taken; a plan offer went out over an open complaint | 0cd8b23, 48d64a2 |
| P2 | medium | Messages held through a pause, a lost inbox connection or an unclear send stayed held | 13b3042, 38c9667, 790799e, 9da98f6 |

### Agents, approvals, hiring, imports and platform

| Sev. | Likelihood | What happened | Commit |
|---|---|---|---|
| P0 | low | Approving "clear out applicants" erased people added after the Owner looked | 41375fd |
| P1 | medium | An approval sent something other than what was shown | 9056ab2 |
| P1 | certain | Customer Care's own tool for moving a visit always failed | f76c612 |
| P1 | low | One company's failing approval kept every other company's from expiring | 5e4b7da |
| P1 | medium | An action cut off in the middle was carried out later; two runs worked one client at once; a workflow's message named an old time | d64614d, d615e0e, 686d562 |
| P1 | medium | Private chat answers were lost or shown to managers | d320b4c |
| P1 | medium | A refused offer or interview invitation could never be sent again; reminders stopped after 500 old invitations | 0cb31e1, e85b2aa |
| P1 | certain past 100 a day | Applicant details past their retention date were kept | 8d14c41 |
| P1 | medium | Imported opt-outs were lost for a number with an extension, or a row left out | 8b489b8 |
| P1 | medium | An interrupted Jobber import was called complete; one bad transcription stopped a HighLevel sync | 0e1e92e, 775d539 |
| P2 | medium | A dead Quality question stayed on Home; an offer or price stuck "waiting for you"; one company's Google backlog; interviews past 500; duplicate applicants; interrupted undo | b43ffc0, 0c5cacb, 3d301fa, d475ed6, 05c12e1, 83ef0e6, 266a97b, ac8cb42, 768348a, 1df971f |

### Scheduled jobs: one company's backlog stopped everyone else's

146 jobs were reviewed for one shape of fault: a job that reads the first rows of a list where some rows never leave it, or
that does everybody's work in one step, so one bad record undoes it for all.

| Sev. | Likelihood | What happened | Commit |
|---|---|---|---|
| P1 | **check production now** | Once about 60 recurring plans came due on one day, booking visits ahead failed as a whole, every day, for every company after them | 8e46f17 |
| P1 | medium | One file already deleted stopped received email, applicant files and the removal of expired applicant details, for everyone | 0bce889 |
| P1 | medium | Confirmed, often paid, bookings whose hand-over failed were not tried again past 50 that never would be; saved cards due past 100 | 7c50fb4, a95407d |
| P1 | medium | Sales reminders, Quality's blocked work, released partner payouts and Recruiter set-up stopped behind other companies' held rows | 3e33e36, fd4987f, b04b57d, de0cee6, 5d6fc2c |
| P1 | at scale | Ad limits and the emergency stop were kept for the first 200 campaigns only | 0ff9471 |
| P1 | low | One bad record stopped team pay, payment reminders, weekly summaries, hiring reminders, stuck texts or held times for everyone | 4bc3385, 567fb42, d17c5b6, 88e9ab2, 468b5be, 0714676 |
| P2 | at scale | Selestial's own billing past 200 to 1,000 companies: the move to $49, unpaid locks, number fees, complimentary months | 97ec55d, 9294749, 1a30b24, 9aad4fa |
| P2 | at scale | Pay-day reminders, email domains, quarantined files, Google and Meta conversions, held Meta leads, Gmail notices, and six smaller ones | 22330e9, 87a7f4a, 3ebd6b5, ceb1456, 1233d69, f9129c6, e169549, 55863ac, a0be39a, 6bad643, 96042c9, d2eb88c, a29ba4f |

Also found late, by random journeys: a bank deposit that finished after the customer had opened a second checkout confirmed the
booking while the second invoice asked for the same deposit again (P1, low likelihood, d826b8e, `bookingLatePayment.test.ts`).

## 5. Stress

Everything here ran in memory on one 4-core container. The times compare one version with another on this machine. They say nothing
about Convex's own speed, limits or conflict handling, and there is no documented target for them, so none is claimed as a pass.

### Races and repeated notices (`convex/reliabilityStress.test.ts`)

2, 5 and 20 people at once for one booking time, one place on a crew and one approval; every Stripe notice delivered 1, 10 and
100 times, shuffled, with a second real payment that must also count. **24 of 24 right on fresh
seeds 5728, 7472 and 7079, and on the suite's own 11, 12 and 13:** one winner each time, the rest told plainly, and both real
payments counted once.

### Random journeys, 100 fresh seeds for each area

| Area | Original | Final |
|---|---|---|
| Sales leads over weeks | 78 of 100 (seeds 2001-2100); 91 of 100 (3001-3100, corrected check) | 300 of 300 (3001-3200, 5001-5100) |
| Whole buying journeys, 5 customers each | not finished in the suite's own time limit; seeds 5080 and 6021 fail there | 200 of 200 (5001-5100, 6001-6100), after one repair and one corrected check |
| Prices by home size | same | 100 of 100 (5001-5100) |
| The day of a visit | 100 of 100 (2001-2100); 4026 and 4051 fail | 98 of 100 (4001-4100): the same two, see leads |
| Invoices, Team Pay, partner payouts, Dispatch, office booking, booking payments, booking offers, plans, proposals, ads setup, Sales plans | all passed | all passed: 1,100 seeds (4001-4100), with invoices, Team Pay, plans, Sales plans and booking payments again on 5001-5100 |

### Ten minutes of mixed work (`convex/reliabilityMixedLoad.test.ts`, seed 101)

Three companies at once; the busy one has 500 customers, 50 cleaners and 2,000 visits. Bookings, payments, late and doubled
notices, cleaners answering, closing, cancelling, cash, Owners reading eight screens, and eleven scheduled jobs.

| | Original | Final |
|---|---|---|
| Seconds under load | 601 | 608 |
| Actions tried / done / refused as they should be | 2,524 / 2,442 / 82 | 2,264 / 2,191 / 73 |
| Unexpected failures | 0 | 0 |
| Payments at the stand-in Stripe / in the books | 206 / 206 | 179 / 179 |
| Duplicate or lost records, wrong totals | 0 | 0 |
| Most work waiting; oldest overdue when the load stopped | 87; 0 s | 52; 0 s |
| Time to finish what was waiting | 1.8 s | 2.0 s |

The final run shared the machine with a type check, so it got through less. One after the other on a quiet machine (75 seconds each,
seeds 201 and 202), 796 actions against 790, no failure on either, and the same times within a few percent: taking a payment 21 ms and
21 ms (middle), the busy company's week on the schedule 250 ms and 246 ms, its sidebar 241 ms and 240 ms. The Team Pay job is
faster: 980 ms before, 596 ms now.
The large profile (5,000 customers, 400 cleaners, 20,000 visits) needs the signed-in capacity harness and a separate backend, so
it was **not run**.

### Browsers on the booking pages (`tests/stress`)

| | Default size | Double size |
|---|---|---|
| Customers booking 8 at a time | 32, each once; middle 10 s, slowest 14 s | 64, each once; middle 11 s, slowest 17 s |
| Twelve pressing the last place together | one got it, the rest another time | same |
| Random walks (back, reload, second tab, no connection) | 24, seeds 1000-1023, each booked once | 48, each booked once |
| 1,500 page visits, 50 at a time | no error; middle 235 ms, 95% under 273 ms | middle 249 ms, 95% under 319 ms |
| Result | 13 of 13 on the final code | 12 of 13 |

- **Not explained:** at double size, one customer on a very slow connection, who had already paid, could not get past "Pets at the
  property" on the details page. The same customer passed in all 62 other runs, 48 of them with full diagnostics. If it happens to a
  real person their payment and time are kept, and the office gets a task about the missing details.
- "60 changes of mind" failed on the original and the new code alike. It was the test: on December 29 the month has two bookable days
  left, and the crowd before it had filled them. It now moves to the next month.

### Reproduce

```
STRESS_SEEDS=5728 npx vitest run convex/reliabilityStress.test.ts
MIXED_SECONDS=600 MIXED_SEED=101 MIXED_OUT=report.json npx vitest run convex/reliabilityMixedLoad.test.ts
FUZZ_SEEDS=3001,3002 npx vitest run convex/salesLeadsFuzz.test.ts
JOURNEY_FROM=5080 JOURNEY_SEEDS=1 npx vitest run convex/bookingJourneyFuzz.test.ts
STRESS=2 npx vitest run --config tests/stress/vitest.config.ts
```

## 6. Decisions

### For Malik, most consequential first

1. **A monthly plan after a suspension. Decided December 29: draft the missed months.** Restoring a company after 65 days charged
   a customer's saved card three months' fees on three days running, for months with no visits. Now a month that began more than
   7 days ago is a draft invoice, the Owner gets one task about it, and nothing is charged. The month just begun is charged as usual.
2. **The balance after a visit. Decided December 29: ask for it when the visit is closed.** Built with a switch, on by default
   (Finance setup › Invoices and reminders to customers). The pay link asks for the rest at once and the message waits for the
   Owner's approval. It is left to the Owner when a saved card will be charged instead, another visit on the same invoice is still
   ahead, or there is an open concern or a dispute; those stay in Finance as finished visits with the balance not requested.
3. **A bare "yes" to two open questions,** one of them a price ("$45 extra for the oven"). Today it approves both. *Recommended: ask
   which, whenever money is involved.*
4. **No notice of an online booking.** An Owner isn't emailed when a customer books or pays online. *Recommended: add one.*
5. **A lost dispute.** The invoice still says paid. *Recommended: ask the Owner what to do with it*, before anything changes totals.
6. **A refund that includes a tip.** Stripe sends the tip back and the crew is still owed it. *Recommended: ask the Owner.*
7. **Bank payments for a plan that take more than 24 hours.** The plan can be bought again meanwhile. *Recommended: hold it.*
8. **Asking for a review while a complaint is open.** *Recommended: wait until it is closed.*
9. **A late replacement's no-show clock** runs from when they accept. It could allow for the drive. *Recommended: leave it, and add
   the drive once Google travel times are on.*
10. **Reminders after a cancelled visit.** An unpaid invoice still gets payment reminders prepared for approval. A person is
    now told to void it. *Recommended: stop preparing them until somebody decides.*
11. **Smaller ones:** should an answer wake the agent that asked; should Stop in chat stop work already handed on; one request
    closed as won when the customer had several; a new hire sharing only a phone number with a cleaner; which day is meant when
    a client answers with a time that fits both offered days.

### Low-risk choices already made

- The office may still book two visits closer than the company's own gap, and is told so first. Customers and Sales are never
  given such a time.
- A lead who asked to wait and whose date passed while a person had the conversation is given to a person, never written to.
- When a tax applies, quotes say so. Nobody is charged more or less than before.
- An opt-out on an imported row that was left out still counts.
- Applicant details already past their date are erased on the next daily run, all of them. **At a company with a backlog that is a
  one-time large deletion, as its retention setting promised.**

### Leads not reproduced

| Lead | Why it matters | Next step |
|---|---|---|
| A commercial proposal doesn't mention tax either | the same gap as quotes | the test in `reliabilityMoney.test.ts` ("a quote for a service that is taxed"), for a proposal |
| A released cleaner leaves a reported visit in review with no crew (`visitDayFuzz`, seed 17) | found on the original too | decide who should be credited |
| Stripe's search can lag after a lost charge answer | the payment stays "processing" longer | a live check with a test account |
| An old, slow Stripe read could take a payment back to unpaid for 20 minutes | the refund case was repaired | the same guard for payments |
| A refund that fails at the bank later keeps its credit | the invoice reads overpaid | a test with the late failure notice |
| Tips on two visits bought together go to the first crew | pay | reproduce, then ask |
| A saved-card charge whose answer was lost, on a Stripe account then disconnected | the payment stays "processing", and the invoice can't be voided or paid | reproduce with `fakeStripe`, then let the Owner settle it |
| A lost dispute still counts as money received | the invoice stays paid | decide with Malik what the invoice should say |
| An early-user place is released in the middle of a purchase (`reservePlace` keeps an old trial end) | a promised price | a test with an old trial end |
| An unpaid payment page of a plan doesn't stop a second plan start | both could be paid | the same rule as hosted purchases |
| A messaging top-up's dispute that arrives before its invoice is matched | the funds aren't held back | a test with the notices the other way round |
| Billing screens use the device's time zone | dates near midnight | compare with the company's |
| Double charges made before the plan repair | past customers | look for visits cancelled with "Replaced by a change to the plan's series." whose invoice was paid |

## 7. What only a live or authorized check can prove

Nothing below was attempted. Each needs Selestial's own test accounts, never a customer's.

| Check | Proof needed |
|---|---|
| A real trial | a new sign-up on production with Malik's own card, through Autumn and Stripe, to a built workspace, then cancelled |
| Stripe Connect | a test-mode payment, refund and dispute whose notices reach the live address |
| Texting | one approved number sending and receiving, with STOP honoured by Telnyx |
| Email | Resend delivery and a bounce recorded |
| Sign-in | Clerk with Google and Apple, a session that expires, and an invitation |
| Google, Jobber, HighLevel, Quo | connect, refresh a token, revoke it, and see the screen say so |
| Convex under real concurrency | the race tests on a separate Convex deployment (`tests/load/`, `tests/backend/`) |
| Settings named in `42-owner-report.md` | Cal.com's webhook secret, HighLevel's public key and the backend test key, each shown to work |
| iPhone and Android | the booking page, the cleaner's visit page and Owner approvals, on real phones |

**One setting to change now:** this Claude environment holds the production Convex deploy key. It was never used, and nothing here
needs it. Remove `CONVEX_PROD_DEPLOY_KEY` and keep a test backend's key instead.

## 8. Releasing it

- Every schema change is an optional field or a new index, and no function or required argument was removed, so the current site
  works against the new backend while a release rolls out. New indexes fill in on deploy.
- The changes touch 6 site files. Nothing changes a price, a permission level or who is written to, except the repairs listed above
  and the automatic balance request, which is on from the first deploy. It covers visits closed from then on; finished visits from
  before stay in Finance to be asked for by hand.
- After releasing, watch: Approvals expiring, the daily retention run, Sales follow-ups going to Owners (leads lost earlier surface
  as "The date to check back with ... has passed"), and new "visit was cancelled" tasks.
- To go back, revert and deploy. Clear the new optional fields first (`docs/reliability/43-first-trial.md` shows how).

**Released December 29, 2026, 19:13 UTC,** as `4ecc44a7` (#569): backend pushed, 66 of 66 public checks on the live site, health answering,
no errors reported. The version before it was `22a0f3d3`. A follow-up then changed three things: missed months are drafts (section 6,
decision 1), an automatic top-up billing refuses is tried at most twice a day (72 tries in 3 days before, with a stand-in), and one paid
late waits an hour for its credits instead of 15 minutes.

### Work whose job died (after the release)

Convex runs a scheduled action once. If it throws, loses its last write or its machine stops, nothing runs it again, and the record says
"sending" or "turning off" for good. Reading every scheduled action against every sweep found 26 places where nothing looked again.
`convex/stuckWork.ts` now looks every ten minutes at these, and hands anything old to a person instead of acting on it:

| What was stuck | What it meant | Asked again | After that |
| --- | --- | --- | --- |
| Ending an Enterprise contract | Autumn went on billing | 1 day | Staff check it in Autumn |
| Cancelling or keeping a plan | The plan renewed, or ended | 1 day, 3 tries, unless the Owner has since chosen otherwise | The Owner is told, also when billing refuses or can't be reached |
| A purchase or plan start | Blocked the next one | 1 hour since the last try and 6 since it was made, same key (billing forgets a key after 24 hours) | "May or may not have been charged"; what it reserved stays reserved |
| The $1.00 card check | "Checking your card" for a day | 6 hours, same hold | Not started, nothing charged |
| Turning messaging top-up off | The card could still be charged | 1 day | "Still on", for the Owner to turn off |
| Pausing a Meta campaign | It went on spending | 1 day | The Owner is asked to check it |
| Turning on, or raising a budget, in Meta | Stuck | 1 hour | Dropped, nothing changed |
| A Facebook or Instagram post | "Publishing" for good | 3 hours, looked for first | "Check the page" |
| A contractor's tax form | Held up their pay | 2 hours | The office has "Try again" |
| A Meta lead (`marketingLeadDelivery.sweep`) | Never reached Sales | 1 day | In the list that needs someone |
| Stripe's "invoice paid" (`acquisition.ts`) | A partner earned nothing | 2 and 26 hours later | Not found by itself |
| Turning messaging top-up on | Shown as on, and billing never heard | 3 hours | Turned off in billing too, and the Owner is asked to choose again |
| Offering an Enterprise contract | "Creating" for good | 3 hours, same key | A draft again, to offer again |
| A Jobber follow-up, or a change to a visit | "Sending" for good | 3 hours; a change Jobber may have is read back first | "Before anything was sent", or "Look at the visit in Jobber" |
| Selestial's own text alerts | Never sent | 3 hours after it was due; one handed over is never sent twice | Not sent, and says so |
| A Founding Partner invitation | Staff couldn't send it again | 12 hours, same key | Failed, with "Send again" |
| A photo a customer texted | "Fetching" for good | 3 hours | "Ask them to send it again" |
| Quo's webhook for the chosen numbers | Replies never arrived | 1 day | The connection says so |
| An answer to someone writing to Selestial's sales number | Nobody answered | 1 hour | A person's task |
| A receipt to read | "Reading" for good | 3 hours | "Enter the details yourself" |
| Deleting a company | Stopped part way; staff couldn't resume it | Until done, from its last step | After a restore, staff start it again |
| The email about a privacy or security request | The inbox never heard | 12 hours, same key | Failed; the request is in the queue |
| An agent's run whose start failed | The event had no run | 3 tries in 3 hours | Operations has been told |
| Marketing drafts, Knowledge drafting, research, a cleaner's text being read | "Working" for good | Not again by itself | Ended: nothing charged, start it again (a cleaner's text goes to the person) |

It does nothing while a restored backup is being checked, and what waited in one counts as old. Each has a test that kills the job; all
of them fail without the sweep. Messages left "queued" or "held", agreements never sent for signature and recruiter drafts are fixed
separately. Nothing on the list of 26 is left. A one-off notice inside the app whose job is lost is still not sent again.

### Busy moments on a real backend (December 30, 2026)

Vitest runs one transaction at a time, so it can't show two people writing the same row. These ran on Convex's own backend program on
the test machine, sealed from the internet and without keys, one connection per person, made-up companies only.

| The moment | Before | Now |
| --- | --- | --- |
| 30 cleaners accept, open the job, say on my way, check in, check out, each all at once | 30 of 30 | no change needed |
| 20 pay pages opened; 20 payments landing together, each reported twice | all; each invoice paid once | no change needed |
| 50 people text one company, some of them STOP | 32 of 50; the rest answered with an error | 50 of 50; every STOP holds at once |
| One person sends 12 texts in a burst | 7 to 11 of 12 | 12 of 12 |
| 40 people send STOP then START, and half of them STOP again, before any of it is handled | not run | every last word kept, 40 of 40 |
| 20 Google leads to one company; then 50 | 18 of 20 | 50 of 50 |
| All of the texts and leads delivered a second time | | none taken twice |

Convex gives up on a webhook's writes when many change the same rows, but goes on trying a scheduled job. So a text or a lead is now written
down in a step that shares nothing with the others, with a STOP recorded there, and the rest is a job
(`convex/inbound.ts` `telnyxArrived`, `convex/googleAds.ts` `keepLead`). A person's last word holds in whatever order the jobs run: a
START doesn't lift a stop they asked for again after writing it, and in the same moment the STOP wins. One whose job is lost is found
within half an hour; one that fails every time is tried three times more, then goes to a person in a task. Handling 50 texts took 8 seconds there, on four processors that
also ran the test; how fast it is in production wasn't measured. Texts through Quo and HighLevel use their own way in and were not
run this way. Neither were Meta leads, which were already written down first.

**One job did run out of time.** At two moments, 19 of the checks Dispatch makes on the day's visits stopped at Convex's one-second limit.
Both were seconds after the test backend had been started and given a new version. It couldn't be made to happen again: none in 5,400
further checks, through restarts, new versions and both together. One check takes 75 ms; a hundred at once took five times as long each as
ten. So `dispatchOps.monitor` now starts ten at a time, half a second apart, instead of every visit in the same moment. A visit that is
missed is looked at again five minutes later, as before.

## 9. Carrying on

1. Malik answers question 3 in section 6. It has one place to change: `convex/lib/clientCare/` reading replies.
2. Look in the production Convex logs for `servicePlans:bookAll` failing, and for `emailInbound`, `applicantBriefs` and
   `recruiter:retention` failing on a missing file. If either is there, release this sooner.
3. Work the leads in section 6, tax on commercial proposals first.
4. Do the live checks in section 7 with test accounts, starting with one real trial.
5. Run `npm run test:critical` before each release. CI still doesn't run the browser suites; **Actions › Browser journeys** does, by hand.

**Tests added for good:** `convex/reliability*.test.ts` (18 files), additions to 37 existing backend test files, `tests/everyCron.ts`
(every scheduled job, once each) and `startWithLimits()` in `tests/harness.ts` (Convex's own per-step limits). Every finding above
names its test or commit.

**One slip to know about:** while checking a command's help, the critical-journeys command was started outside the network sandbox
for a few minutes. It starts without any of the machine's keys, and the tests' own guard refuses outside requests; it was stopped
before any site build. The command now starts nothing for an option it doesn't know.

## Every page and every button

Two sweeps open the app as the Owner of Juniper (the presenter's company, built through the product: clients, cleaners, four weeks of
visits, invoices, applicants, requests), over the real server functions on this machine:

```
npx vitest run --config tests/journey/sweep.config.ts tests/journey/every-page.sweep.ts
npx vitest run --config tests/journey/sweep.config.ts tests/journey/every-button.sweep.ts
```

The first opens every address under `src/app/(product)/app` on a desk and on a phone; the second presses every button it finds, each from a
freshly opened page, and sends any form that opens as it is. What they look for is in `tests/journey/everything.ts`. They take long (the
second about half an hour on four cores, in three parts with `EVERY_PAGE_ONLY`), so they are run by hand and aren't part of CI. A press
that only timed out on a busy machine is worth trying alone before it is believed. They say nothing about Stripe, Google, texting, Intuit or
a model's own answers: those are stood in for.
