/**
 * The onboarding journey in a real browser (tests/journey/*.journey.ts), apart from the unit suite because it needs
 * Chromium and takes minutes:
 *
 *   npx vitest run --config tests/journey/vitest.config.ts
 *
 * JOURNEY_SHOTS=<directory> keeps the screenshots. Nothing signs in to a real service, and nothing reaches Convex,
 * Autumn or Stripe: tests/networkGuard.ts refuses every request the server functions make outside their stand-ins.
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: {
    environment: "node",
    include: ["tests/journey/**/*.journey.ts"],
    globalSetup: ["tests/journey/build.ts"],
    setupFiles: ["tests/networkGuard.ts", "tests/setupBilling.ts", "tests/setupReplyPace.ts"],
    server: { deps: { inline: ["convex-test"] } },
    testTimeout: 180_000,
    hookTimeout: 60_000,
    maxWorkers: 2,
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
