# The sandbox

`sandbox.selestial.io` is where Founders and Developers try unreleased work against a real backend of its own, with
real (test) data they make there, before it reaches production. It is not the presenter demo: there are no scenes and
no fictional company, and presenter functions are "Not found." there.

## Where it stands (December 19, 2026)

- **Convex:** the sandbox backend is `terrific-avocet-835`, the development deployment of the Convex project that
  also holds production (`stoic-gazelle-731`). On December 19, 2026 its old data was exported (a snapshot, kept in
  the Convex dashboard under the deployment's Settings › Snapshots) and cleared, so it starts empty. Its existing
  provider keys were kept for the Founder to replace with test keys; they are inert until a host is listed in
  `SANDBOX_ALLOWED_HOSTS`, and a non-production backend never uses a live Stripe or Autumn key.
- **Old addresses still reach production.** `MOVED_TO=https://stoic-gazelle-731.convex.site` stays set: unsubscribe
  links, signed file links, OAuth callbacks and provider webhooks that still carry this backend's address are passed
  on to production unchanged, even while the sandbox's own requests are firewalled (`forwardingFetch`,
  `convex/lib/presenter/identity.ts`). The cost: the sandbox's own OAuth callbacks and provider webhooks go to
  production too, so connecting a provider *to the sandbox* doesn't work until `MOVED_TO` is removed, once nothing
  old points here.
- **Prospector's contacts are simulated.** While `api.hunter.io` isn't in `SANDBOX_ALLOWED_HOSTS`, Hunter's answers are invented people on `.example`
  domains (`convex/lib/presenter/prospectorSandbox.ts`), and nobody at a real business. A word in the domain picks the case: "nobody", "unsure",
  "invalid", "busy" or "down".
- **Shared with every session.** Claude sessions and developers deploy the branch they are working on to this
  backend (`npx convex dev --once` with its development key), so the sandbox runs whatever was deployed last.
- **Vercel:** `selestial-sandbox` (Node 24.x, Vercel Authentication on its generated addresses,
  `NEXT_PUBLIC_SANDBOX=on`, the sandbox Clerk publishable key and the backend's addresses) with the domain
  `sandbox.selestial.io` attached. **It also needs `PUBLIC_FORM_SECRET`**, the same value as on `terrific-avocet-835`:
  without it every public form there refuses, and a booking page stops at the ZIP code with "Online booking isn't
  available right now" (found December 30, 2026). Still to do: connect it to Git; add `CLERK_SECRET_KEY` (Clerk › Selestial Sandbox ›
  API keys); a CNAME `sandbox` → `823f6d45bb9081e0.vercel-dns-016.com` at GoDaddy.
- **Clerk:** "Selestial Sandbox", a development instance: sign-up restricted (invitation only), email codes, the
  session token's audience `convex`. Its issuer is `https://quick-monarch-6328.clerk.accounts.dev`.

## Setting it up again

1. **Convex.** On `terrific-avocet-835` set the variables in `00-overview.md` (configuration matrix) and deploy the
   branch you are testing with its development deploy key.
2. **Clerk.** The "Selestial Sandbox" application, invitation only, email verification required, the `convex`
   audience, domain `sandbox.selestial.io`.
3. **Vercel.** The `selestial-sandbox` project, `NEXT_PUBLIC_SANDBOX=on`, the sandbox's Convex and Clerk values, and
   the Convex deployment's own `PUBLIC_FORM_SECRET`.
   No `CONVEX_DEPLOY_KEY`. Add `sandbox.selestial.io` (a new subdomain: a CNAME to Vercel).
   Its build leaves the type-check to CI (`scripts/build-plan.mjs`), so put there only what CI has checked.
4. Sign in with a `SANDBOX_FOUNDERS` address, open the **Sandbox** panel (bottom right) › Health.

## Integration controls

Every outside service is **off** on the sandbox until a Founder turns its host on. The backend's fetch refuses any
host not listed in `SANDBOX_ALLOWED_HOSTS`, a comma-separated list of exact host names (no wildcards, schemes or
paths; anything else is ignored). The one exception is the published keys of the sandbox's own sign-in service, which
confirming a sign-in reads. The Health panel lists each integration and the hosts it needs:

| Integration | Hosts |
| --- | --- |
| Texting (Telnyx) | `api.telnyx.com` |
| Email (Resend) | `api.resend.com` |
| Billing (Autumn test environment) | `api.useautumn.com` |
| Google | `oauth2.googleapis.com`, `www.googleapis.com`, `gmail.googleapis.com`, … |
| Others | see Health, or `convex/lib/presenter/sandboxIntegrations.ts` |

Turning a host on is a deliberate step in the Convex dashboard, and it needs that provider's **test or sandbox**
credentials on the sandbox backend. Even then:

- Texts and email go only to addresses on `TEST_RECIPIENTS` (non-production rule, `convex/lib/environment.ts`).
- Billing uses Autumn's test environment; a live key is refused off production. Until Autumn's host is listed,
  billing is simulated (every company reads as Expand with example credits).
- Meta conversions are never recorded.
- Model hosts are not controlled by this list: they follow the live-AI switch (`04-live-ai.md`).

"On" in Health means reachable, not tested. Do not call an integration working until you have used it end to end.

## A business to work with

A new sandbox company is empty, so onboarding can be tested as a real owner meets it. To work in one that is busy,
load the sample business into it by hand: `07-sample-business.md`. Nothing loads it on its own.
