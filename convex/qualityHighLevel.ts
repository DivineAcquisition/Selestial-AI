/**
 * Quality's "Connect HighLevel" button. HighLevel is now one connection per company, shared by every agent
 * (convex/highlevel.ts, docs/integrations/highlevel.md); Quality reads through it the way it reads through Quo, with
 * its own row in `qualityConnections` pointing at the shared connection (`highlevelConnectionId`).
 *
 * Installs that Quality made on its own before the shared connection are moved by convex/highlevelMigration.ts.
 */
import { v } from "convex/values";

import { beginInstall } from "./highlevel";
import { entitledBuilders } from "./lib/builders";

const { ownerMutation } = entitledBuilders({ agent: "quality" });

/** Starts the shared install; the Owner finishes setup (agents, history) in Settings › Connected apps › HighLevel. */
export const start = ownerMutation({
  args: { returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => beginInstall(ctx, args.returnTo),
});
