/**
 * Prospector's five views under load, on the test database and without building the website first:
 *
 *   npx vitest run --config tests/stress/prospector-views.config.ts
 *
 * About a minute. STRESS=4 makes it four times the work; STRESS_SEED=… repeats one run. Nothing leaves this machine.
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: {
    environment: "node",
    include: ["tests/stress/prospector-views.stress.ts"],
    setupFiles: ["tests/networkGuard.ts", "tests/setupBilling.ts", "tests/setupReplyPace.ts"],
    server: { deps: { inline: ["convex-test"] } },
    testTimeout: 1_200_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
