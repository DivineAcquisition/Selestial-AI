# The sandbox

`sandbox.selestial.io` is where Founders and Developers try unreleased work against a real backend of its own, with
real (test) data they make there, before it reaches production. It is not the presenter demo: there are no scenes and
no fictional company, and presenter functions are "Not found." there.

## Where it stands (December 18, 2026)

- **Vercel:** `selestial-sandbox` exists (Node 24.x, Vercel Authentication on its generated addresses,
  `NEXT_PUBLIC_SANDBOX=on`, the sandbox Clerk publishable key) with the domain `sandbox.selestial.io` attached. It is
  not connected to Git yet. DNS still needs a CNAME `sandbox` → `823f6d45bb9081e0.vercel-dns-016.com` at GoDaddy.
- **Clerk:** "Selestial Sandbox" exists as a development instance: sign-up restricted (invitation only), email codes,
  the session token's audience `convex`. Its issuer is `https://quick-monarch-6328.clerk.accounts.dev`.
- **Convex:** no sandbox deployment yet (step 1).

## Setting it up

1. **Convex.** Create a new project, `selestial-sandbox`. Never use the shared `terrific-avocet-835` backend: the
   sandbox refuses to run on it. Set the variables in `00-overview.md` (configuration matrix). Deploy from the branch
   you are testing, with the sandbox's own deploy key.
2. **Clerk.** Create the "Selestial Sandbox" application, invitation only, email verification required, the `convex`
   JWT template, domain `sandbox.selestial.io`.
3. **Vercel.** Create a `selestial-sandbox` project, `NEXT_PUBLIC_SANDBOX=on`, the sandbox's Convex and Clerk values.
   No `CONVEX_DEPLOY_KEY`. Add `sandbox.selestial.io` (a new subdomain: a CNAME to Vercel).
4. Sign in with a `SANDBOX_FOUNDERS` address, open the **Sandbox** panel (bottom right) › Health.

## Integration controls

Every outside service is **off** on the sandbox until a Founder turns its host on. The backend's fetch refuses any
host not listed in `SANDBOX_ALLOWED_HOSTS`, a comma-separated list of exact host names (no wildcards, schemes or
paths; anything else is ignored). The Health panel lists each integration and the hosts it needs:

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
