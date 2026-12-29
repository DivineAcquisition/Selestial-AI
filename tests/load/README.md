# Load tests

`public.k6.js` puts traffic on what anyone can reach without signing in, the part that has to hold up on
launch day whatever people do. It complements `tests/backend/capacity.mjs`, which times a signed-in team's
screens on a large company but sends one request at a time.

It needs [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) (`brew install k6`, or the release binary).

**Never production.** Point it at a Vercel preview and a development Convex backend. The script stops before
sending anything if an address is `selestial.io` or the live deployment.

```sh
# Smoke: one visitor per scenario for 30 seconds. Run this first.
k6 run \
  -e BASE_URL=https://<preview>.vercel.app \
  -e CONVEX_URL=https://<dev-name>.convex.cloud \
  -e CONVEX_SITE_URL=https://<dev-name>.convex.site \
  -e FORM_SECRET=<that backend's PUBLIC_FORM_SECRET> \
  tests/load/public.k6.js

# Then launch traffic (PROFILE=load, about 7 minutes) and past it (PROFILE=stress, about 6 minutes).
k6 run -e PROFILE=load ... tests/load/public.k6.js
```

| Scenario | What it sends | What passing means |
|---|---|---|
| `pages` | GET `/`, `/security`, `/privacy`, `/login` | 95% answered within 1.5 s |
| `webhooks` | Unsigned POSTs to the Stripe, Clerk, Telnyx, HighLevel and Google lead webhooks, and `/health` | Every one refused with a 4xx, 95% within 0.8 s: forged traffic is turned away cheaply |
| `counters` | Many visitors at once on the address-search limiter (`convex/rateLimits.ts`) and its shared daily ceiling | No errors and 95% within 0.8 s while dozens of requests count against the same ceiling |
| `address` | Real address searches through `/api/address` | Off unless named in `SCENARIOS`: each allowed search is a paid Google request. Refusals (429) are expected past 90 a minute |

Choose scenarios with `-e SCENARIOS=pages,webhooks`. Any failed threshold makes k6 exit non-zero and names it.

What to look at besides the thresholds: `refused_by_limit` (how often a limit answered "no"), and the
backend's Convex dashboard during the run for function errors and write conflicts ("OCC" retries) on
`rateLimits`. The `counters` scenario writes only rate-limit counters, which the cleanup job deletes after a
week.

## Applicants at volume

`screening.load.ts` is separate and needs nothing but this repository: 10,000 applications for one company, then 10, 50 and
100 people searching, opening, answering, holding and applying at once for ten minutes, while a second company works beside
them. It runs the real server functions in memory, so it proves what stays right and what fits in one call. Its timings are
the machine's, not a deployment's.

```sh
STRESS_OUT=numbers.json npx vitest run --config tests/load/vitest.config.ts
# Everyone clicking without a pause, to find what breaks rather than how long it takes:
STRESS_PAUSE=0 npx vitest run --config tests/load/vitest.config.ts
# A short pass while changing it:
STRESS_APPLICATIONS=1000 STRESS_MINUTES=0.2 npx vitest run --config tests/load/vitest.config.ts
```
