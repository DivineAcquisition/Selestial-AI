# Presenter demo: architecture

A private copy of Selestial for sales calls, walkthroughs and recordings. It runs the real product (same code,
same pages, same agents) on its **own backend**, with a fictional company, Juniper Cleaning Co., and every outside
service simulated. Only named presenters can open it.

## What makes a backend the demo

Decided on the backend, from the deployment's own name (`convex/lib/presenter/identity.ts`). A host name or a
public setting is never enough.

| Setting (on the Convex deployment) | Meaning |
| --- | --- |
| `PRESENTER_DEMO=on` | This backend is meant to be the demo. |
| `DEMO_DEPLOYMENT=<its own deployment name>` | Names the one deployment it may be. Compared with `CONVEX_CLOUD_URL`, so a copied setting on any other backend does not match. `local` for `npx convex dev --local`. |
| `DEMO_PRESENTERS=a@x.com,b@y.com` | Who may present: confirmed sign-in emails. |

`presenterEnvironment()` answers one of:

- **off**: neither setting is present (production, the test backend, a developer's own). Nothing changes.
  Production is always **off**, whatever its settings say; presenter functions do not exist there.
- **demo**: both settings agree with this deployment, which is not production and not the shared
  work-in-progress backend (`terrific-avocet-835`).
- **unsafe**: a setting is present but missing, inconsistent, or names the shared backend. An unsafe backend
  answers nobody (`lib/access.ts requireIdentity` refuses every signed-in call) and sends nothing.

## What changes on the demo, and where it is enforced

| Concern | Enforcement |
| --- | --- |
| Access | `requireIdentity` (every member, staff and support function) admits only a presenter with a confirmed email on `DEMO_PRESENTERS`; everyone else gets "Not found.". Presenter functions use `presenterQuery/Mutation/Action` (`lib/builders.ts`), which are "Not found." off the demo. |
| Texts and emails | `messagingProvider()`/`emailProvider()` return the `presenter-demo` provider; `messaging.deliver` sends every claimed message to `presenter.simulateDelivery`, which records it in `presenterOutbox` exactly as it would have read and settles it **sent, never delivered**. Allowlists are not relied on. Notices and scheduled sends take the same path. |
| Every other outside call | A global `fetch` firewall (`installFirewall`) refuses every request when the backend is the demo or unsafe. `convex/presenterFirewall.test.ts` checks every function file reaches it. |
| Billing | Autumn answers from `lib/presenter/demoAutumn.ts` (a fixed example plan and balances). Messaging metering is off. No card, payout, refund or subscription ever reaches a processor. Payments in the seed are recorded manual payments labeled "Demo data: simulated payment". |
| AI | Every agent's model switch reads `"mock"` (`modelChoice`), so agents use their prepared, rule-based responses, and Company Chat answers with `lib/presenter/preparedChat.ts`, which says it is prepared. It works with the model provider down. |
| Links | `linkOrigin()` never returns a live `selestial.io` address on the demo. Tokens are signed with the demo's own `ACTION_LINK_SECRET`. |
| Indexing | A demo build (`NEXT_PUBLIC_PRESENTER_DEMO=on`) serves only the workspace, link pages and sign-in, sends `x-robots-tag: noindex` and a disallow-all robots.txt. Supplementary: sign-in is the access control. |

## Runs, reset and isolation

`convex/presenter.ts`:

- **reset** (`presenterAction`, confirm `"RESET"`) creates a `presenterRuns` row, then a **new company** through
  `api.companies.create` as the presenter, then builds Juniper through the product's own functions
  (`lib/presenter/seed.ts`): settings, published services, cleaners, clients, consent, visits, invoices and
  payments. Only what has no function (a past visit's acceptance, check-in, report and review) is written by
  `recordHistory`, for that run's company only. Agents stay paused until the run is ready.
- The presenter's previous run is **retired** first: its company gets `closingAt` (the same closing that company
  deletion uses, so no member, agent or link page can act for it), its pending scheduled functions that name
  the company are cancelled, and `purge` empties its rows table by table with their files, then deletes it.
- Only a company recorded as **this presenter's** run is ever retired. There is no endpoint that takes a company
  id to delete, so a reset cannot reach a production company or another presenter's company. Each presenter has
  their own run; two presenters never share records. A second reset while one is building is refused.
- The run id, seed version (`SEED_VERSION`) and anchor day (the company's local "today") are recorded, and the
  timeline is placed relative to the anchor day on the company's clock (DST-safe `lib/time.ts`).

## Scenarios

`lib/presenter/kit.ts` defines a scenario: `setup` makes fresh starting records (so restart never repeats a
message to an old thread), and `steps` are **external** (Advance makes an outside event happen through its real
door: an inbound text through `inbound.telnyx`, a cleaner's or customer's link page with the token the simulated
text carried), **agent** (Advance only checks the agent has finished) or **presenter** (approvals and decisions
the presenter makes in the normal UI; Advance never makes them). See `02-scenarios.md`.

## Not covered

- Live-AI mode (a presenter-only switch to a capped live model) is not built: the demo always uses prepared
  responses and says so. The console shows no live-AI option.
- Rows in company tables without a `companyId` index (a portal link's codes, a connection's credentials, a
  migration's rows) are removed with their parent row (`lib/presenter/purgePlan.ts`). The few that cannot be
  reached that way (short-lived sign-in handshakes, staff-only records no presenter function writes) are listed in
  `LEFT_IN_PLACE` with the reason; `convex/presenterPurge.test.ts` fails when a new company table fits none.
