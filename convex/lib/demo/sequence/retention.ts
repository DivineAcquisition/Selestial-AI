/** Deleting what a person's sales call left behind: at the end of its keeping time, and at their request. */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";

export async function eraseChain(ctx: MutationCtx, chain: Doc<"demoChains">) {
  for (const table of ["demoSteps", "demoReplies", "demoSmsConsents", "demoTasks", "demoResearch", "demoAudit"] as const) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_chain", (q) => q.eq("chainId", chain._id))
      .collect();
    for (const row of rows) {
      if (table === "demoSteps") {
        const attempts = await ctx.db
          .query("demoAttempts")
          .withIndex("by_step", (q) => q.eq("stepId", row._id as Doc<"demoSteps">["_id"]))
          .collect();
        for (const attempt of attempts) await ctx.db.delete(attempt._id);
      }
      await ctx.db.delete(row._id);
    }
  }
  // The form answers kept on the bookings of this chain go too; the appointments themselves stay.
  let uid: string | undefined = chain.rootUid;
  for (let hop = 0; uid && hop < 12; hop += 1) {
    const at: string = uid;
    const booking: Doc<"demoBookings"> | null = await ctx.db
      .query("demoBookings")
      .withIndex("by_uid", (q) => q.eq("uid", at))
      .unique();
    if (booking?.prep) await ctx.db.patch(booking._id, { prep: undefined });
    uid = booking?.rescheduledTo;
  }
  await ctx.db.delete(chain._id);
}

/** Everything these tables hold about one person, by email address or mobile number. Opt-outs stay on Growth's list. */
export async function erasePerson(ctx: MutationCtx, key: { email?: string; phone?: string }): Promise<number> {
  const chains = new Map<string, Doc<"demoChains">>();
  if (key.email) {
    const rows = await ctx.db
      .query("demoChains")
      .withIndex("by_email", (q) => q.eq("email", key.email!))
      .collect();
    for (const row of rows) chains.set(row._id, row);
  }
  if (key.phone) {
    const consents = await ctx.db
      .query("demoSmsConsents")
      .withIndex("by_phone", (q) => q.eq("phone", key.phone!))
      .collect();
    for (const row of consents) {
      const chain = await ctx.db.get(row.chainId);
      if (chain) chains.set(chain._id, chain);
    }
  }
  for (const chain of chains.values()) await eraseChain(ctx, chain);
  return chains.size;
}
