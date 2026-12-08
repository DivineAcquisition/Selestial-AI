#!/usr/bin/env node
/**
 * Read-only drift check of Selestial's Autumn catalog, required before any `atmn push` (docs/billing/09-catalog-process.md).
 *
 *   AUTUMN_SECRET_KEY=… SELESTIAL_OPERATE_CREDITS=… node scripts/billing-catalog-check.mjs
 *
 * Reads Autumn's live plans and features (POST /v1/plans.list, /v1/features.list: nothing is written), builds the
 * planned catalog from billing/catalog.plan.ts with the same environment `atmn push` would use, and prints what a
 * push would add, change and remove. Exits 1 when a push would delete a plan or feature, edit a live price, or
 * send sandbox test values with a live key. The key is never printed.
 */
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { plannedCatalog, catalogDrift } = await jiti.import("../billing/catalog.plan.ts");

const key = process.env.AUTUMN_SECRET_KEY?.trim() ?? "";
const live = key.startsWith("am_sk_live_");
if (!key.startsWith("am_sk_test_") && !live) {
  console.error("AUTUMN_SECRET_KEY is not set to an Autumn secret key (am_sk_test_… or am_sk_live_…).");
  process.exit(2);
}
if (live && process.env.SELESTIAL_CATALOG_VALUES === "sandbox") {
  console.error("Refused: sandbox test values (billing/sandbox.env.example) are loaded with a live Autumn key.");
  process.exit(1);
}

async function list(path) {
  const response = await fetch(`https://api.useautumn.com${path}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "x-api-version": "2.6.0" }, body: JSON.stringify(path === "/v1/plans.list" ? { include_archived: true } : {}), signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  const body = await response.json();
  return body.list ?? body.data ?? [];
}

const planned = plannedCatalog(process.env);
const drift = catalogDrift(planned, { plans: await list("/v1/plans.list"), features: await list("/v1/features.list") });
console.log(`Autumn ${live ? "PRODUCTION" : "sandbox"} catalog against planned catalog ${planned.version}\n`);
for (const note of planned.notes) console.log(`note: ${note}`);
for (const line of drift.additions) console.log(`add: ${line}`);
for (const line of drift.warnings) console.log(`change: ${line}`);
for (const line of drift.blocking) console.log(`BLOCKING: ${line}`);
if (drift.blocking.length) {
  console.log("\nDo not push. Keep the live plan or feature in billing/catalog.plan.ts, or archive it deliberately in Autumn's dashboard after checking no subscription or invoice uses it.");
  process.exit(1);
}
console.log(`\nNo deletions or in-place price changes. Review the ${drift.warnings.length} change(s) above, then preview with: cd billing && npx atmn push`);
