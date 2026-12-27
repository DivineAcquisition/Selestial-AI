# Inspections, client reports, monthly fees, margins and renewals

Phase 4. For Operate and Expand. Two features: `commercial_quality` (inspections and client reports) and `commercial_billing` (fixed fees,
each month beside its bid, renewals).

## What was there, and what connects it

| Area | Already there | Missing connection | What was done |
| --- | --- | --- | --- |
| Inspections | Quality's standards by company, service, client, property and visit; a note that "someone checked" | Results for each task, against the work due that day | `siteInspections`, one for each visit, built from the visit's own checklist. It satisfies the inspection the standard asked for |
| Issues | Quality cases, with an owner and a due date | Inspections opened none | All of a visit's issues go to one case, with who puts them right and by when. A case or Care complaint already open about the visit is joined, not repeated |
| Client report | Messages a person writes to a client | Nothing about the service | A month's report, previewed as the exact email, sent only by an Owner or Manager |
| Monthly billing | By the visit, or monthly for the visits done | One fixed price for the month | A third way to bill, agreed in the proposal and carried into the agreement |
| Margins | Bids, recorded time, expenses, invoices | Nothing compared them | Each site's month beside its bid |
| Renewals | One reminder 30 days before an agreement's renewal date | Earlier ones, editable, by contract | 90, 60 and 30 days unless changed, as one task. The agreement's own reminder stays quiet when the contract gives them |

## Rules

**Inspections**
- They are on the building's page, behind Shifts. Only the tasks due on that visit are listed. Each is Pass, Issue, Couldn't check or Doesn't apply, and finishing needs an answer for each.
- An issue needs words, a person and a date. A finished inspection isn't edited.
- How often to inspect is set in Quality › Standards, at any level. Any started visit can also be inspected.

**Client reports**
- Built from an allow list: visits, tasks, monthly and quarterly work, inspection results. Never costs, prices, pay, names of staff, inspectors' notes,
  case text or access details. A person can add a note.
- A month that isn't over counts only up to today.
- Sending checks that the report is still what was previewed. If anything changed, nothing goes. The company's sending rules and the client's
  recorded permission apply as to any message.

**Fixed monthly fee** (the Owner's decision of December 26, 2026: chosen on each contract)
- The proposal must say whether it is invoiced at the start or the end of the month, and whether a part month is billed by the day or in full. The client
  reads both, and the agreement repeats them.
- Every month is a draft invoice. The Owner issues it.
- One invoice for each contract and month (`feePeriods`). Running again, changing the fee or voiding the invoice makes no second one. After a void, the Owner
  can draft it again.
- Its visits are never invoiced on their own. Their price stays as the basis for the crew's pay.
- A site that starts or ends partway through a month updates that month's draft if nobody has touched it. An edited or issued invoice is left alone, and a
  task asks someone to check it.
- The fee isn't changed by skipped visits, closed days or a pause.
- One price for several sites stays undivided until the Owner divides it. Until then each site's money shows **Pending**. A month in which the sites
  weren't all in service isn't drafted: a task asks the Owner to divide the fee, and then each site is billed its part.
- A new fee starts with a later month, needs how the client agreed, and doesn't change the signed agreement.
- Not available with alternatives on the proposal, or for rental turnovers.

**A month beside its bid** (Owner only)
- Scheduled, earned, invoiced and collected are separate. A fixed fee is earned once its month is over.
- Hours come from the crew's own record. Labor is counted at the bid's hourly cost, so it compares with the bid. Recorded pay is shown beside it.
- Costs are recorded expenses linked to the property or one of its visits. In a month a site started or ended in, the bid's own costs are its part of the month.
- No margin shows while a time record is missing, no costs are recorded, the fee is undivided or the month isn't over. Each reason is listed. The Owner can say
  that nothing else was spent.

**Renewals**
- The end date is the signed agreement's. Until it has one, it is counted from the first day of service.
- Reminders are tasks inside the company. Recording a decision changes no price, date, visit or agreement, and tells the client nothing.

## Who can do what

| | Owner | Manager | Office |
| --- | --- | --- | --- |
| Inspect, name who fixes issues | Yes | Yes | Reads |
| Preview and send a client report | Yes | Yes | No |
| See fees, costs and margins; change or divide a fee | Yes | No | No |
| See end dates | Yes | Yes | Yes |
| Edit reminders, record a decision | Yes | Yes | No |

## Release and rollback

- Live for Operate and Expand when merged, and in the plan comparison.
- New tables: `contractFees`, `feePeriods`, `contractRenewals`, `siteMonths`, `siteInspections`, `clientReports`. New optional field `invoices.contractFee`. New value
  `fixed_monthly` for a recurring plan's billing. No existing record is rewritten.
- To withdraw it: `built: false` on the two features. New fixed fees, inspections, reports and decisions stop. **Contracts already on a fixed fee keep being drafted
  each month**, because their clients still owe it, and so do reminders.
- Don't revert the code while a contract is on a fixed fee: its visits would have no price model, and an older version can't read its billing value.
- The commercial and office agreements gained one clause, used only when a fixed fee is entered. Every other agreement reads as before.

## Limits

- Drafts and reminders are checked every 6 hours. This month and the two before it are drafted; older ones are a person's to bill.
- Site photos can't be attached to an inspection yet. The crew's photos for each task are counted beside it.
- A payment on an invoice shared by several sites is shown for a site only once that invoice is paid in full.
- An agreement's signed date can differ from the first day of service, so record it on the agreement.
- Screens: [money, report and renewal](screens/contract-money.png), [an inspection on a phone](screens/inspection-phone.png), [the client's report](screens/client-report.png).
