/**
 * The booking pages under stress, in real browsers, on the real website and against the app's own server functions:
 *
 *   npx vitest run --config tests/stress/vitest.config.ts
 *
 * Run by hand: it takes minutes and most of the machine. STRESS=2 doubles the crowd and the random walks; STRESS_SEED=…
 * repeats one walk. Everything stays on this machine: Stripe and Square are the stand-ins of ../booking/providers.ts.
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: {
    environment: "node",
    include: ["tests/stress/**/*.stress.ts"],
    globalSetup: ["tests/booking/build.ts"],
    setupFiles: ["tests/networkGuard.ts", "tests/setupBilling.ts", "tests/setupReplyPace.ts"],
    server: { deps: { inline: ["convex-test"] } },
    testTimeout: 600_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    // Dozens of open pages: asked for news once a second each, or the stand-in backend does nothing else.
    env: { BOOKING_POLL_MS: process.env.BOOKING_POLL_MS ?? "1000" },
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
