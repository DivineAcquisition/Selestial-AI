/**
 * Volume and mixed load over the real server functions, apart from the unit suite because it takes minutes:
 *
 *   npx vitest run --config tests/load/vitest.config.ts
 *
 * STRESS_APPLICATIONS (10000), STRESS_MINUTES (10) and STRESS_OUT (a file for the numbers) change the run. The database is
 * convex-test's, in one process, with Convex's own read and write limits enforced: it proves what is right and what fits in
 * one call. Its timings are this machine's and one thread's, not a deployment's.
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: {
    environment: "edge-runtime",
    include: ["tests/load/**/*.load.ts"],
    setupFiles: ["tests/networkGuard.ts", "tests/setupBilling.ts"],
    server: { deps: { inline: ["convex-test"] } },
    testTimeout: 45 * 60_000,
    hookTimeout: 120_000,
    maxWorkers: 1,
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
