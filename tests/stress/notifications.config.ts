/**
 * The notices' stress run on its own, without building the website first:
 *
 *   npx vitest run --config tests/stress/notifications.config.ts
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: {
    environment: "node",
    include: ["tests/stress/notifications.stress.ts"],
    setupFiles: ["tests/networkGuard.ts", "tests/setupBilling.ts", "tests/setupReplyPace.ts"],
    server: { deps: { inline: ["convex-test"] } },
    testTimeout: 1_200_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
