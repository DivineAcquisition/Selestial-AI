# Recurring: how it is built

One place for every repeating client, over the two kinds of plan the app already had.

| | Clients plan (`servicePlans`) | Sales plan (`recurringPlans`) |
|---|---|---|
| Made by | The office in Clients, online booking, an import | A confirmed booking, a proposal, a contract's site |
| Books ahead | 28 days, `servicePlans.bookAll` | 56 days, `plans.sweep` |
| Linked to visits by | `jobs.planId` | `planVisits.jobId` |
| Billed by | By hand, each visit, or a month on its own date | By hand, one draft a month for the visits done, or the contract's fee |

Neither was replaced. Each keeps its own scheduler, its own rules and its own writer. Recurring adds a list over them.

## The pieces

| Piece | What it is | What it may write |
|---|---|---|
| `recurringPlanIndex` | One row for each plan, named `service:<id>` or `sales:<id>`, with what a list needs | Itself, from the plan |
| `recurringDirty`, `recurringSweep.refresh` | A plan that changed asks for its row to be worked out again, in a step of its own | The row, its counts, its issues |
| `recurringCounts` | A company's totals in 16 parts, so many changes at once don't wait for each other | Itself |
| `recurringIssues` | What needs a person: one row for each cause and period, so the same problem is one line however often it is found | Itself |
| `recurringControls` | What may run, each switch with who changed it and why | Only the Owner, or Selestial after a restore |
| `recurringChanges.preview` | What a change would do, before it is made | Nothing |
| `recurringEnroll` | A plan set up in four saved steps and started once | The draft; then the plan, through `makePlan` |
| `memberships*` | Offers, versions, members, and a month's visits counted by entries | Their own tables |
| `recurringMoney`, `moneyChecks`, `moneyDifferences` | Revenue's invoices and payments, read; and a check that adds each one up again | What it found |
| `planLinks`, `planAsks` | A client's own page, and what they asked for on it | A request for a person |
| `recurringHealth`, `recurringRecovery` | For Selestial's staff | The same steps the schedule runs; a switch |

## Rules it keeps

1. **One writer for each thing.** A pause from Recurring is `servicePlans.pause` or `plans.pause`, the same functions the client's
   page and agents use. The index bills, books and charges nothing.
2. **Revenue is the only ledger.** Recurring stores no balance. `recurringMoneyDays` is worked out from payments and refunds and can
   be thrown away.
3. **A change is bound to what was shown.** It carries the plan's revision and the visits that were on the screen. If either
   changed, it is refused and the person looks again.
4. **Nothing is read into a plan.** How often it comes, a stored card, a deposit or the word "monthly" never mean a card may be
   charged. Only the client's own permission does.
5. **Booked is not expected.** A booked visit is a record. A later day is worked out, says "Expected", and is never shown to a client.
6. **Off means off.** Without `RECURRING_WORKSPACE`, or for a company it isn't open for, no hook writes a row and no page opens.

## Following a change

`servicePlans.pause` → the plan and its visits change and are announced as before → `markService` leaves one `recurringDirty` row →
`refresh` reads the plan, works the row, counts and issues out, and sets `checkAt` for when time alone would change them (the next
midnight on the company's clock, or three days before the next visit). Every 10 minutes `sweep` takes rows whose step was lost and
plans whose `checkAt` has come.

The row can always be made again. `convex/recurringFuzz.test.ts` does it after every step of a random office and compares.

## Names and dates that differ underneath

Clients plans end and resume on the first day *without* service and *with* it. Sales plans keep the last day, included.
`lib/recurring/sources.ts` turns both into: last day with service, included; pause from its first day until the day service
starts again. A plan paused from a later day is running until that day.
