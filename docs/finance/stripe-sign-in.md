# Signing in with the Stripe account a company already has

Until now Selestial opened a new Stripe account for every company, and Stripe doesn't let an account a platform opened pay other
people. With this, an Owner signs in with the account their company already has. Customers pay into it, and contractors can be paid
from it (docs/finance/own-stripe-pay.md).

It is off until `STRIPE_CONNECT_CLIENT_ID` is set. Without it nothing changes for anyone.

## What happens

1. Finance › Payments setup, **Use my Stripe account** (`stripeSignIn.start`). Only the Owner, never Selestial Support.
2. They sign in at Stripe and agree (OAuth, `scope=read_write`).
3. Stripe sends the browser to `/oauth/stripe/callback` with a one-time code. The backend exchanges it **once**: Stripe ends the
   connection if a code is used twice. Nothing is connected here, because the browser that came back proves nothing.
4. The Owner who started sees the business name, the end of the account ID and what changes, and says yes (`stripeSignIn.confirm`).

Stripe's answer also holds an access token and a refresh token. They are dropped unread. Every call uses Selestial's own key and
names the account, as before, so payments, refunds, holds and notifications work the same way.

## What is refused

| | Why |
| --- | --- |
| An account another company here takes payments with or pays its team from | One account, one company |
| An account a contractor or partner is paid into here | It is that person's |
| Selestial's own accounts | |
| An account outside the US | The rest of Finance is in US dollars |
| An account that can't take payments yet, when the company takes them now | Their customers could no longer pay |
| Any change while money is on hold on a customer's card | It has to be collected or released where it is |

A sign-in that is refused, cancelled or left for 15 minutes ends Selestial's access to that account, unless something here uses it.
If Stripe doesn't answer, it is asked again after 5 minutes, an hour and six hours.

## Moving from the account Selestial opened

- New payments go to the new account from the moment the Owner says yes. The old row gets `replacedAt` in the same transaction.
- Every payment keeps the ID of the account it was made in. Old payments, refunds and disputes are still followed there.
- **Cards saved at the old account don't move.** They aren't charged any more, at either account. Those customers get a pay link, and
  the Owner is told how many before saying yes. Stripe's support can copy cards between accounts; Selestial doesn't use copied ones.
- A hold agreed for a later visit isn't placed at the new account. The customer has to agree again.
- The old account never comes back by itself, even if the new one is disconnected. When the Owner asks, an operator runs
  `stripeSignIn:goBack` with who asked, when and why.

## Switching it on

Selestial's Owner does the first three in Stripe, once in test mode and once in live mode:

1. Connect › Settings › Onboarding options › OAuth: turn it on.
2. Register the return address. Test: `https://terrific-avocet-835.convex.site/oauth/stripe/callback`. Live:
   `https://stoic-gazelle-731.convex.site/oauth/stripe/callback`. The test backend passes older addresses on to production
   (`MOVED_TO`), and answers this one itself.
3. Copy the client ID (`ca_…`) into Convex as `STRIPE_CONNECT_CLIENT_ID`. Test and live have different ones.
4. On the test backend, add `connect.stripe.com` to `SANDBOX_ALLOWED_HOSTS`. Without it the sign-in can't be finished there.
5. If `STRIPE_SECRET_KEY` is a restricted key, it needs "Connect OAuth: Write".

## What real Stripe showed (test mode, December 30, 2026)

On the test backend with the deployed code, signing in at Stripe's own page:

- The whole trip works: the code is exchanged once, nothing is connected before the yes, and "Continue in Stripe" opens Stripe's page.
- After "Not this one", Selestial can't reach that account any more. The same after a sign-in that is left alone.
- **An account the business already had keeps control of itself** (`controller.type` is `account`). Selestial's Owner signed in with one of
  theirs. So the rule that stops Selestial-opened accounts from paying others doesn't apply to it.
- **An account made on the way through the sign-in is controlled by Selestial** (`controller.type` is `application`), like the ones
  Selestial opens. It can take payments and can't pay contractors. The page says so before the Owner agrees.

## Not proven yet

- That a company's existing account then really pays a contractor. That needs a restricted test key from such an account
  (docs/finance/own-stripe-pay.md). Selestial can't see from its side whether an account uses Connect.
- That an account another platform controls is refused. Stripe says it sends the person to open a new one instead, and a new one can't
  pay contractors.
- That the account set up for BookingKoala is one the company controls. Only signing in with it, or its Stripe Dashboard, shows that.

If Stripe reports a platform in control of the account, the key for contractor pay is refused.
