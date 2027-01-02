import path from "node:path";

import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

import { balance, readTimings } from "./scripts/test-shards.mjs";

/**
 * CI runs the suite in parallel jobs (`vitest run --shard=i/n`). Files are split by recorded duration
 * (scripts/test-shards.mjs) instead of by hash, so no job draws all the slow files. Without --shard nothing changes.
 */
class BalancedSequencer extends BaseSequencer {
  async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const root = this.ctx.config.root.replace(/\/$/, "");
    const relative = (spec: TestSpecification) => path.relative(root, spec.moduleId).split(path.sep).join("/");
    const mine = new Set(balance(files.map(relative), readTimings(path.join(root, "tests/shard-timings.json")), count)[index - 1]);
    return files.filter((spec) => mine.has(relative(spec)));
  }
}

export default defineConfig({
  test: {
    environment: "node",
    exclude: ["node_modules/**", ".claude/**", "mobile/**"],
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "convex/**/*.test.ts", "scripts/**/*.test.mjs"],
    server: { deps: { inline: ["convex-test"] } },
    setupFiles: ["tests/networkGuard.ts", "tests/setupBilling.ts", "tests/setupReplyPace.ts"],
    sequence: { sequencer: BalancedSequencer },
    // Only to stop a test that hangs. A file's first test also loads every backend module, which takes 5 to 8 seconds on a
    // busy machine: under Vitest's own 5 seconds, that alone stopped a release (b0a0026, 29 December 2026).
    testTimeout: 30_000,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
