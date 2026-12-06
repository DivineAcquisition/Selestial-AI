/**
 * Two internal helpers for the recovery rehearsal (tests/backend/recovery-rehearsal.mjs): store a small
 * marker file before the snapshot, and read it back from the restored copy, to prove file storage came
 * across. Internal only (the backend's admin key), and refused on production, so they never add a file to a
 * customer-bearing deployment.
 */
import { v } from "convex/values";

import { internalAction } from "./_generated/server";
import { environment } from "./lib/environment";

const MARKER = "Selestial recovery rehearsal marker";

function refuseProduction() {
  if (environment() === "production") throw new Error("The rehearsal helpers do not run on production.");
}

export const storeMarker = internalAction({
  args: {},
  handler: async (ctx) => {
    refuseProduction();
    const storageId = await ctx.storage.store(new Blob([`${MARKER} ${new Date().toISOString()}`], { type: "text/plain" }));
    return { storageId };
  },
});

export const readMarker = internalAction({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    refuseProduction();
    const blob = await ctx.storage.get(args.storageId);
    const text = blob ? await blob.text() : null;
    return { found: blob !== null, matches: text?.startsWith(MARKER) === true };
  },
});
