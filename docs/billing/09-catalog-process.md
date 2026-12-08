# Changing Selestial's Autumn catalog safely

`atmn push --yes` makes Autumn match `billing/autumn.config.ts` exactly. Any plan left out of the file is removed
from Autumn, and a changed price changes what subscribers are billed. Selestial therefore never pushes without the
steps below.

## The one source

`billing/catalog.plan.ts` is the planned catalog as plain data, versioned by `CATALOG_VERSION`. It is built from
the app's own plan-to-agent mapping (`convex/lib/billing/catalog.ts`). `autumn.config.ts` only translates it for
`atmn`.

Some values are not approved yet: Recruiter's credit allowance and credit-pack prices. These are read from the
environment, and the plans that need them are left out until they are set. The live catalog has no such plans
today, so leaving them out removes nothing.

Retired items that still exist live stay listed: `agent_team_coordinator`, and the `agent_quality` bonus on
`operate_early`.

## Steps

1. **Drift check (read-only):**

   ```
   AUTUMN_SECRET_KEY=… SELESTIAL_OPERATE_CREDITS=5000 SELESTIAL_EXPAND_CREDITS=10000 node scripts/billing-catalog-check.mjs
   ```

   It lists additions, changes and blocking problems. It exits 1 on any of these:
   - a deletion;
   - an in-place price edit;
   - sandbox test values (`SELESTIAL_CATALOG_VALUES=sandbox`) with a live key.
2. **Preview:** `cd billing && npx atmn push` with the same environment.
3. **Review:** a person reads steps 1 and 2. Price changes are never edits. Make a new plan id (or a new Autumn
   version) and migrate subscribers only with an explicit, approved plan. Autumn's dashboard has "Migrate
   customers"; fixed-price changes apply from the next cycle.
4. **Apply:** `cd billing && npx atmn push --yes`, then run step 1 again. It should report no changes.
5. Bump `CATALOG_VERSION` and record what changed in the billing docs.

To retire a live plan or feature, archive it in Autumn's dashboard after checking that no subscription or invoice
names it. Then remove it from `catalog.plan.ts`.

## Last run

December 8, 2026, live Autumn, approved values. No blocking problems.

- **Additions:** features `agent_prospector` and `feature_custom_domain`.
- **Item changes:**
  - Operate and `operate_early` gain Marketing, Care, Prospector and Creative Studio (the app already grants them on Operate).
  - Expand gains Prospector and custom domain.

Not pushed.
