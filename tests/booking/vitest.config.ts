/**
 * A customer booking online in a real browser, on the real website, against the app's own server functions:
 *
 *   npx vitest run --config tests/booking/vitest.config.ts
 *
 * Apart from the unit suite because it builds the site and needs Chromium. BOOKING_SHOTS=<directory> keeps screenshots;
 * BOOKING_KEEP_BUILD=1 reuses the last build. Stripe and Square are stand-ins (tests/fakeStripe.ts, tests/fakeSquare.ts,
 * ./providers.ts), so nothing here shows that a real provider accepted a payment.
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: {
    environment: "node",
    include: ["tests/booking/**/*.e2e.ts"],
    globalSetup: ["tests/booking/build.ts"],
    setupFiles: ["tests/networkGuard.ts", "tests/setupBilling.ts", "tests/setupReplyPace.ts"],
    server: { deps: { inline: ["convex-test"] } },
    testTimeout: 90_000,
    hookTimeout: 90_000,
    // One website, one backend.
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
