# Paying contractors from your own Stripe

For company Owners. Selestial opens this company by company, so you may not see it yet.

## Set it up once

In Finance → Team Pay, open **Bank transfers**.

1. **Turn on Connect in your company's Stripe.** In Stripe, open Connect and press Get started. Choose that buyers purchase from you, sellers are paid individually, Stripe hosts their sign-up, and they use the Express Dashboard. Stripe can take up to 2 days to say yes.
2. **Make a restricted key.** In Stripe, open API keys and choose Create restricted key. Name it Selestial. Set Accounts, Account Links and Transfers to **Write**, and Balance to **Read**. Leave the rest on None.
3. **Paste it in Selestial.** It is locked away and never shown again.

Use a Stripe account your company opened itself. Stripe doesn't let the one Selestial opened for your customers' payments pay other people. If you use BookingKoala with Stripe, that account usually works.

One account can do both. In Finance → Payments setup, press **Use my own Stripe account** and sign in, if Selestial has opened that for you. Your customers then pay into the same account your contractors are paid from.

Then press **Send the link** beside each contractor. They add their bank on Stripe's own page. Nobody types a bank number into Selestial.

## Keep the money there

Contractors are paid from your Stripe balance, and Stripe usually sends that to your bank every day. Set your payouts to manual in Stripe, or add money a few days before you pay.

## Pay a run

Press **Pay them**, untick anyone who shouldn't be in it, read it once more, tick the box and approve. It goes at once, or on the day you pick. It usually reaches their bank within 2 business days.

If your balance doesn't cover everyone, nobody is paid and they all stay owed. A payment that has gone out can't be called back.

## What it costs

Nothing from Selestial. Stripe charges your account 0.25% of the pay, 25¢ for each contractor, and $2 for each contractor the first time they're paid in a month. Your contractors get the full amount.

## Changing the key

Press **New key** and paste one from the same account. To stop, press **Disconnect**, then delete the key in Stripe too.
