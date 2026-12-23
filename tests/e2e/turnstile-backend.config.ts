/** Runs tests/e2e/turnstile-backend.ts, the isolated backend tests/e2e/turnstile.mjs drives. Not part of the test suite. */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../..");
export default defineConfig({
  root,
  test: { environment: "node", include: ["tests/e2e/turnstile-backend.ts"], testTimeout: 1_800_000, server: { deps: { inline: ["convex-test"] } } },
  resolve: { alias: { "@": path.join(root, "src") } },
});
