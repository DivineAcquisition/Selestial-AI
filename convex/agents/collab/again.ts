/**
 * A second look at an answer's way back, shortly after it was due (deliver.ts `deliver`). That step does a lot at once, and on
 * a busy backend it can be turned away for taking too long; a scheduled step isn't tried again by itself, and the five-minute
 * sweep was then the next to notice. Small on purpose: it loads none of the agents, so it gets through when they don't. What
 * it finds undelivered is then asked for until it is taken, a few times over half a minute (runtime/steady.ts).
 */
import { v } from "convex/values";

import { internal } from "../../_generated/api";
import { internalAction, internalMutation } from "../../_generated/server";
import { steady } from "../runtime/steady";

/** Long enough that an ordinary delivery is done, short enough that a person still watching sees it go on. */
export const AGAIN_MS = 20_000;

export const look = internalMutation({
  args: { continuationId: v.id("agentContinuations"), revision: v.number() },
  handler: async (ctx, args): Promise<boolean> => {
    const row = await ctx.db.get(args.continuationId);
    // Delivered, changed, or waiting out a failed try, which has a look of its own.
    if (!row || row.state !== "ready" || row.revision !== args.revision || (row.nextTryAt ?? 0) > Date.now()) return false;
    await ctx.scheduler.runAfter(0, internal.agents.collab.again.insist, args);
    return true;
  },
});

export const insist = internalAction({
  args: { continuationId: v.id("agentContinuations"), revision: v.number() },
  handler: async (ctx, args): Promise<null> => {
    await steady(() => ctx.runMutation(internal.agents.collab.deliver.deliver, args));
    return null;
  },
});
