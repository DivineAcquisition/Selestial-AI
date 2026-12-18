# Standing up the presenter demo

The demo's backend, sign-in and data rules are in `../presenter/04-hosting.md`; follow it for the Convex and Clerk
steps. This page adds what changed with Content Studio and records where things stand.

## Where it stands (December 18, 2026, evening)

- **Domain:** `demo.selestial.io` is on the `selestial-demo` Vercel project (verified; DNS at GoDaddy points at
  Vercel). The project has never built, so the address serves nothing yet. Production is unaffected.
- **Vercel:** `selestial-demo` has `NEXT_PUBLIC_PRESENTER_DEMO=on` and the demo Clerk publishable key, and is connected
  to the repository. Whatever branch it tracks, `scripts/vercel-ignore-build.mjs` builds it from `release/demo` only.
  It still needs the demo backend's two addresses and `CLERK_SECRET_KEY`; until then every build is refused.
- **Clerk:** "Selestial Demo" has a production instance on `demo.selestial.io`: sign-up restricted (invitation only),
  email codes verified, the session token's audience `convex`. Its issuer is `https://clerk.demo.selestial.io`. It is
  live only once the DNS records below exist.
- **Convex:** the demo runs on the development deployment of its own project, `selestial-demo` (never the shared
  `terrific-avocet-835`). That project does not exist yet; creating it needs the Convex dashboard.
- **Branch:** `release/demo` points at a commit that is live in production.
- **Backend deploys:** the "Demo backend" workflow (`.github/workflows/demo-backend.yml`, `scripts/demo-backend.mjs`)
  sets the demo deployment's settings and deploys it whenever `release/demo` moves, with the demo's own key only.

## Steps left, in order

1. **DNS (GoDaddy, `selestial.io`).** Add Clerk's records for the demo, exactly:

   | Type | Name | Value |
   | --- | --- | --- |
   | CNAME | `clerk.demo` | `frontend-api.clerk.services` |
   | CNAME | `accounts.demo` | `accounts.clerk.services` |
   | CNAME | `clkmail.demo` | `mail.fqlhavesfykz.clerk.services` |
   | CNAME | `clk._domainkey.demo` | `dkim1.fqlhavesfykz.clerk.services` |
   | CNAME | `clk2._domainkey.demo` | `dkim2.fqlhavesfykz.clerk.services` |
   | TXT | `_dmarc.demo` | `v=DMARC1; p=none;` |

2. **Convex.** Create the project `selestial-demo` in the Convex dashboard. The demo runs on its **development**
   deployment: there, Settings › Generate a development deploy key. Put it in GitHub (repository › Settings › Secrets and variables › Actions) as the
   secret `CONVEX_DEMO_DEPLOY_KEY`, and add the variable `DEMO_PRESENTERS` (bootstrap Founders' sign-in emails,
   comma-separated). Then run the "Demo backend" workflow (Actions › Demo backend › Run workflow, branch
   `release/demo`). It sets every backend setting in the configuration matrix, makes the two link secrets, and deploys.
3. **Vercel, `selestial-demo`.** Settings › Git: connect `divineacquisition/selestial-ai`, production branch
   `release/demo` (never `main`). Settings › Environment variables (Production): `NEXT_PUBLIC_CONVEX_URL` and
   `NEXT_PUBLIC_CONVEX_SITE_URL` (the workflow prints both), and `CLERK_SECRET_KEY` from Clerk › Selestial Demo ›
   Production › API keys, as a sensitive variable. Never `CONVEX_DEPLOY_KEY`. Then redeploy `release/demo`.
4. **Check** at `https://demo.selestial.io`: sign in as a bootstrap Founder, build the demo, Readiness all ✓, Health
   nothing to fix, every scene played once.

## What the demo build changes

- A demo build may frame its own pages (`X-Frame-Options: SAMEORIGIN`), for Recording mode's phone preview. Every
  other build, production included, still sends `DENY`.
- Only the product's own paths are served; everything is `noindex`; marketing trackers never load.
