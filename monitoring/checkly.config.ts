import { defineConfig } from "checkly";
import { Frequency } from "checkly/constructs";

/**
 * Production, seen from outside (docs/operations/15-production-checks.md). Sized for Checkly's free plan: 10 monitors, no
 * oftener than every 2 minutes, and 1,000 browser runs a month. Nothing here sends a form or makes a record.
 */
export default defineConfig({
  projectName: "Selestial production",
  logicalId: "selestial-production",
  repoUrl: "https://github.com/DivineAcquisition/Selestial-AI",
  checks: {
    activated: true,
    muted: false,
    runtimeId: "2026.04",
    frequency: Frequency.EVERY_2M,
    locations: ["us-east-1", "us-west-1"],
    tags: ["production"],
    checkMatch: "checks/**/*.check.ts",
    ignoreDirectoriesMatch: [],
  },
  cli: { runLocation: "us-east-1" },
});
