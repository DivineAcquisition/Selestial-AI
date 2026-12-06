/** The connection a Quo webhook address names, when it is a real connection id. */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internalQuery } from "./_generated/server";

export const connectionFor = internalQuery({
  args: { raw: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("quoConnections", args.raw.replace(/\/+$/, ""));
    return id && (await ctx.db.get(id)) ? id : null;
  },
});
