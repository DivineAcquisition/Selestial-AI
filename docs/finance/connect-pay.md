# Contractor pay over Stripe Connect

> Superseded as the way forward on December 30, 2026: a company pays from its own Stripe account ([own-stripe-pay.md](own-stripe-pay.md)). This stays off.

An Owner pays independent contractors by bank transfer from **Finance → Team Pay → Pay run**. The company's own bank is charged once for exactly that run, and each contractor is paid from that charge. This is the operator's runbook. The Owner's guide is [connect-pay-owner.md](connect-pay-owner.md), and how the page looks is in [pay-run-page.md](pay-run-page.md).

**It is off everywhere** until the four settings below are set on a deployment. With none of them set, nothing on the page mentions bank transfers.

This replaced Stripe Global Payouts as the way forward on December 29, 2026, by the owner's choice. The Global Payouts code ([company-ach.md](company-ach.md)) is still there, off, and works only for a company an operator has configured. Recurring autopay works only with it: over Connect every run needs an Owner's own approval, because approving is what allows the charge.

## What the owner decided, and what stayed

| Rule | Now |
| --- | --- |
| No automatic bank withdrawals | **Changed.** A company's bank may be charged, but only for a run its Owner just approved, for the amount and bank shown |
| No company money in Selestial's balance | **Changed.** It passes through, in a Stripe account kept only for this |
| No mixing of companies' money | Kept. Every payment names that company's charge, and Stripe refuses more than is left of it |
| No taking from contractor pay | Kept. The fee is charged to the company on top of pay, and pay already sent is never taken back |
| Nothing says "paid" because Stripe accepted it | Kept. Only the Owner's own confirmation does |

## One run, step by step

| `collection.state` | What is true | What happens next |
| --- | --- | --- |
| `ready` | Approved. The bank hasn't been asked | At its time everything is checked again. Any change stops the run and nothing is charged |
| `asked` | Stripe was asked, and hasn't answered | It is searched for. It is asked again only under the same key, and never after 20 hours |
| `processing` | On its way from the bank, about 4 business days | Read every few hours |
| `held` | Cleared | Waits until 9:00 in New York, 2 bank days after the day it cleared, then is read once more |
| `paying` | Contractors are being paid, one at a time | Before each: the charge still stands, Stripe says they can be paid, nothing about them changed |
| `returning` | Someone wasn't paid, so their share goes back | One refund to the company's bank |
| `done` | Finished | The charge is still looked at for 65 days, in case the bank takes it back late. If someone reverses a contractor's payment at Stripe, that money goes back to the company too |
| `failed` | The bank refused, or Stripe did. Nobody was paid | All of it is owed again |

Every five minutes a sweep picks up any run that should have moved and didn't, so a lost step never leaves money waiting. If the Owner cancels, or removes the bank, while a charge has no answer, the bank is never asked again: Stripe is only searched, and a charge that did go through is found and given back.

If the bank takes the money back **after** contractors were paid, they keep it. The company owes that amount, no new run can start, and staff get a high-severity incident.

## The fee

The company pays two things on top of the pay, charged with it and shown before it approves (`convex/lib/finance/connectFees.ts`): a **transfer fee** of 1% of the pay, from $2 to $6, and **what Stripe charges to pay the contractors**, passed on as it is. They are set so contractor pay never costs Selestial anything.

| What Stripe charges Selestial | Covered by |
| --- | --- |
| Charging the bank: 0.8%, at most $5.00. Kept even if all the pay goes back | The transfer fee, always. When very small payments to many people make 1% too little, the fee is what Stripe takes |
| Confirming a bank when it is connected: $1.50 | What is left of the transfer fee, within the first runs |
| Sending contractors' pay to their banks: 0.25% and 25¢ each time | Passed on, in every run |
| Each contractor paid in a month: $2.00 | Passed on, once a month for each of them |
| A charge the bank refuses: $4.00 | Added to that company's next run |
| A charge the bank takes back: $15.00 | Added to what the company owes, or to its next run if nobody had been paid |

Two contractors owed $580.00: $5.80 and $5.95 the first time in a month, $5.80 and $1.95 after that.

**The $2 a month.** Stripe counts a contractor in the month it sends money to their bank, the bank day after Selestial pays them. A run carries the $2 for the month it expects to pay in, and `connectPayees.months` keeps which run did. When they are really paid, `countMonth` settles it: if the bank was slow and it is another month now, the $2 moves to it, and if no run was charged for that month, it goes on the company's next run. A run whose charge came to nothing never counts.

Fees aren't returned once the bank is charged, even for someone who then isn't paid. Their $2 stays paid for, this month or a later one.

Prices were read on December 29, 2026. Look again if Stripe changes them, and check the first Stripe invoice against this table.

## Settings (Convex, per deployment)

| Name | What it is |
| --- | --- |
| `CONNECT_PAY_KEY` | A restricted key made **only** for contractor pay. By the owner's decision of December 30, 2026 it may belong to Selestial's main Stripe account. It is never `STRIPE_SECRET_KEY` itself: a live key that is the same one is refused. A key that doesn't say which account it belongs to is always refused |
| `CONNECT_PAY_COMPANIES` | The company IDs it is open to, separated by commas. Unset: nobody |
| `CONNECT_PAY_SEND` | `test` or `live`, matching the key. Unset (the default) stops every charge, payment and return at once. Reading carries on |
| `CONNECT_PAY_LIVE_URL` | The exact URL of the one deployment that may use real money. A test key is refused there and on the production backend, and a live key everywhere else |
| `CONNECT_PAY_MAX_RUN_CENTS` | The most one run can charge. Default $10,000 |

`APP_ORIGIN` is also needed, so Stripe knows where to send people back.

On the sandbox backend, `api.stripe.com` must also be listed in `SANDBOX_ALLOWED_HOSTS` (`docs/environments/02-sandbox.md`), or nothing reaches Stripe.

Use a restricted key. From Stripe's permissions reference, for the calls in `stripeConnectPay.ts`:

| Access | For |
| --- | --- |
| Write | Customers, Checkout Sessions, PaymentIntents, Charges (refunds are under it), Transfers, connected accounts, account links, login links (`edit_link_write`) |
| Read | SetupIntents, PaymentMethods, Balance (what Stripe took for a charge), and the balance settings (whether payouts are manual) |
| None | Everything else, payouts above all |

This list hasn't been tried with a real restricted key yet. Try it in the new account's own sandbox first.

**Changing the key.** Another key of the **same** Stripe account can replace it at any time. A key of **another** account can't: every connected bank and contractor account lives in the first one and would have to be set up again. Never change accounts while a run is between approved and done. If it happens, each run waits, because it remembers which account it was charged in (`sameSetup`), nothing is asked of the other one, and staff get the "isn't moving" incident. Put the right key back and it carries on by itself.

## The Stripe account

Contractor accounts are made with `fees.payer` and `losses.payments` both `application`: Selestial answers for them. Stripe says to do so whenever the charge is made on the platform and the money is then transferred, and says of the other way that "the actual behavior can conflict with your settings" (docs.stripe.com/connect/configuration-migration-guide). Until December 29, 2026 this code asked Stripe to answer for them, and this page said they were free. Both were wrong. Nothing was live.

What that means for the account that owns the key:

- **Its Connect platform profile** must accept responsibility for losses on contractor accounts. Selestial never takes money out of one, which is what would make a loss.
- **Its payouts must be manual.** The company's money sits in this account for two bank days after it clears. Automatic payouts could send it to Selestial's own bank before contractors are paid or it is returned. Selestial asks Stripe before every charge: if payouts aren't manual the run stops, nobody's bank is charged and staff are told. It keeps asking while money waits.
- **Stripe doesn't file these contractors' 1099s.** Who does, Selestial or each cleaning company, is a question for an accountant.

## In Selestial's main account

The money companies pay for contractors then waits beside Selestial's own income. What keeps them apart (`convex/lib/finance/connectRuns.ts` `setAsideCents`):

- **What is contractors'** is counted from when a bank is asked until Stripe confirms the money left. It may say too much, never too little. The random-failure test checks this against a stand-in balance after every step. It is read from the runs, not from the settings: pulling or changing `CONNECT_PAY_KEY` while money waits doesn't make it look free.
- **Withdrawing.** Staff, Finance shows "Contractors' money in Stripe". Leave at least that much. Stripe itself won't stop you.
- **Partner payouts** wait until Selestial's own money covers them. Released together, each also counts the others that may be on their way (`convex/partners.ts` `payoutFits`), so they go one after the other. One that waits is tried again within minutes at first, then every hour.
- **Revenue.** Contractor pay is left out of the monthly figures. That needs `STRIPE_SECRET_KEY` to be able to read charges, refunds and disputes. If it can't, the month is still read, and Staff, Finance says that contractor pay's refunds and disputes may be counted.
- **Chargebacks.** One on contractor pay is the pay run's to deal with. It is never taken for a dispute about a plan.

Two things a separate account would avoid, and this can't: a refund or dispute on a plan can take money from the same balance, and if Stripe ever restricts this account, plans and contractor pay stop together. If a transfer finds too little money, that person isn't paid and is owed again.

## Before any real company

- [x] Whether passing other companies' payroll money through Selestial needs a license: the owner says it doesn't (December 29, 2026). Nobody else has confirmed it.
- [x] Whether Stripe allows this use: the owner says Stripe approved it by giving the platform access (December 29, 2026). It isn't in writing here.
- [x] Who pays the fees: the company does, all of them (above).
- [x] Which Stripe account: Selestial's main one, by the owner's decision (December 30, 2026). Read that day in live mode: Connect in use, ACH Direct Debit and transfers active, payouts manual. A separate account still works, and is safer: see below.
- [ ] A restricted key for it, made by the owner and put in Convex by them. Never sent in a message.
- [ ] Its business description in Stripe says what Selestial does now, contractor pay included. On December 30 it said "software as a service to concrete businesses".
- [ ] Stripe's approval of this use, in writing.
- [ ] Who files the contractors' 1099s. Stripe doesn't.
- [ ] A full review of the code that collects, pays and returns money, by someone who didn't write it.
- [ ] Selestial can cover a run that bounces after contractors are paid, and there is an agreement that lets it collect from the company.
- [ ] Terms and the privacy notice cover it.

## When something needs a person

| Staff incident | What to do |
| --- | --- |
| A bank took back contractor pay after it was paid | Agree with the company how it settles. Then run `connectPay:settleOwed` with the company, the exact cents and the evidence. It moves no money and opens the company to new runs |
| A company's money wasn't returned | Look at the charge's refunds in Stripe. If none is there, and the charge wasn't disputed, return it by hand and tell the company. Then run `connectPay:settleReturn` with the run, the exact cents and the evidence |
| Contractors' money could leave Stripe by itself | In Stripe, open Settings, Payouts and set the schedule to manual. Check no payout has gone out since the money arrived. The incident closes by itself, and runs can be approved again |
| A contractor pay run isn't moving | Check `CONNECT_PAY_SEND` and `CONNECT_PAY_KEY` are still set, that the key is still one of the same Stripe account, and Stripe's status. Then search PaymentIntents for `metadata.selestial_run` with the run's ID. Selestial carries on by itself once Stripe answers |

A company can't be deleted while a run is unfinished or it owes money. Neither can be waived.

To stop everything: unset `CONNECT_PAY_SEND`. A run already cleared waits where it is and carries on when it is set again.

Never reverse a contractor's transfer to cover a bounced charge. If someone reverses one in Stripe, Selestial marks that pay as owed again and tells the Owner.

## What was checked, and what wasn't

Checked against **real Stripe test mode** on December 29, 2026, with this code: one $580 charge, a contractor paid $350 from exactly that charge, $230 returned for one paused midway, and no second charge, payment or return when three workers asked again at once. Also: a charge that bounces for too little money, a closed account and an unauthorized debit, and Stripe refusing more than was left of a charge.

**A whole run on the sandbox backend** (`terrific-avocet-835`), the same day, with a made-up company, two made-up contractors and Stripe's test money. The deployed code and its own timers did the work: $585.80 charged once ($580.00 of pay and a $5.80 fee), the charge cleared in about a minute, the hold was set for 9:00 in New York two bank days later, and $350.00 and $230.00 were paid from exactly that charge. Stripe took $4.69. The run was charged the earlier fee of 1% alone, which would not have covered the $5.95 Stripe bills at the end of the month for paying the two of them. The fee above does.

Three things in that run were not the way a person would do it. The bank and the contractors were set up through Stripe's API, because its bank page couldn't connect from the test machine and its contractor page asks a person to prove they aren't a robot. The approval ran the same code as the Owner's button, without the Owner's sign-in. The two-day hold was skipped. The practice company, the helper and the settings were removed afterwards.

`convex/teamPayConnect.test.ts` covers each rule with Stripe replaced. `convex/teamPayConnectFuzz.test.ts` runs it through random failures in random order and checks every dollar; `PAY_FUZZ_RUNS` and `PAY_FUZZ_FROM` widen it. `tests/team-pay/run.mjs` checks the screens.

An independent review on the same day found six defects, all fixed, each with a test: runs that could stop with money in them, a canceled run that could still charge the bank, and debts that weren't recorded.

**Not checked:** a person finishing Stripe's own bank and contractor pages (both open, with Selestial's name on them), what Stripe's first invoice says, a dispute after paying (Stripe replaced only), real money, and whether Stripe or the law allows this use.

## Known limits

- Stripe sends contractors' money on once a day. If someone's bank refuses it and Stripe tries again, Selestial pays that second 25¢.
- A company that never runs again never pays what was left for its next run, usually $20 at most.
- Only banks that can be confirmed at once on Stripe's page. Test deposits that take days aren't offered.
- Only business bank accounts. A personal one can take a charge back for 60 days.
- Stripe is read on a schedule, not told by a webhook, so a change can take a few hours to show. "Check with Stripe" asks at once.
- Only a contractor payment reversed in full at Stripe is noticed. One reversed in part isn't.
- Once Stripe has the pay, the time to reach a contractor's bank is Stripe's.
