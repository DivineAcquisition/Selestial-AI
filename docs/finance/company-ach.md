# Company-funded contractor ACH

> Superseded as the way forward on December 29, 2026: contractor pay goes over Stripe Connect ([connect-pay.md](connect-pay.md)). This stays off, and works only for a company an operator has configured.

An Owner pays independent contractors by US ACH from **the cleaning company's own Stripe Global Payouts account**, from Finance → Team Pay → Pay run. This is the operator's runbook. The Owner's instructions are in [company-ach-owner.md](company-ach-owner.md), and how the page is built in [pay-run-page.md](pay-run-page.md). Recurring autopay is a separate switch: [company-ach-autopay.md](company-ach-autopay.md).

It is a pilot, US and USD only, and **off by default**. Nothing here has been run against a real Stripe account (see "What is proven").

## What never happens

- Selestial never funds, holds, advances or pools pay. Its billing key, its Connect platform and other companies' accounts can't be reached from this code: every call uses the one restricted key stored for that company.
- No bank debit, no overdraft, no transfer from customer payments. A company's connected payments account (Connect or Square) gives no authority to pay anyone.
- No deduction from a contractor. The fee buffer is a funding threshold. It is never sent, charged or booked.
- No second request for the same payment. Each payment has one operation key, one request and, after that, only reads.
- Recurring autopay is its own switch, `ACH_AUTOPAY`, and never needed for a one-time run.
- Reminders (`saveSchedule`, `payReleaseSettings`, `remindSweep`) never select, approve or pay.

Code can't settle who is liable for returns, reversals or a negative balance. That is the company's agreement with Stripe. Do not tell a company that Selestial has no legal exposure.

## The money rule

Whole US cents throughout (`convex/lib/finance/achFunding.ts`, `fundingFor`):

```
contractorPayCents     = sum of eligible unpaid approved amounts
feeBufferCents         = reserveCents × transfers
requiredAvailableCents = contractorPayCents + feeBufferCents
shortfallCents         = max(0, requiredAvailableCents + heldCents − clearedAvailableCents)
```

`heldCents` is what the same account already owes to runs that have started, and to transfers whose answer was lost. With nothing held it is the plain formula. Example with a $2 buffer: $350 and $230 need **$584.00**. At $584.00 two transfers go, for exactly $350 and $230. At $583.99 nothing is requested and the shortfall reads $0.01.

## Configuration

Names only. Never put a value in source control, a ticket, a chat or a log.

| Variable | Where | What it is |
|---|---|---|
| `ACH_CONFIG_<companyId>` | Convex deployment | JSON: company, deployment, account, mode, buffer, run limit and each contractor's destination |
| `ACH_KEY_<companyId>` | Convex deployment | The company's own restricted key. Only `rk_test_…` or `rk_live_…` matching the mode is accepted |
| `ACH_SEND` | Convex deployment | `test` or `live`. **Unset is the emergency stop for every company on the deployment** |
| `ACH_LIVE_URL` | Convex deployment | The exact URL of the one deployment allowed to send live. A sandbox sender is refused there |

```json
{
  "company": "<companyId>", "deployment": "https://<deployment>.convex.cloud", "account": "fa_<account>", "mode": "test",
  "reserveCents": 200, "maxRunCents": 100000,
  "destinations": { "<cleanerId>": { "recipient": "acct_<recipient>", "bank": "usba_<bank>", "preference": "<payoutPreferences id>" } }
}
```

Safe defaults: everything unset, so the route is closed. Any part missing, malformed, for another company or for another deployment closes it, and the Owner's checklist says which part (never its value). A run is limited to 50 contractors, 150 jobs each and `maxRunCents` including buffers. That is a per-run limit, not a daily one.

**Why an operator does this.** Stripe's permissions for Stripe Apps list `payout_intent_*` and `recipient_verification_*`, and no financial-account permission, so an app-issued restricted key could not read the balance this depends on (checked December 28, 2026). Until Stripe offers an authorization that covers it, setup is operator-assisted and labelled "Pilot setup" in the product. Owners are never asked for a key or a bank number.

## Setting up a company

1. Get the approvals under "Before any live pilot". Start with a Stripe **sandbox** and a separate Convex deployment. Never load sandbox keys into a deployment that holds real pay records.
2. In the company's Stripe account: a `storage` financial account, open, US, holding USD. Set its metadata `selestial_company` to the Convex company ID.
3. For each contractor, a v2 recipient account with `configuration.recipient.capabilities.bank_accounts.ach` active and a US bank payout method (`usba_…`) marked eligible for payments. Set the recipient's metadata `selestial_company` and `selestial_cleaner` to the Convex IDs. Confirm their identity and bank ownership independently.
4. In Selestial the contractor chooses direct deposit and the company confirms it. That record's ID is the `preference`. A new preference needs a new check and a new entry.
5. Create a restricted key in the company's account: financial accounts read, payout intents read and write, payout methods read, accounts read. Store it as `ACH_KEY_<companyId>`.
6. Set `ACH_CONFIG_<companyId>`, then `ACH_SEND=test`.
7. As the Owner, open Pay run and choose **Check with Stripe**. All five steps should read Done.

## How a run goes

1. **Review** (`payRelease.preview`). The confirmation starts unchecked and is tied to a fingerprint of the company, Owner, deployment, mode, account, schedule, each recipient, bank and last four digits, each earning, amount and tip, pauses, currency, buffer and limit. "Send now" needs a balance confirmed in the last 15 minutes that covers the whole run. A scheduled run (up to 30 days, on the company's clock) may be approved ahead of the funds and shows a projected shortfall.
2. **Approve** (`payRelease.release`). One transaction makes the run, its payments with operation keys, and reserves the jobs and tips. A repeated click returns the same run. The same key with anything else in it is refused.
3. **Check funds** (`checkBalance`, `beginAch`). When its time comes the company's *lane* is taken: one check or one transfer at a time. Stripe is asked about every contractor and then the balance. Short by a cent, or unknown: nothing is sent, everyone is owed again, the Owner is told. A contractor who was paused, changed bank or lost ACH is left out and owed again, and the rest go on.
4. **Send each** (`authorizeAch`, `sendAch`). The balance is read again before every transfer, and the last check and the mark "requested" are one transaction. More than an hour after its time, nothing starts.
5. **Follow** (`pollAch`). After 5 minutes, hourly for 12 hours, then daily for 90 days, whether or not sending is on.

| The Owner sees | It means |
|---|---|
| Scheduled, Checking funds | Not requested |
| Processing | Stripe accepted it. It has not left the account |
| Sent | Stripe says `posted`: it left the account. **Not** proof the bank credited it |
| Receipt confirmed | The Owner said so. Nothing else sets this |
| Needs attention | Stripe `requires_action`: failed, returned or waiting. It can still be retried in Stripe, so pay stays reserved |
| No answer yet | The request may have gone. Reserved, never resent |
| Not sent, Canceled | Never requested, or refused by Stripe with nothing on its list. Owed again |
| Returned | Came back and was canceled for good. Owed again but **paused** until the Owner reviews it. A receipt already confirmed keeps its record |

## Recovering

- **Worker died before a transfer was authorized.** Nothing was sent. The lane times out (2 minutes for a transfer, 5 for a check) and the work is picked up again.
- **No answer.** `findAch` searches the company's own payouts for the operation key (metadata `selestial_operation`) at every poll. The Owner can also paste the payout ID from their Dashboard. It is linked only if the account, contractor, bank, amount, currency, mode and key all match.
- **Stripe's full list shows nothing, days later.** Open a case with Stripe. With their written confirmation that the request was never created, run the internal `payRelease.releaseUnanswered` with the payment ID, its operation key and the case as evidence. It refuses within 3 days, or without a full search in the last day. The pay comes back paused. There is no resend.
- **Failed or returned.** Don't retry it in Stripe: that would send it again while Selestial prepares a new one. The Owner chooses *Stop for good*, which cancels the intent and moves no money. Then find out why, resume the pay, and approve a new run.
- **Two payouts under one key.** Neither is linked. Treat it as an incident and call Stripe.

## Stopping, and rolling back

Unset `ACH_SEND`. Every transfer not yet requested is refused at its last check, including the rest of a run in progress, and owed again. Requests already made carry on at Stripe, and status checks, recovery and stopping a failed transfer keep working. Keep `ACH_KEY_*` and `ACH_CONFIG_*` in place until nothing is Processing, Sent or No answer: they are needed to read. For one company, change only its `ACH_CONFIG_*`. For a real emergency also use Stripe's own controls.

To roll back the code, first unset `ACH_SEND` and wait until no run is Scheduled or Checking funds. Every schema change is an added table or an optional field. The earlier code ignores them but would refuse documents whose `route` or `adapter` it doesn't know, so export and keep those runs before removing the schema.

## Monitoring

- Alerts are in the app, to Owners only, once per problem, with no name or amount: run not sent, part not sent, no answer, needs attention, came back, bank details changed.
- Watch Convex logs for failures of `payRelease:*` and `payAch:*`. Watch for payments with `provider.state` `uncertain` and no `ref` older than an hour, and for `achLanes` rows held past `until`.
- Not built: email or text alerts, and Stripe webhooks. Polling means a return can take up to an hour to show on the first day, and a day after that.

## Fees and reconciling

Verified in Stripe's documentation: Stripe charges a fixed fee per payout and **deducts it from the balance funding the payout**. An intent reports `estimated_fees`. Fees can take up to 96 hours to show in balance reports.

Not verified, so confirm for each company: the actual US ACH price (stripe.com says "starting at $0.50 per payout"), any allowance, fees for returns, separate invoices, and whether a fee is given back.

Monthly: open the company's Stripe statement, compare each run's transfers by reference, then enter the actual fees with **Enter from statement** on the run. Until then the run says "Not known yet" and shows Stripe's estimate as an estimate. There is no automatic fee import.

## Stripe contract used

API version `2026-12-16.endive`, checked December 28, 2026: [PayoutIntent create](https://docs.stripe.com/api/v2/money-management/payout-intents/create), [list](https://docs.stripe.com/api/v2/money-management/payout-intents/list), [cancel](https://docs.stripe.com/api/v2/money-management/payout-intents/cancel), [financial account](https://docs.stripe.com/api/v2/money-management/financial-accounts/retrieve), [payout method](https://docs.stripe.com/api/v2/money-management/payout-methods/retrieve), [account](https://docs.stripe.com/api/v2/core/accounts/retrieve), [sending and returns](https://docs.stripe.com/global-payouts/send-money), [app permissions](https://docs.stripe.com/stripe-apps/reference/permissions). ACH is requested with `to.payout_method_options.bank_account.preferred_networks: ["ach"]`. The PayoutIntent list has no filter, so recovery reads back until a day before the request when the list is seen to run newest first, and otherwise up to 1,000 payouts, and says when it couldn't read far enough.

## What is proven

Tests run the real backend with Stripe replaced at the network boundary (`tests/fakeStripeAch.ts`). They show what Selestial does with each answer. They do **not** show that Stripe accepts a company, a contractor, this key or this arrangement.

```
npx vitest run convex/lib/finance/stripeAch.test.ts convex/teamPayAch.test.ts convex/teamPayRelease.test.ts convex/teamPayScreens.test.ts
ACH_FUZZ_SEEDS=11,12,13 npx vitest run convex/teamPayAch.test.ts -t "Any order"
node tests/team-pay/run.mjs <screenshot-folder>
```

After changing a Pay run query, record the screens' answers again: `TEAM_PAY_SCREENS_OUT=tests/fixtures/teamPayScreens.json npx vitest run convex/teamPayScreens.test.ts`.

### Sandbox acceptance, still to do

With Stripe's test banks (routing `110000000`): `000123456789` succeeds, `000111111113` returns, `000111111112` fails, `000666666662` stays processing.

1. The $584.00 run: two transfers, both with status and reference in Selestial, balance down by $580.00 and the fees.
2. The same run at $583.99: no payout in Stripe.
3. A scheduled run canceled, and one that sends.
4. A return and a failure: *Needs attention*, then *Stop for good*, then *Returned* or *Canceled* and paused.
5. Turn `ACH_SEND` off mid-run. Remove a contractor's ACH capability. Change a bank.
6. Confirm: the restricted key's permissions are enough and no wider; accounts accept the metadata; a bank method from another recipient is refused; `posted_at` is present on a returned intent; where fees post; the PayoutIntent list runs newest first.

## Before any live pilot

- [ ] Stripe confirms, in writing, this company's eligibility for Global Payouts and Treasury, and that a third-party platform may hold and use a restricted key from the company's account to create payouts. Their docs describe businesses paying from their own account and don't address a platform acting for them.
- [ ] Counsel has read the terms that apply to the company: fees, invoices, returns, reversals, negative balances, indemnity, and whether Selestial's role is regulated. Stripe's page calls the product best for businesses that hold their own licences.
- [ ] The company, not Selestial, is the account holder and pays every charge.
- [ ] Every sandbox step above, with evidence.
- [ ] Full CI green on the release commit.
- [ ] An operations owner for alerts, returns and monthly reconciling.
- [ ] Explicit authorization naming the company, contractors, limit and date. Then `mode: live`, `ACH_LIVE_URL`, and `ACH_SEND=live` last. One small run, reconciled, before a second.
