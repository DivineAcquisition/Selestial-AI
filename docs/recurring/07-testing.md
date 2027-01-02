# Recurring: how it is tested

| Kind | What it proves | Where | Run it |
|---|---|---|---|
| Functions, in memory | Rules, money, people, agents, on the app's own functions with stand-ins for Stripe, texts and email | `convex/recurring*.test.ts`, `memberships.test.ts`, `planLinks.test.ts` | `npm run test:recurring` |
| Random offices | The list, its totals and the visits stay true to the plans; the app's payments equal the bank's own list | `recurringFuzz`, `recurringMoneyFuzz`, `servicePlansFuzz`, `salesPlanFuzz` | `FUZZ_SEEDS=7 npx vitest run convex/recurringFuzz.test.ts` |
| A calendar and arithmetic of our own | 26 months of visits and every total are worked out without the app's code | `tests/recurringReference.ts` | With the functions |
| The real screens in a browser | What a person sees and presses, in seven sizes, and by keyboard | `tests/journey/recurring.journey.ts` | `npm run test:recurring:e2e` |
| A real database | Many clients, many people, the same thing at once | `tests/recurring/load.mjs` | `npm run test:recurring:load` |
| A backup | Every record back, the list the same when made again | `tests/recurring/restore.mjs` | `npm run test:recurring:restore` |
| The provider's own test mode | Nothing yet | | `npm run test:recurring:provider` says what it needs |

## Where tests may run

Only 127.0.0.1, in a container made for the run. The shared sandbox is refused: it passes some of what reaches it on to
production, whatever its name says. `tests/recurring/targets.mjs` refuses every other address without connecting, and refuses to start with a
real key beside it. `scripts/recurring-targets.test.mjs` shows both, with the production and sandbox addresses among those refused.

## The journeys

| | Scenario | Test |
|---|---|---|
| R01 | Online, every two weeks, a deep clean first, a deposit, reloads, two presses | `recurringMoney.test.ts` |
| R02 | First visit, the rest charged, a receipt, the next ones | `recurringMoney.test.ts` |
| R03 | Three plans from different places at one address | `recurringClients.test.ts` |
| R04 | An office every weekday, a crew, $3,500 a month, 30 days to pay | `recurringContract.test.ts` |
| R05 | Two addresses billed by the month: a skip, a visit moved past the month's end, a late finish | `recurringClients.test.ts` |
| R06 | $399, two visits a month: moved, skipped, used, paused, another version, ended | `memberships.test.ts`, `recurringMembers.test.ts` |
| R07 | A refused card, and recovery | `recurringMoney.test.ts` |
| R08 | The bank takes it and the answer is lost | `recurringMoney.test.ts`, `recurringMoneyFuzz.test.ts` |
| R09 | The office, a skip, an agent and the daily booking at once | `recurringClients.test.ts`, `load.mjs` |
| R10 | The service's price and work change; the client says no | `recurringClients.test.ts`, `recurringRefunds.test.ts` |
| R11 | A client's link: previewed, ended, out of date, forwarded, another address | `planLinks.test.ts` |
| R12 | A request, an agent, the Owner's stop, an outage | `planLinks.test.ts`, `recurringAgents.test.ts` |
| R13 | Two companies and every kind of person, over every function | `recurringRoles.test.ts` |
| R14 | Refunds, a dispute lost and won, the same notice again, an old pay link | `recurringRefunds.test.ts` |
| R15 | Permission, account, company or switch gone with a charge in the queue | `recurringRefunds.test.ts`, `recurringMoney.test.ts` |
| R16 | Yesterday's backup, today's bank | `recurringRestore.test.ts` |

## Provider sandbox

To be run with a Stripe test platform and a connected test account, before any real company is charged from Recurring:
a first payment that saves a card; an off-session charge; the same request key twice; a card that declines, one that needs the customer, one
that is replaced; a partial and a full refund; a dispute opened, lost and won; the webhooks for each, delivered twice and out of
order; the account disconnected with a charge in the queue; and `recurringRecovery:compare` against Stripe's own list.
