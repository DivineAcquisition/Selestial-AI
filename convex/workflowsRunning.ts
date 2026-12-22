/**
 * Ending the work a stopped built-in workflow had started, a step at a time (lib/workflows/running.ts). The workflow
 * stays frozen until the last record is ended, so a company with many open records gets nothing half-stopped.
 */
import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { endMore } from "./lib/workflows/running";
import { workflowKeyValidator } from "./lib/workflows/schema";

export const stopMore = internalMutation({
  args: { companyId: v.id("companies"), key: workflowKeyValidator, at: v.number() },
  handler: async (ctx, args) => {
    await endMore(ctx, args);
    return null;
  },
});
