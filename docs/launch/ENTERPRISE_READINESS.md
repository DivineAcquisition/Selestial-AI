# Enterprise readiness

An ongoing record, started January 1, 2027 from the "Public signup decision" audit. It says what was checked, what was wrong,
what was repaired, and what nobody has shown yet. Update it when one of those changes.

The bar: **a cleaning company can sign up, set itself up, run its work and get over a failure without a developer.**

## Where it stands (January 2, 2027)

| Question | Answer |
|---|---|
| The five defects in the audit | Repaired, each with tests that failed before. See [Defects](#defects). |
| The same mistakes elsewhere | Looked for in every agent, every job that can be lost and every list that stops. What was found is repaired and listed under [Defects](#defects). |
| A company running its work on made-up data | Holds for five simulated companies, with things going wrong. See [Simulated companies](#simulated-companies). |
| What agents know of a client's past (HighLevel, imported notes) | Built and tested on made-up companies, not deployed. See [what agents know from before](../intelligence/context-and-history.md). |
| Assisted pilot | **Not ready** until the actions under "Actions that need you" in [readiness.md](readiness.md) are done. None of them is code. |
| Open public signup | **Not ready.** No outside service has been tried live: a real payment, text, mailbox or trial. |

Everything here was done on this machine with made-up companies and stand-ins for outside services. Nothing was deployed, no real
message or payment was sent, and no production data was read or changed.

### What the words mean

| State | Meaning |
|---|---|
| **Verified** | Its main journeys were run through the real code, when they work and when they fail, and what it promises doesn't rest on a stand-in. |
| **Partially verified** | The same, but an outside service, a real device or a real model was stood in for, or a named part wasn't run. |
| **Failed** | It doesn't do what it should, and that isn't repaired. |
| **Blocked** | It can't be checked without something only the Owner can give. |
| **Untested** | Nothing has exercised it. |

Code that exists, a type check or a build is never the reason for a state.

## Readiness matrix

"Left" is what would change the state. "Live" always means with Selestial's own test accounts, never a customer's.

### Coming in and paying Selestial

| System | State | Built in, and rests on | Journeys run | Evidence | Left |
|---|---|---|---|---|---|
| Account creation | **Partially verified** | `convex/companies.ts`, `docs/operations/08-sign-in-security.md`. Clerk, Resend | Sign-up, invitation, return links; eight presses on "Create" make one company; a lost invitation is sent again | CI on `16d01b8` with Clerk's development service: first day 19 checks, backend journeys 9. Here: `tests/backend/collaboration/rush.ts`, `convex/invitations.test.ts` | Google and Apple sign-in live. Two-step sign-in needs a Clerk plan |
| Onboarding | **Partially verified** | `docs/onboarding/`, `docs/setup/`, `convex/setup*.ts` | Every step, left and resumed, two tabs, offline, a website read that dies | `tests/journey/onboarding.journey.ts`, `go-live.journey.ts`, `convex/setup*.test.ts`; CI's first day | A new owner doing it alone on production, watched |
| Trials | **Partially verified** | `docs/billing/15-in-app-checkout.md`, `convex/billing*.ts`. Autumn, Stripe | Start, card check, end, turn into a plan, cancel; a lost card check; a closed tab | `convex/reliabilityTrial.test.ts`, `tests/journey/trial.journey.ts`, `trial-owner.journey.ts` | One real trial from sign-up to cancellation |
| Subscriptions and credits | **Partially verified** | `docs/billing/`, `convex/lib/billing/`. Autumn, Stripe | Upgrade, downgrade, unpaid plan, top-up, auto top-up, a company that runs out | `convex/billing*.test.ts`. The simulated $500,000 company used exactly its 12 credits and its work went on | Autumn's own sandbox, which no run here could reach |

### Running the work

| System | State | Built in, and rests on | Journeys run | Evidence | Left |
|---|---|---|---|---|---|
| Customer booking | **Partially verified** | `docs/booking/00-architecture.md`, `convex/bookingSessions.ts`. Stripe or Square, texting | Price, time, details, pay, plan, move, cancel; a rush on one time; a declined card; a payment whose notice is lost | `tests/booking/*.e2e.ts`, `tests/stress/*.stress.ts`, `convex/booking*.test.ts`, every simulated week | A test-mode Stripe and Square booking; a real phone |
| Dispatch | **Partially verified** | `docs/dispatch/00-architecture.md`, `convex/dispatch*.ts`, `assignments.ts`. Texting | Offers, refusals, drop-outs, moves, no-shows, texting down, two people on one shift, nobody free | `convex/dispatch*.test.ts`, every simulated week, `rush` (eight cleaners accept one visit: one has it) | Two cleaners on real phones for a day |
| Cleaners, field work, pay | **Partially verified** | `docs/cleaners/`, `convex/fieldOps.ts`, `teamPay*.ts`. Stripe Connect | Arrive, check in, photos, can't finish, hours, payouts, 600 cleaners who left | `convex/fieldOps.test.ts`, `convex/teamPay*.test.ts`, `convex/volumeCliffs.test.ts` | A test-mode payout; photos on a poor connection |
| Invoices and payments | **Partially verified** | `docs/finance/`, `convex/finance*.ts`. Stripe, Square, QuickBooks | Bill, pay by card, check and link, decline, refund, dispute, a notice twice or never | `convex/finance*.test.ts`, `reliabilityMoney.test.ts`. Every simulated week is checked against the stand-in Stripe's own record, to the cent | A test-mode payment, refund and dispute |
| Recruiter's hiring | **Partially verified** | `docs/recruiter/00-architecture.md`, `convex/recruiter*.ts`. Gmail or email, a model | Post, apply, screen, interview, offer, onboard, left half way | `convex/recruiterEndToEnd.test.ts`, `tests/journey/recruiter.journey.ts`, `screening.journey.ts` | **Blocked** in part: real Indeed and ZipRecruiter emails. Interview booking and e-signature have only stand-in providers |
| Commercial, one location | **Partially verified** | `docs/commercial/`, `convex/commercial*.ts` | Proposal, twelve buildings, 78 places on 39 shifts, callouts, closure, inspection, monthly invoices | `convex/companySimulationCommercial.test.ts`, `convex/commercial*.test.ts` | A real contract's wording; tax on commercial proposals is undecided |
| Several locations | **Untested with customers** | `docs/commercial/06-branches.md`, `convex/branches.ts` | A manager sees only their branch | `convex/branches.test.ts`, the commercial simulation | **Not released** (`team_governance`). A company with branches can't use them today. Releasing it is the Owner's decision |

### Talking, and the agents

| System | State | Built in, and rests on | Journeys run | Evidence | Left |
|---|---|---|---|---|---|
| Inbox | **Partially verified** | `docs/inbox/00-architecture.md`, `convex/inbox.ts`. Telnyx, Quo, HighLevel, Gmail | Read, reply, held, failed and retried replies, writing help that dies, HighLevel history once and in order, STOP | `convex/inbox.test.ts`, `inboxWritingHelp.test.ts`, `highlevel*.test.ts`, `clientWords.test.ts`, `rush` (the backend killed with eight answers being written) | One real number with STOP |
| Central Chat | **Partially verified** | `docs/chat/`, `convex/chat*.ts`, `lib/chat/`. A model | Ask, act with approval, refresh, lose the connection, stop, a long chat, a schedule to Google Sheets | `convex/chat*.test.ts`, `scheduleExport.test.ts`, `tests/journey/chat.journey.ts` | A real model on the same questions |
| Customer Care | **Partially verified** | `docs/care/00-architecture.md`, `convex/clientCare*.ts` | Question, move, skip, complaint, access details, a reading that dies, 20 clients at once | `convex/clientCare.test.ts`, `agentConversations.test.ts`, `lostReadings.test.ts`, every simulated week | A real model; real texts |
| Sales | **Partially verified** | `docs/sales/00-architecture.md`, `convex/salesAgent.ts` | Lead, questions, quote, follow-up, booking, a failed first message, a team member stepping in | `convex/sales*.test.ts`, `agentConversations.test.ts` | One real lead by text, answered and booked |
| Dispatch agent | **Partially verified** | `docs/dispatch/`, `convex/agents/tools/` | Cover a drop-out, answer Sales, hand a visit to a person | `convex/dispatchRecovery.test.ts`, `tests/backend/collaboration.mjs` | As Dispatch above |
| Recruiter agent | **Partially verified** | `docs/recruiter/`, `convex/agents/tools/recruiter.ts` | Read an application, screen, ask, recommend; never hires | `convex/recruiter*.test.ts` | As Recruiter above |
| Retention | **Partially verified** | `docs/retention/00-architecture.md`, `convex/retention*.ts` | Feedback, review request, plan offer, no offer over a complaint, a lost reading | `convex/retention*.test.ts`, `lostReadings.test.ts` | Google Business Profile live |
| Quality | **Partially verified** | `docs/quality/00-architecture.md`, `convex/quality*.ts` | Review a visit, open one case a complaint, evidence, patterns over thousands of findings | `convex/quality*.test.ts`, `volumeCliffs.test.ts`, every simulated week | A real model; recorded calls from Quo and HighLevel |
| Marketing | **Partially verified** | `docs/marketing/00-architecture.md`, `convex/marketing*.ts`. Meta, Google Ads, Higgsfield | Draft, approve, start, pause, spending limit, a start that is lost | `convex/marketing*.test.ts`, `launch.test.ts` | A paused test campaign at Meta and Google |
| Prospector | **Partially verified** | `docs/prospector/02-architecture.md`, `convex/prospector*.ts` | Find, qualify, write, unsubscribe, sending limits | `convex/prospector*.test.ts` | Selestial's own staff tool: hidden from customers until released |
| Agents working together | **Partially verified** | `docs/agents/collaboration.md`, `convex/agents/collab/` | Ask, wait, answer, cancel, pause, a worker that dies | `convex/agents/collab*.test.ts`, `tests/backend/collaboration.mjs`. See [Real backend](#on-a-real-backend) | More than about 20 people asking in one second on a machine this size |
| Knowledge | **Partially verified** | `docs/knowledge/00-architecture.md`, `convex/knowledge*.ts`. Google Drive, a model | Upload, Drive, website, test question, approve, 1,000 archived entries, a reading that dies | `convex/knowledge*.test.ts`, `lostChecks.test.ts`, `volumeCliffs.test.ts` | A real Drive; a real model's answers |
| A client's past, for the agents | **Partially verified** | [context-and-history.md](../intelligence/context-and-history.md), `convex/intelligence/clientContext.ts`, `convex/highlevelRecords.ts`, `convex/importedFindings.ts`. HighLevel | 30 situations, from a first connection to a short "let's do it", a shared number, a repeated file and a reading that stops part way | `convex/contextScenarios*.test.ts`, `convex/lib/imports/noteFacts.test.ts`, `tests/context/scale.mjs` | A real HighLevel sub-account; real companies' notes |

### Underneath

| System | State | Built in, and rests on | Journeys run | Evidence | Left |
|---|---|---|---|---|---|
| Integrations | **Partially verified**, and live **Blocked** | `docs/integrations/`. See [Integrations](#integrations) | Connect, expire, refuse, slow down, go away, come back, disconnect | `convex/integrations.test.ts`, `reliabilityIntegrations.test.ts`, `lostChecks.test.ts` | Test accounts. The audit's own list says "No" under live for every one |
| One look and the same words | **Partially verified** | `docs/design-system/`, `src/components/` | Every page at desktop and phone widths, every state a page can be in | January 2, 2027, on this code: 158 pages opened on a desk and on a phone for a working company, 316 views. Every one answered, none broke or was refused anything. 5 more had no record to open. The 5 and the wording of one Marketing tip (it names a link's `utm` codes, on purpose) are what the sweep still lists (`tests/journey/every-page.sweep.ts`) | Real iPhone and Android |
| Getting over a disaster | **Partially verified** | `docs/operations/11-disaster-recovery.md`, `05-recovery-runbook.md` | Restore into an empty backend, then prove nothing old is sent, charged or deleted again | January 2, 2027, on this code: 5,000 clients, 400 cleaners and 20,000 visits backed up and restored into an empty backend in 204 seconds; 497 tables compared, none different, the company locked down, its health check answering (`tests/backend/restore-drill.mjs`) | A rehearsal with a real production backup, by the Owner |
| High volume | **Partially verified** | [capacity.md](capacity.md) | 5,000 clients, 400 cleaners, 20,000 visits; 100 people at once; lists past every cap | `tests/load/signed-in.mjs` on the sandbox (December 31, 2026), `convex/volumeCliffs.test.ts`, `capacityScale.test.ts` | Many large companies at the same moment, for hours |
| One company's data kept from another's | **Partially verified** | `docs/foundation/`, `convex/lib/access.ts` | Five companies in one database with the same client, phone number and hours | `convex/companySimulationTogether.test.ts`, `isolation.test.ts`, `reliabilityIsolation.test.ts` | An outside security assessment ([scope](security-assessment-scope.md)) |

Nothing is **Failed**: what was found not to work is repaired or listed as a limit. Nothing is **Verified** either, because every system
above promises something a stand-in answered for here.

### Integrations

The code of each was run against a stand-in that answers as the provider documents. None has been tried live, by this work or by the audit.

| Integration | Answered here by | What live needs |
|---|---|---|
| Stripe (customers' payments, contractor pay) | `tests/fakeStripe.ts` | Two live webhooks confirmed; a test-mode payment, refund, dispute and payout |
| Square | `tests/booking/providers.ts` | A sandbox seller |
| Autumn (Selestial's own plans) | `tests/` billing stand-in | Its sandbox |
| Business texting (Telnyx) | `tests/` Telnyx stand-in | One approved registration and a number |
| HighLevel | `convex/highlevel*.test.ts` | The Marketplace app, and its public key |
| Quo | `convex/quo.test.ts` | A test workspace |
| Gmail, Calendar, Drive, Sheets, Business Profile | `convex/google*.test.ts` | Google's verification of the restricted permissions |
| Google Ads, Local Services Ads | `convex/googleAdsWork.test.ts` | A test manager account |
| Meta lead ads | `convex/marketingMetaLeads.test.ts` | Offered on request only |
| QuickBooks Online | `convex/quickbooks*.test.ts` | Intuit's sandbox company |
| Jobber | `convex/jobber*.test.ts` | A developer test account |
| Resend (email) | `tests/` email stand-in | A delivery and a bounce; one DMARC record instead of two |

PayPal, QuickBooks Payments, Outlook, OneDrive, Yelp, Facebook recommendations and Xero are offered on request and aren't built.

## Defects

### The five in the audit

| # | Defect | Cause | Repair | Tests |
|---|---|---|---|---|
| 1 | Inbox took an unsent reply for a promise | The history given to the model didn't look at what became of a message | Only what reached the person counts as said. A held, failed or unsent reply is marked as such, and a retry that arrives counts from then | `convex/inboxWritingHelp.test.ts`, `inbox.test.ts`, `reached` in `convex/lib/messaging/reached.ts` |
| 2 | Inbox missed a text that came in through HighLevel (the side gate) | The model was given Selestial's own messages only | HighLevel's history is read once and in order, for the right company, contact, phone and live connection. Reading it never answers anyone | `convex/inboxWritingHelp.test.ts`, `highlevelTexts.test.ts`, `agentConversations.test.ts` |
| 3 | Writing help said "Writing…" for good | A worker that died left its row as it was | It ends when the credit it held goes back, and can be asked again at once | `convex/inboxWritingHelp.test.ts`, `rush` on a real backend |
| 4 | A test question in Knowledge outlived its credit | The same | The same. A late answer no longer says it cost a credit | `convex/knowledgePreview.test.ts` |
| 5 | The schedule sent to Google Sheets stopped at 500 visits | A silent limit | All of it: up to 3,500 visits in a sheet, and up to three sheets with one email listing them. Past 10,500 it is refused with the reason, never cut | `convex/scheduleExport.test.ts` |

### The same mistakes elsewhere

Found by following the five to their causes, then by two separate checks of the work (below). Each has a test.

**An agent told something that wasn't so.** Sales, Chat and Growth took unsent messages for said ones. A failed first message from Sales
counted as the first answer, so the introduction and the STOP wording were left out of the next. A Jobber quote follow-up could go
just after the client or the team had written in HighLevel. Access codes could appear in Quality's quotes.

**An agent not told something a person could see.** Care read the oldest 20 entries of a long request, Retention the oldest visits and
Quality the oldest Sales messages. A client past the first 1,000 or 2,000 wasn't found by Chat or Care. A customer's complaint was
hidden on a case Quality had already opened. A long text was cut at 200 characters without a sign of it.

**"Working on it" with no end.** Fifteen kinds of row, listed in [45-provider-recovery.md](../reliability/45-provider-recovery.md).
The worst: a lost HighLevel check stopped later customer texts from being read, a lost Stripe check blocked contractors' pay, and a
lost AI reading was never done again because its charge looked made. On a real backend the sweep that finds lost work timed out itself,
because its 47 passes all started in the same moment.

**A list that stopped without saying so.** "Paid this month" left out payments past 500. Calendar clashes weren't looked for past 500
visits, nor drive times past 1,000. After 500 cleaners had left, pay setup listed nobody. Knowledge in use was hidden behind 1,000
archived entries, and an open role behind closed ones. See [capacity.md](capacity.md).

**HighLevel history that could stop for good.** For each new contact in a page of 100 messages, the company's people were read again. With
about 320 clients or more that could be more than one call may read, and the reading would have failed each time it was tried. Found by
running it at volume on a real backend. People are read once a call now (`convex/contextScenarios.test.ts`).

**Files and money.** Files in a deleted agent chat were never deleted. Writing help could be charged for an answer that came too late.

## Simulated companies

`convex/companySimulations.test.ts` and its three neighbours play a working week at each company, through the product's own functions, held
to Convex's limits. Prices are what such a company in Boston might charge, and the week's visits times 50 come to about the year's
revenue. Each has homes on weekly plans, one-time cleans, rentals between guests and offices, in about the shares shown.

| Company | A year | Cleaners | The week (weekly homes, one-time, rentals, offices) |
|---|---|---|---|
| Fresh Start, starting out | $55,000 | 2 | 7 visits at $150 (2, 4, 1, 0) |
| Maple Street | $250,000 | 5 | 29 at $165 (17, 7, 3, 2) |
| Harbor Home | $500,000 | 10 | 57 at $170 (32, 10, 9, 6) |
| Cityline | $1 million | 18 | 104 at $185 (58, 18, 18, 10) |
| Summit, commercial, two branches | $403,000 | 18 | 12 buildings on monthly contracts, two people a shift |

**What goes wrong in each week.** One offer in nine is turned down. As many people as the company could serve, and more, want the same time
on the booking page at the same moment. One cleaner in twelve drops out the evening before and one visit in fifteen moves, while
texting is down for 20 minutes. One visit in fourteen can't be finished. One client in eleven complains. One card in seven is
declined. Every payment notice comes twice, and one in eight never comes. Then up to 20 clients write at once, and one writes STOP.
Summit has callouts an hour before a shift, a building closed for a day, a complaint and an inspection that finds something.

**What came of it.**

| Company | Visits done | With the office | Dropped out, moved | Declined, then paid | Collected | Complaints | Messages | AI credits |
|---|---|---|---|---|---|---|---|---|
| Fresh Start | 5 of 7 | 2 | 2, 1 | 1 | $750.00 | 1 | 59 | 8 |
| Maple Street | 28 of 29 | 1 | 3, 2 | 2 | $4,290.00 | 3 | 269 | 23 |
| Harbor Home | 57 of 57 | 0 | 5, 4 | 6 | $8,840.00 | 5 | 511 | 12 of its 12 |
| Cityline | 104 of 104 | 0 | 9, 7 | 11 | $17,390.00 | 10 | 909 | 30 |
| Summit | 35 of 39 shifts | 4 | 2 callouts | - | $32,438.72 on 8 monthly invoices | 1 | 774 | 1 |

Harbor Home starts the week with 12 credits. They were all used, nothing was charged beyond them, and what the AI could no longer read went
to people. All five were also run together in one database for an hour, with one person a client of each: nothing of one reached another.

**What is checked at the end**, against the stand-ins' own records and not what the app says: money to the cent, credits taken once each,
no message twice or after STOP or from another company's number, every visit done or with a person, one case for each complaint on
its own visit, nothing still "working on it" two days later, and no row pointing at another company. `convex/simulationChecks.test.ts`
plants a fault of each kind to show the checks would see it.

Visits "with the office" are ones nobody was left to do. They have a task for a person; that is the intended end, not a failure.

**What the simulations don't show.** The model is a stand-in, so they say nothing about how well an agent writes. A week is not a season.
Summit's two branches need a feature that isn't released.

## On a real backend

Convex's own backend program in a container on this machine, sealed from the internet, one connection for each person. It shows what the
test runner can't: two people writing at the same moment, the one-second limit, and a process killed part way.

| Phase of `tests/backend/collaboration.mjs` | What happens | Result |
|---|---|---|
| `rush` | One company, eight people pressing the same thing at once: start the company, accept a visit, offer one cleaner four visits that overlap, move, bill, record a check, send, ask for a reply. Then the backend is killed while eight replies are being written | 14 of 14. One of each, and the others are told why. The lost replies ended when their credit went back; 16 answers, 16 charges, nothing left on hold |
| `calm` | Five companies, 20 people ask Sales at once; some cancel, pause or press twice | 20 of 20 right, each from its own company's schedule. 13 of 14: background steps that ran past the one-second limit and were picked up again. The same on `main` before this work (half answered within 215 seconds here and 200 there, one run each) |
| `steps` | 30 clients enter a workflow that asks Marketing, which asks Dispatch, and waits | 16 of 16 |
| `volume` | 2,000 clients, 200 cleaners, 8,000 visits, 8,000 past conversations | 9 of 9. Pages read in 0.1 to 0.3 seconds |
| `chaos` | One model call in ten fails, the backend is killed twice, an Owner switches the agents off and on, the model is down for everyone | 13 of 13. Of 24 requests 22 were answered right and 2 stopped with a named reason; 41 charges here and the same 41 at billing. Work killed with the backend was found after 15 minutes, so the slowest answer took 22 |
| Hiring (`tests/backend/hiring.mjs flow,races`) | One person from the public page to active; 50 people start and 100 apply in the same moment; the same yes and the same signature 20 times at once | 17 of 17. One offer for the one opening, one worker, one agreement |

The one-second limit is met on this machine because each function takes 0.1 to 0.35 seconds of processor time to load. Run while other work
filled the machine, `calm` got 16 of 20: three agents' steps gave up after 24 seconds of tries, and their work waited for the
15-minute cleanup. Since then a step that gives up says so within a minute: work an event started goes on five minutes later, and a person can ask again at once. How often that happens on Convex's own service isn't known; its dashboard's count of failed functions would show it.

`tests/context/scale.mjs` does the same for HighLevel's history and imported notes, up to 50,000 clients and 100,000 messages: the figures
are in [context-and-history.md](../intelligence/context-and-history.md#at-volume).

## Checked by someone else

Two separate reviewers, each with its own copy and told to find fault, went through the finished work.

| Reviewer | Looked at | Found | Now |
|---|---|---|---|
| A | What agents are told; ending of AI work and its credits | 13 | All repaired, each with a test |
| B | Lists and limits; stuck work; the simulations themselves | 10, several made by this work | All repaired, each with a test |

Reviewer B found that the first version of the simulations would have missed some faults, which is why their checks now have tests of
their own. Neither covered drive times at volume, or the card form beyond reading the code. A restored backup meeting the newest
recovery passes wasn't covered either, and has a test now (`convex/lostChecks.test.ts`).

## Test results

On this code, with `main` of January 2 (`e196494c`) merged in:

| What | Result |
|---|---|
| The whole suite (`npm test`) | 1,122 files and 11,406 tests passed, 30 skipped, none failed |
| Again after the last change to how an agent's work ends: every test that runs an agent or reads these documents | 214 files, 3,103 passed, 22 skipped |
| Owner journeys in a real browser (`npm run test:journeys`) | 32 files, 136 passed |
| Booking in a real browser (`npm run test:booking`) | 9 files, 77 passed |
| Booking with crowds, bad connections and hostile typing (`npm run test:stress`) | 14 passed: 25 browsers at once, 24 random walks, 1,500 visits to the page |
| Notices to clients under load, four runs of 1,000 visits | 4 passed: each client told what they should be, once, by the right company, also through an outage |
| Type check and lint | No errors |
| Backup and restore at full size | Came back whole, 497 tables, none different. A small one failed twice because the source was still being added to while it was counted; the drill allows for that now ([runbook](../operations/05-recovery-runbook.md)) |

With [what agents know from before](../intelligence/context-and-history.md) added, later on January 2, 2027, on a branch that isn't merged:

| What | Result |
|---|---|
| The whole suite (`npm test`) | With `main` of `625730c0` merged in: 11,517 tests passed, 30 skipped, and 1 failed, because the new page had no row in `docs/ux/route-coverage.csv`. It has one now, and that test passes |
| Presses and keyboard in a real browser (`tests/interaction/run.mjs`) | 179 of 179 |
| Volume on a real backend (`tests/context/scale.mjs`) | Four sizes up to 50,000 clients and 100,000 messages, no faults |
| Type check and lint | No errors |
| Signed-in journeys, booking, and the backup drill | Not run again for this change |

The skipped tests are run by hand: they ask a paid model, need real samples or a company's data that is kept outside Git, or only measure.

## What remains

### Needs the Owner

The list with exact steps is in [readiness.md](readiness.md), "Actions that need you", and
[technical-readiness.md](technical-readiness.md), "Owner actions". In short: confirm both Stripe webhooks, a test backend with test keys,
one DMARC record, one texting registration, Google's verification, real job-board emails, a backup rehearsal, an uptime check, a
paging route, a file scanner, a sign-in plan with two-step.

One more: cloud sessions for this repository are given the production Convex deploy key (`CONVEX_PROD_DEPLOY_KEY`). It wasn't used. Nothing
here needs it; a test backend's key should take its place. The Clerk connection given to this work is also the live one, so it was
read once and not used, and the signed-in backend journeys ran in CI only.

### Questions that change how the product behaves

| Question | As it is now |
|---|---|
| Should a schedule of more than 3,500 visits go to Google Sheets in several files? | **Decided January 2, 2027: yes, and email them.** Built: up to three sheets, 10,500 visits, and one email with a link to each to whoever asked (`convex/scheduleExport.test.ts`) |
| Should branches be released? | **Decided January 2, 2027: not yet.** Built, tested, off |
| What does writing help in Inbox cost? | **Decided January 2, 2027: 1 credit.** On card `2027-01a`. Off until `BILLING_RATE_CARD=2027-01a` is set on the live backend, after it has this card |
| Should all of a client's text be kept? | **Decided January 2, 2027: yes.** Built: up to 4,000 characters, links taken out. Texts from before have only their first 200 and say so |
| A company moves to another HighLevel account. Should its old conversations follow? | **Decided January 2, 2027: as it is.** They stay with the old connection, to read, and can't be answered through the new one |

### Known limits

- HighLevel's custom fields aren't read, and its history is read 30 days back unless the Owner chooses 90 days or a year.
- What a note says is read with fixed English wording. What the rules don't understand stays on the client as it was written.
- Texts a company sends from the Quo app itself aren't stored, so an agent doesn't know of them.
- Care keeps the first 400 to 800 characters of an entry. `read_opportunity` cuts at 1,500 characters without saying so.
- An agent chat shows up to 240 messages and Company Chat 600. Agents are given the last 14, Company Chat the last 40.
- Google Calendar shows the next 1,000 visits in 60 days. Retention's and Quality's yearly figures are worked out from 2,000 records.
- Team payments are added up to about 5 MB of records, which is six weeks of 400 cleaners paid weekly. Past that the screen says so.
- An agent's work whose worker is killed is found after 15 minutes. Until then it says it is working.
- If the first job that ends access at Google or Intuit dies, it isn't asked again. An inbox's card says what to do; Google's tools and
  QuickBooks don't.

### Next, in order

1. Merge this work once its checks pass in CI, which also runs the signed-in journeys this machine couldn't.
2. Set up the test backend with test keys. It unblocks most of the "Left" column above.
3. One real trial, one real text with STOP, one test-mode payment with a refund, one mailbox. Record each here.
4. The backup rehearsal.
5. One pilot company, watched daily, then look at this matrix again.
