# Presenter demo: hosting

The demo needs its **own** Convex deployment, its **own** sign-in (Clerk) instance and its **own** site project.
Nothing here may point at production (`stoic-gazelle-731`, `api.selestial.io`) or the shared work-in-progress
backend (`terrific-avocet-835`). The backend refuses to act as the demo when its settings are inconsistent, and
`scripts/build.mjs` refuses a demo build aimed at either.

## 1. Convex: a new deployment for the demo

1. In the Convex dashboard, create a new project (for example `selestial-demo`) and use its **production**
   deployment for the demo. Note its name (`<name>.convex.cloud`).
2. Set its environment variables (Settings › Environment variables):

   | Variable | Value |
   | --- | --- |
   | `PRESENTER_DEMO` | `on` |
   | `DEMO_DEPLOYMENT` | the deployment's name, exactly |
   | `DEMO_PRESENTERS` | the bootstrap Founders' sign-in emails, comma-separated. Everyone else is invited in Content Studio › Access (`../environments/03-access.md`) |
   | `ACTION_LINK_SECRET` | a new random value, 32+ characters, used nowhere else |
   | `PUBLIC_FORM_SECRET` | a new random value, used nowhere else |
   | `LINK_ORIGIN` and `SITE_ORIGIN` | `https://demo.selestial.io` |
   | `APP_ORIGIN` | `https://demo.selestial.io` |
   | `CLERK_JWT_ISSUER_DOMAIN` | the demo Clerk instance's issuer (never the production instance) |

   Do **not** set provider credentials (Telnyx, Resend, Stripe, Square, Autumn, Google, Meta, Anthropic, OpenAI,
   QuickBooks, Jobber, HighLevel). The demo never uses them; the firewall would refuse them anyway.
3. Deploy the backend from a checkout of the release you want to present, with the **demo's** deploy key only:

   ```bash
   CONVEX_DEPLOY_KEY='<the demo deployment key>' npx convex deploy
   ```

## 2. Clerk: a separate instance

1. Create a new Clerk application for the demo (not the production one). Restrict sign-ups (allowlist or
   invitation only) to the presenters.
2. Add `demo.selestial.io` as its domain. Require email verification: the backend admits only confirmed
   addresses on `DEMO_PRESENTERS`.
3. Give it the same "convex" JWT template the product uses, and put its issuer in the demo deployment's `CLERK_JWT_ISSUER_DOMAIN`.

## 3. The site: a separate Vercel project

1. The Vercel project `selestial-demo` exists (December 17, 2026). Connect it to this repository with production
   branch `release/demo` (`../environments/01-demo.md`, `../environments/05-release.md`).
2. Environment variables:

   | Variable | Value |
   | --- | --- |
   | `NEXT_PUBLIC_PRESENTER_DEMO` | `on` |
   | `NEXT_PUBLIC_CONVEX_URL` | `https://<demo name>.convex.cloud` |
   | `NEXT_PUBLIC_CONVEX_SITE_URL` | `https://<demo name>.convex.site` |
   | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | the demo Clerk instance |

   Do **not** add `CONVEX_DEPLOY_KEY` to this project; the demo build never deploys a backend, and the build
   refuses a key that belongs to production or the shared backend.
3. Add the domain `demo.selestial.io` (DNS: a CNAME to Vercel).
4. Optional, supplementary: enable Vercel Deployment Protection for preview deployments.

## 4. Check

Sign in at `https://demo.selestial.io` as a presenter, press **Build the demo**, then open the console's
**Readiness** tab. Every check should pass. Then play each scenario once (`03-presenter-guide.md`).

## Local preview

```bash
npx convex dev --local
```

then on that local deployment set `PRESENTER_DEMO=on`, `DEMO_DEPLOYMENT=local`, `DEMO_PRESENTERS`,
`ACTION_LINK_SECRET`, `PUBLIC_FORM_SECRET` and `LINK_ORIGIN=http://localhost:3000`, and run the site with
`NEXT_PUBLIC_PRESENTER_DEMO=on` and a development Clerk instance.
