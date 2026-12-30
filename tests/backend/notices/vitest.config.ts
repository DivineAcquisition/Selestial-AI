/**
 * Customer, cleaner and office notices on a real Convex backend, front to end (docs/notifications/03-test-report.md):
 *
 *   npx vitest run --config tests/backend/notices/vitest.config.ts            everything, on this machine (Docker needed)
 *   npx vitest run --config tests/backend/notices/vitest.config.ts days       only the days under load
 *
 * It starts a throwaway backend in a container of its own whose clock can be moved, deploys this checkout to it and nowhere
 * else, and stands in for Telnyx and Resend on this machine under their own names. Nothing leaves the machine.
 *
 *   NOTICE_VISITS=40 NOTICE_SEEDS=1,7919   how many visits each company has, and which dice
 *   NOTICE_REPORT=/abs/dir                 where to write what was measured
 *   NOTICE_KEEP=1                          leave the backend running, and use one that was left running
 */
import path from "node:path";

import { defineConfig } from "vitest/config";

const root = path.resolve(__dirname, "../../..");
export default defineConfig({
  root,
  test: {
    environment: "node",
    include: ["tests/backend/notices/**/*.live.ts"],
    globalSetup: ["tests/backend/notices/setup.ts"],
    testTimeout: 60 * 60_000,
    hookTimeout: 5 * 60_000,
    fileParallelism: false,
    maxWorkers: 1,
    // Each step of the browser part begins where the one before it ended.
    bail: process.argv.includes("screens") ? 1 : 0,
  },
  resolve: { alias: { "@": path.join(root, "src") } },
});
