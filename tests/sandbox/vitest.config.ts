/**
 * Online booking against the providers' own test systems. It makes real requests, so it is apart from every other suite
 * and never runs in CI:
 *
 *   NODE_USE_ENV_PROXY=1 STRIPE_TEST_KEY=sk_test_… npx vitest run --config tests/sandbox/vitest.config.ts stripe
 *   NODE_USE_ENV_PROXY=1 SQUARE_SANDBOX_TOKEN=… npx vitest run --config tests/sandbox/vitest.config.ts square
 *
 * Where a proxy adds the key to each request, leave the variable out. A live key stops the run before anything is made
 * (./provider.ts). Selestial's side is the app's own functions in convex-test; the provider's side is the provider.
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: {
    environment: "node",
    include: ["tests/sandbox/**/*.sandbox.ts"],
    setupFiles: ["tests/setupBilling.ts", "tests/setupReplyPace.ts"],
    server: { deps: { inline: ["convex-test"] } },
    testTimeout: 90_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
