/** Starts the run for an event once the change that recorded it is done (events.ts runForEvent). */
import { v } from "convex/values";

import { internalMutation } from "../../_generated/server";
import { runForEvent } from "./events";

export const start = internalMutation({
  args: { eventId: v.id("events") },
  handler: async (ctx, args): Promise<null> => {
    const event = await ctx.db.get(args.eventId);
    if (event) await runForEvent(ctx, { id: event._id, companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject });
    return null;
  },
});
