# Single sign-on

A company's team signs in through the company's own identity provider: Google Workspace, Microsoft Entra ID, Okta, or
anything that speaks SAML 2.0. Built December 31, 2026. **In Expand and Enterprise (the Owner's decision, December 31, 2026), and
not released yet:** until it is, a company has it only when Selestial staff offer it.

Code: `convex/singleSignOn.ts`, `convex/lib/sso/`, `src/components/app/settings/single-sign-on.tsx`,
`src/components/auth/login.tsx`. Tests: `convex/singleSignOn.test.ts`, `src/components/auth/google.test.tsx`.

> **Not yet proved against the real sign-in service.** Everything here has been run against a stand-in for it. Before the
> first customer, do the sandbox check below.

## What it decides, and what it doesn't

It decides **how people prove who they are**. Who is in the company and what they may do is still the Owner's list of
people. Someone with an account at the company who was never invited signs in to nothing.

While it is on, the sign-in service sends **everyone** with an address on the domain through the identity provider:
passwords and Google stop working for them, in every Selestial company they belong to. People with other addresses sign in
as before.

## Setting one up (the Owner, in Settings › My account & security)

| Step | What happens | Why it is in the way |
|---|---|---|
| 1. The domain | They add a TXT record, `_selestial.<domain>`, with a code made for their company. We look it up. | Whoever runs a domain's sign-in can sign in as anyone on it. Nothing is made for a domain nobody has proved |
| 2. The provider | A connection is made at the sign-in service, switched off. They copy two addresses into their provider and paste its metadata back | |
| 3. A test | They sign in once through it. It must return an address on the domain | An untested connection would lock the team out |
| 4. On | The Owner is first given a way in by emailed code, then it is on | If the provider breaks, someone can still get in and turn it off |

Changing the provider means turning it off first, and a new test. Starting, changing, turning on and turning off all ask for
a sign-in from the last ten minutes. Every step is in the company's activity, and turning it on or off emails the Owner.

## Kept right by itself

- **A press whose job died.** The row says what was being asked. `convex/stuckWork.ts` reads what is true at the sign-in
  service and the page shows that; nothing is guessed, and a connection made just before the job died is taken up, not made twice.
- **The company changes hands.** The new Owner gets the emailed-code way in, and the old one loses it.
- **The certificate ends.** The Owner is emailed 30 and 7 days before.
- **The company is deleted.** Its connection is deleted at the sign-in service, tried again for a day and a half, and an
  error is raised after that: a connection left behind would keep those people from signing in anywhere.

## What it doesn't do

- **Someone who leaves keeps an open session** until it ends, seven days at most. Remove them in Settings › Office team &
  access to end it at once. Closing their account at the provider only stops the next sign-in.
- **No accounts are made or removed from a directory** (SCIM).
- **Two-step.** The provider's own second step isn't seen by Selestial. If the Owner also requires two-step here, people
  confirm twice.

## For staff

Staff › a company › **Single sign-on**, admins only, with a reason:

- **Offer it** to a company whose plan doesn't have it. Each connection counts toward the sign-in service's bill: one is included with its Pro plan, and each one
  after that is $75 a month (its price list, December 31, 2026).
- **Turn it off for them.** For a team locked out by its own provider when the Owner can't get in either.

It uses `CLERK_SECRET_KEY` on the Convex backend, which production has. A live key is refused on any backend that isn't
production.

## To release it

After the sandbox check below has passed, set `single_sign_on` to `built: true` in `convex/lib/billing/catalog.ts` and add its
row to the plan comparison (`convex/lib/subscriptions/plans.ts`). Every Expand and Enterprise Owner then finds it in Settings,
with nothing for staff to do. A company that later moves to a plan without it keeps the connection it has until someone turns
it off.

To try it sooner on a backend with sandbox billing, set `UNRELEASED_FEATURES=single_sign_on` with a test company on Expand.

## The sandbox check, before the first customer

1. On the sandbox backend, set `CLERK_SECRET_KEY` to the **Selestial Sandbox** app's own key (`sk_test_…`), and add
   `api.clerk.com`, `cloudflare-dns.com` and `dns.google` to `SANDBOX_ALLOWED_HOSTS`.
2. Offer it to a test company there, and go through the four steps with a free Okta or Entra developer account and the
   domain `sso-test.selestial.io`, which is accepted nowhere in production. Its TXT record goes in GoDaddy, where
   selestial.io's DNS is.
3. Sign in as someone on the domain. Then try their password: it should be refused.
4. Turn the provider off, and sign in as the Owner with an emailed code.
5. Turn it off in Settings, and check a password works again.

## Known limit

A domain is proved once, when it is set up. If a company later sells or loses its domain, its connection keeps working for that
domain until the Owner or Selestial staff turn it off. Anyone who takes over a domain can already receive its email, so this is a
reason to turn sign-on off when a domain changes hands, not a way in for strangers.
