/**
 * Selestial's catalog in Autumn, for the `atmn` CLI (https://docs.useautumn.com/cli/config).
 *
 * NEVER push without the drift check first. `atmn push --yes` removes from Autumn any plan left out of this file,
 * and an edited price changes what existing subscribers are billed. The reviewed, non-destructive process is in
 * docs/billing/09-catalog-process.md:
 *
 *   1. node scripts/billing-catalog-check.mjs      read-only: compares this catalog with Autumn's live one, and
 *                                                  refuses deletions, in-place price changes and sandbox values
 *                                                  sent with a live key
 *   2. cd billing && npx atmn push                 preview only
 *   3. cd billing && npx atmn push --yes           apply, after a person reviewed 1 and 2
 *
 * The plans themselves are plain data in billing/catalog.plan.ts (one versioned source, built from the app's own
 * catalog). Values that are not approved are read from the environment, and nothing here invents one.
 */
import { atmn, feature, plan } from "atmn";

import { plannedCatalog } from "./catalog.plan";

const planned = plannedCatalog(process.env);
for (const note of planned.notes) console.warn(`[catalog ${planned.version}] ${note}`);

const features = planned.features.map((row) => (row.type === "metered" ? feature({ featureId: row.id, name: row.name, type: "metered", consumable: true }) : feature({ featureId: row.id, name: row.name, type: "boolean" })));

const plans = planned.plans.map((row) =>
  plan({
    planId: row.id,
    versionSlug: "v1",
    active: true,
    name: row.name,
    ...(row.group ? { group: row.group } : {}),
    ...(row.addOn ? { addOn: true } : {}),
    ...(row.monthlyCents !== undefined ? { price: { amount: row.monthlyCents / 100, interval: "month" as const } } : {}),
    items: row.items.map((item) => (item.price ? { featureId: item.featureId, price: item.price } : item.included !== undefined ? { featureId: item.featureId, included: item.included, reset: { interval: item.reset ?? "month" } } : { featureId: item.featureId })),
  }),
);

export default atmn({ features, plans });
