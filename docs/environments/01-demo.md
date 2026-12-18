# Standing up the presenter demo

The demo's backend, sign-in and data rules are in `../presenter/04-hosting.md`; follow it for the Convex and Clerk
steps. This page adds what changed with Content Studio and records where things stand.

## Where it stands (December 17, 2026)

- **Vercel:** the `selestial-demo` project exists (team DivineAcquisition), Node 24.x, Vercel Authentication on its
  generated addresses, `NEXT_PUBLIC_PRESENTER_DEMO=on`. It is **not connected to Git yet**, so it has never built.
- **Convex:** no demo deployment exists yet. Create one (`../presenter/04-hosting.md` §1).
- **Clerk:** no demo application exists yet (§2 there). Make it invitation only.
- **`demo.selestial.io` is still attached to the production project `selestial-ai`.** Today it serves production.
  Move it only once the demo backend and its sign-in exist (below), so the address is never broken.

## Steps, in order

1. **Convex.** Create the `selestial-demo` project and set its variables (`00-overview.md`, configuration matrix).
   `DEMO_PRESENTERS` holds the bootstrap Founders only; everyone else is invited in Content Studio › Access.
   Deploy the backend from `release/demo` with the demo's own deploy key.
2. **Clerk.** Create the "Selestial Demo" application, invitation only, email verification required, the `convex`
   JWT template, domain `demo.selestial.io`. Put its issuer in the demo deployment's `CLERK_JWT_ISSUER_DOMAIN`.
3. **Vercel.** In `selestial-demo` › Settings › Git, connect `divineacquisition/selestial-ai` and set the
   **production branch to `release/demo`** (never `main`). Add the site variables from the configuration matrix.
   Previews of other branches are skipped by `scripts/vercel-ignore-build.mjs`.
4. **Create the branch** `release/demo` from the commit you want to present, and let the project build it.
   Check the `*.vercel.app` address (behind Vercel Authentication): sign in, build the demo, open Readiness.
5. **Move the domain.** Remove `demo.selestial.io` from `selestial-ai`, add it to `selestial-demo`. DNS does not change
   (both projects are on Vercel). Production's own addresses are untouched.
6. **Check** at `https://demo.selestial.io`: Readiness all ✓, Health nothing to fix, every scene played once.

Steps 3–5 change Vercel and the production project's domain list: they are yours to do, or to ask for explicitly.

## What the demo build changes

- A demo build may frame its own pages (`X-Frame-Options: SAMEORIGIN`), for Recording mode's phone preview. Every
  other build, production included, still sends `DENY`.
- Only the product's own paths are served; everything is `noindex`; marketing trackers never load.
