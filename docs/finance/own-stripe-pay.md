# Contractor pay from the company's own Stripe account

The owner chose this on December 30, 2026: "build it the way BookingKoala does". The cleaning company turns on Stripe Connect in its own account and gives Selestial a restricted key. Its contractors' payout accounts live there, and each is paid from its balance. Selestial never holds the money, charges no bank and takes no fee.

**It is off everywhere** until the settings below are set. The Owner's guide is [own-stripe-pay-owner.md](own-stripe-pay-owner.md). The older way, over Selestial's account ([connect-pay.md](connect-pay.md)), stays off. A company open to both uses its own account, and a run already charged the older way still finishes there.

## Settings (Convex, per deployment)

| Name | What it is |
| --- | --- |
| `COMPANY_STRIPE_PAY` | The company IDs it is open to, separated by commas, or `all`. Unset: nobody |
| `COMPANY_STRIPE_PAY_SEND` | `live` on production, `test` anywhere else. Unset (the default) stops every new payment at once. Reading carries on |
| `COMPANY_STRIPE_PAY_MAX_RUN_CENTS` | The most one run can pay. Default $10,000 |
| `MAILBOX_TOKEN_KEY` | Already set for connected inboxes. It seals the keys. Without it no key is ever taken |

`APP_ORIGIN` is also needed, so Stripe knows where to send contractors back. Production takes only live keys, and every other backend only test ones.

## The key

- **Restricted only.** A full secret key (`sk_`) is refused. Stripe asks integrations not to take those (docs.stripe.com/stripe-apps/plugins/decide-migration).
- **What it may do:** Accounts, Account Links and Transfers: Write. Balance: Read. BookingKoala asks for the same three and more. Selestial needs no access to charges, customers or payouts.
- **Kept** in `companyStripes`, sealed with AES-256-GCM and bound to that company and that account. No query returns it, and it is in no log, event, notice, export or scheduled step. Replacing or disconnecting it takes effect at once.
- **Refused accounts:** Selestial's own, one another company here uses, and any that Selestial opened for a company's customer payments. Stripe doesn't let an account under another platform's controls use Connect (support.stripe.com, "Platform controls for connected accounts"). The account customers pay into is accepted once the company signed in with its own and Stripe reports that no platform controls it (`stripeAccounts.controlled` is false, docs/finance/stripe-sign-in.md). Both companies connected on December 30, 2026 have the kind Selestial opened.
- **Checked** when it is saved: the balance and the lists are read, and the first contractor's empty payout account is made. Only that proves the key may write and that Connect is on. It costs nothing until someone is paid.

## One run, step by step

1. The Owner approves it. Every job in it is reserved in the same transaction.
2. When its time comes, the approval, each contractor and the balance are checked again. If the balance doesn't cover all of it, nobody is paid and everyone is owed again.
3. Each contractor is paid by one Stripe transfer under its own key. A lost answer is looked for before anything is asked again, so nobody is paid twice.
4. If the balance runs out part way because it was spent on something else, whoever is left is owed again.
5. Runs from one balance go one after the other.
6. For 65 days Stripe is asked whether a payment was taken back. If so, it is owed again and the Owner is told.

"Sent" means Stripe put it in the contractor's payout account. Only the Owner's own word makes it paid.

## When something is wrong

| What | What to do |
| --- | --- |
| The Owner sees what to do in Stripe | Their key, or Connect, needs them. Selestial can't fix it. They press **Check again** when it's done |
| Their key stopped working around a run | A run about to begin stops and says so. One part way waits, and goes on by itself once they paste a new key of the same account. If that takes more than 20 hours, a payment that was already asked for and never made is owed again instead |
| A contractor's payout account was deleted in the company's Stripe | Only they are left out, and the key isn't blamed. They can't set up another by themselves yet: pay them by hand and tell support |
| "A contractor pay run isn't moving" | See that `COMPANY_STRIPE_PAY_SEND` is still set. Otherwise the company's key was removed or changed: the Owner connects the same account again, and the run carries on |
| Stop everything | Unset `COMPANY_STRIPE_PAY_SEND`. A payment already asked for is followed to its end |

## Who answers for what

The company does. Its contractors' accounts are made with the company as the one who pays Stripe's fees and covers losses, which it accepts in Stripe's own setup. Who files the contractors' 1099s is a question for the company and its accountant: Selestial and Stripe don't by default.

## Before the first real company

- [ ] The wording of this, and that companies may give Selestial a key, read by the owner's lawyer. The terms and privacy pages say nothing about it yet.
- [ ] A practice run in Stripe test mode with a real restricted key. Everything here has been tested only with Stripe replaced. Not yet seen: that these four permissions are enough, and Stripe's exact words when Connect is off or its profile isn't finished.
- [ ] `COMPANY_STRIPE_PAY` with that one company, then `COMPANY_STRIPE_PAY_SEND=live`, by the owner's go-ahead.
- [ ] The first run is one contractor and a small amount.

Not built: recurring autopay from a company's own account. Every run needs the Owner's approval.
