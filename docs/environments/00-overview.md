# Environments: production, sandbox and the presenter demo

Selestial runs as three separate environments. All three run the **same product code**; none is an imitation of it.
What differs is the data each one holds, who may sign in, and which outside services it may reach.

| | Production | Sandbox | Presenter demo |
| --- | --- | --- | --- |
| Address | `app.selestial.io` | `sandbox.selestial.io` | `demo.selestial.io` |
| Who | Customers | Founders and Developers | Founders, Video editors, Sales presenters |
| Data | Customers' own | Its own database: test companies made there | One fictional company per person (Juniper Cleaning Co.), rebuilt on reset |
| Site (Vercel) | `selestial-ai` | `selestial-sandbox` | `selestial-demo` |
| Backend (Convex) | `stoic-gazelle-731` | `terrific-avocet-835` (the development deployment, shared with every session) | A new project (`selestial-demo`) |
| Sign-in (Clerk) | Production application | Its own application, invitation only | Its own application, invitation only |
| AI | Live models | Prepared responses; live models only when switched on, inside caps (`04-live-ai.md`) | Prepared responses only |
| Texts and email | Real | Only to `TEST_RECIPIENTS`, and only when the provider's host is turned on | Never: written to the demo outbox |
| Billing | Autumn live | Simulated; Autumn's test environment if turned on | Simulated |
| Other integrations | As each company connects them | Off until a Founder lists the host (`02-sandbox.md`) | Refused by the demo firewall |
| Releases | `main`, through the release gate | Unreleased branches, by hand | `release/demo`, promoted by hand (`05-release.md`) |

The shared development backend (`terrific-avocet-835`) is the sandbox. The demo refuses to run on it, the demo build
refuses to point at it, and neither build may point at production.

## How an environment knows what it is

The **backend decides**, never the browser. A build flag (`NEXT_PUBLIC_PRESENTER_DEMO`, `NEXT_PUBLIC_SANDBOX`) only
decides what the site asks and which pages it serves; whether a backend *is* the demo or the sandbox comes from its own
settings, checked against its own deployment name:

- Demo: `PRESENTER_DEMO=on` and `DEMO_DEPLOYMENT=<its own name>` (`convex/lib/presenter/identity.ts`).
- Sandbox: `SANDBOX=on` and `SANDBOX_DEPLOYMENT=<its own name>`.

Settings that disagree with the deployment, put the demo on the shared backend, or set both make the backend **unsafe**: it
admits nobody and reaches no outside service. On production all of these settings are ignored.

## Security isolation

Every rule below is enforced on the backend. Hidden buttons, CSS and domain names are only convenience.

- **Separate everything.** Each environment has its own database, its own sign-in application and its own site
  project. Nothing is copied from production: not records, not settings. Generate every secret anew.
- **Who may sign in** is decided per environment by `internalGate` (`convex/lib/presenter/internalGate.ts`): a
  bootstrap Founder from the backend's settings (`DEMO_PRESENTERS`, `SANDBOX_FOUNDERS`), or someone a Founder invited
  in a role that environment allows. Everyone else gets "Not found.". Production never reads these tables.
- **What each role may do** is a capability check on every function (`convex/lib/presenter/roles.ts`, `03-access.md`).
- **Outside services.** The demo's firewall refuses every outbound request. The sandbox's refuses every host that is
  not listed in `SANDBOX_ALLOWED_HOSTS`, and routes model calls through the live-AI budget.
- **Data from the demo is fictional.** Never present a demo number as a customer result (`06-video-editor-guide.md`).
- **Nobody approves for an Owner.** Scenarios stop at every Owner decision until a person makes it in the product.

## Environment health

Founders (and Developers on the sandbox) see **Health** in Content Studio (demo) or the Sandbox panel (sandbox). It
reads the backend's own report (`convex/environmentHealth.ts`): the deployment, the firewall, sign-in, link pages and
secrets (set or not, never their values), AI, texting, billing, Meta, and on the sandbox each integration's state.
"Live" and "On" mean configured to reach the service. Nothing on this panel calls a provider, so nothing on it says a
provider works.

## Configuration matrix

Backend (Convex dashboard › Settings › Environment variables). Never paste a production value into either.

| Variable | Demo | Sandbox |
| --- | --- | --- |
| `PRESENTER_DEMO` / `DEMO_DEPLOYMENT` | `on` / its name | not set |
| `SANDBOX` / `SANDBOX_DEPLOYMENT` | not set | `on` / its name |
| `DEMO_PRESENTERS` | bootstrap Founders' emails | not set |
| `SANDBOX_FOUNDERS` | not set | bootstrap Founders' emails |
| `CLERK_JWT_ISSUER_DOMAIN` | the demo Clerk app's issuer | the sandbox Clerk app's issuer |
| `ACTION_LINK_SECRET`, `PUBLIC_FORM_SECRET` | new random values | new random values |
| `LINK_ORIGIN`, `SITE_ORIGIN`, `APP_ORIGIN` | `https://demo.selestial.io` | `https://sandbox.selestial.io` |
| `TEST_RECIPIENTS` | not needed | your team's own test phone numbers and emails |
| `MESSAGING_PROVIDER` | not set | `mock` (recommended) |
| `SANDBOX_ALLOWED_HOSTS` | not set | empty; add exact hosts only when you mean to |
| `SANDBOX_LIVE_AI`, `SANDBOX_AI_SECRET` | not set | see `04-live-ai.md` |
| Provider keys (Telnyx, Resend, Stripe, Autumn, Google, Meta, model providers, …) | **never** | only sandbox or test keys, only when needed, and only with the host listed |

Site (Vercel project › Settings › Environment variables):

| Variable | `selestial-demo` | `selestial-sandbox` |
| --- | --- | --- |
| `NEXT_PUBLIC_PRESENTER_DEMO` | `on` (already set) | not set |
| `NEXT_PUBLIC_SANDBOX` | not set | `on` |
| `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | the demo deployment | the sandbox deployment |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | the demo Clerk app | the sandbox Clerk app |
| `CONVEX_DEPLOY_KEY` | **never** | **never** |

`scripts/build.mjs` refuses a demo or sandbox build pointed at production, a demo build pointed at the shared backend,
one that claims to be both, and one that carries a production or shared deploy key.

## The documents

- `01-demo.md`: standing up the demo (Convex, Clerk, Vercel, moving `demo.selestial.io`).
- `02-sandbox.md`: the sandbox and its integration controls.
- `03-access.md`: roles, invitations and the audit history.
- `04-live-ai.md`: the sandbox's live AI switch and caps.
- `05-release.md`: what goes where, and promoting the demo by hand.
- `06-video-editor-guide.md`: for video editors, in plain words.
- `../presenter/05-content-studio.md`: Content Studio and Recording mode.
