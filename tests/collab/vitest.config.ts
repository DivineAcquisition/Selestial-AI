/**
 * The local sandbox's backend (./backend.sandbox.ts), apart from every other suite: it serves pages until it is told to stop,
 * so `npm test` and CI's shards never pick it up. Started by ./run.mjs.
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: {
    environment: "edge-runtime",
    include: ["tests/collab/**/*.sandbox.ts"],
    setupFiles: ["tests/networkGuard.ts", "tests/setupBilling.ts", "tests/setupReplyPace.ts"],
    server: { deps: { inline: ["convex-test"] } },
    testTimeout: 24 * 60 * 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
