# Contractor pay over Stripe Connect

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

The company pays **1% of the contractor pay in a run, from $2 to $6**, charged with the pay and shown before it approves (`convex/lib/finance/connectFees.ts`). It is set so contractor pay never costs Selestial anything.

| What Stripe charges Selestial | Covered by |
| --- | --- |
| Charging the bank: 0.8%, at most $5.00. Kept even if all the pay goes back | The fee, always. It isn't returned once the bank is charged |
| Confirming a bank when it is connected: $1.50 | What is left of the fee, within the first runs |
| A charge the bank refuses: $4.00 | Added to that company's next run |
| A charge the bank takes back: $15.00 | Added to what the company owes, or to its next run if nobody had been paid |
| Paying contractors, their accounts and their tax forms: nothing | Their accounts are made with Stripe handling pricing. Stripe says it charges "no Connect fees" for those, and a loss on one is Stripe's |

Prices were read on December 29, 2026. Look again if Stripe changes them. **Check the first Stripe invoice:** Stripe's own pages say contractor accounts made this way are free, but no bill has shown it yet. If they aren't, it is $2 a month for each contractor paid, plus 0.25% and 25¢ for each payout, and the fee has to go up.

## Settings (Convex, per deployment)

| Name | What it is |
| --- | --- |
| `CONNECT_PAY_KEY` | A secret or restricted key of a Stripe account used **only** for contractor pay. A live one is refused if it belongs to the same Stripe account as `STRIPE_SECRET_KEY`, or if that can't be told. In test mode the two may be the same |
| `CONNECT_PAY_COMPANIES` | The company IDs it is open to, separated by commas. Unset: nobody |
| `CONNECT_PAY_SEND` | `test` or `live`, matching the key. Unset (the default) stops every charge, payment and return at once. Reading carries on |
| `CONNECT_PAY_LIVE_URL` | The exact URL of the one deployment that may use real money. A test key is refused there and on the production backend, and a live key everywhere else |
| `CONNECT_PAY_MAX_RUN_CENTS` | The most one run can charge. Default $10,000 |

`APP_ORIGIN` is also needed, so Stripe knows where to send people back.

On the sandbox backend, `api.stripe.com` must also be listed in `SANDBOX_ALLOWED_HOSTS` (`docs/environments/02-sandbox.md`), or nothing reaches Stripe.

A restricted key needs write access to Customers, Checkout Sessions, PaymentIntents, Refunds, Transfers and Connect accounts, account links and login links, and read access to the rest of those.

## Before any real company

- [x] Whether passing other companies' payroll money through Selestial needs a license: the owner says it doesn't (December 29, 2026). Nobody else has confirmed it.
- [x] Whether Stripe allows this use: the owner says Stripe approved it by giving the platform access (December 29, 2026). It isn't in writing here.
- [x] Who pays the fees: the company does (above).
- [ ] A **separate live Stripe account** for contractor pay, with Connect and ACH Direct Debit turned on. Only the owner can open it: Stripe asks for their identity, their bank and their agreement.
- [ ] Ask Stripe who files the contractors' 1099s.
- [ ] Selestial can cover a run that bounces after contractors are paid, and there is an agreement that lets it collect from the company.
- [ ] Terms and the privacy notice cover it.

## When something needs a person

| Staff incident | What to do |
| --- | --- |
| A bank took back contractor pay after it was paid | Agree with the company how it settles. Then run `connectPay:settleOwed` with the company, the exact cents and the evidence. It moves no money and opens the company to new runs |
| A company's money wasn't returned | Look at the charge's refunds in Stripe. If none is there, and the charge wasn't disputed, return it by hand and tell the company. Then run `connectPay:settleReturn` with the run, the exact cents and the evidence |
| A contractor pay run isn't moving | Check `CONNECT_PAY_SEND` and `CONNECT_PAY_KEY` are still set, and Stripe's status. Then search PaymentIntents for `metadata.selestial_run` with the run's ID. Selestial carries on by itself once Stripe answers |

A company can't be deleted while a run is unfinished or it owes money. Neither can be waived.

To stop everything: unset `CONNECT_PAY_SEND`. A run already cleared waits where it is and carries on when it is set again.

Never reverse a contractor's transfer to cover a bounced charge. If someone reverses one in Stripe, Selestial marks that pay as owed again and tells the Owner.

## What was checked, and what wasn't

Checked against **real Stripe test mode** on December 29, 2026, with this code: one $580 charge, a contractor paid $350 from exactly that charge, $230 returned for one paused midway, and no second charge, payment or return when three workers asked again at once. Also: a charge that bounces for too little money, a closed account and an unauthorized debit, and Stripe refusing more than was left of a charge.

**A whole run on the sandbox backend** (`terrific-avocet-835`), the same day, with a made-up company, two made-up contractors and Stripe's test money. The deployed code and its own timers did the work: $585.80 charged once ($580.00 of pay and a $5.80 fee), the charge cleared in about a minute, the hold was set for 9:00 in New York two bank days later, and $350.00 and $230.00 were paid from exactly that charge. Stripe took $4.69, so $1.11 of the fee was left.

Three things in that run were not the way a person would do it. The bank and the contractors were set up through Stripe's API, because its bank page couldn't connect from the test machine and its contractor page asks a person to prove they aren't a robot. The approval ran the same code as the Owner's button, without the Owner's sign-in. The two-day hold was skipped. The practice company, the helper and the settings were removed afterwards.

`convex/teamPayConnect.test.ts` covers each rule with Stripe replaced. `convex/teamPayConnectFuzz.test.ts` runs it through random failures in random order and checks every dollar; `PAY_FUZZ_RUNS` and `PAY_FUZZ_FROM` widen it. `tests/team-pay/run.mjs` checks the screens.

An independent review on the same day found six defects, all fixed, each with a test: runs that could stop with money in them, a canceled run that could still charge the bank, and debts that weren't recorded.

**Not checked:** a person finishing Stripe's own bank and contractor pages (both open, with Selestial's name on them), whether contractor accounts made through that page are free, a dispute after paying (Stripe replaced only), real money, and whether Stripe or the law allows this use.

## Known limits

- Only banks that can be confirmed at once on Stripe's page. Test deposits that take days aren't offered.
- Only business bank accounts. A personal one can take a charge back for 60 days.
- Stripe is read on a schedule, not told by a webhook, so a change can take a few hours to show. "Check with Stripe" asks at once.
- Only a contractor payment reversed in full at Stripe is noticed. One reversed in part isn't.
- Once Stripe has the pay, the time to reach a contractor's bank is Stripe's.
