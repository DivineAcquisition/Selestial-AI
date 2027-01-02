/**
 * Whether a visit's payment is protected, for everyone in the company who can see the visit: a word, a tone and what happens
 * next, with no amount, no card and no customer detail (lib/finance/holdStaff.ts). What may be done about it is the Owner's, on
 * the invoice. Nothing here is reachable from a cleaner's link.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { owned } from "./lib/access";
import { companyQuery } from "./lib/builders";
import { readinessOf } from "./lib/finance/holdStaff";

export const forJob = companyQuery({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => readinessOf(ctx, await owned(ctx, args.jobId)),
});

/** The same for the visits on a screen, those with a hold only. Another company's id is left out like one that has none. */
export const forJobs = companyQuery({
  args: { jobIds: v.array(v.id("jobs")) },
  handler: async (ctx, args) => {
    const out: { jobId: Id<"jobs">; payment: NonNullable<Awaited<ReturnType<typeof readinessOf>>> }[] = [];
    for (const jobId of [...new Set(args.jobIds)].slice(0, 200)) {
      const job = await ctx.db.get(jobId);
      const payment = job?.companyId === ctx.companyId ? await readinessOf(ctx, job) : null;
      if (payment) out.push({ jobId, payment });
    }
    return out;
  },
});
