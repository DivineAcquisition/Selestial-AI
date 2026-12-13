/**
 * Failures a screen could only report (docs/reliability/04-errors.md). A background save, a read marker or a
 * refresh that fails used to be thrown away (audit finding 07). The screen now reports what kind of failure it
 * was, where, and on which route with every identifier removed. Nothing else is sent: no message text, no
 * error words and no record ids. The reporter and workspace are kept only as one-way hashes, for counting.
 *
 * The `client_failures` check (convex/lib/operations/detectors.ts) opens an incident when the same failure
 * happens to several people or companies in half an hour, and closes it once it stops. A report never fails
 * the screen: a refused or rate-limited report is dropped quietly.
 */
import { v } from "convex/values";

import { companyMutation } from "./lib/builders";
import { cleanArea, fingerprintOf, isFailureKind, routePattern } from "./lib/failures";
import { allow } from "./lib/rateLimit";

const MINUTE = 60 * 1000;
/** Per person: plenty for a screen that is genuinely failing, too few to fill the table. */
const REPORTS_PER_WINDOW = 20;
const WINDOW_MS = 10 * MINUTE;

async function shortHash(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`selestial.client-failure.v1:${text}`)));
  return Array.from(digest.slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const report = companyMutation({
  // A locked workspace's screens fail too, and those are the ones worth seeing.
  whileLocked: true,
  args: {
    area: v.string(),
    kind: v.string(),
    route: v.string(),
    code: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const area = cleanArea(args.area);
    if (!area || !isFailureKind(args.kind)) return { recorded: false };
    if (!(await allow(ctx, `clientFailures.report:${ctx.member._id}`, REPORTS_PER_WINDOW, WINDOW_MS))) return { recorded: false };
    const code = args.code && /^[a-z_]{2,32}$/.test(args.code) ? args.code : args.kind;
    await ctx.db.insert("opsSignals", {
      kind: "client_failure",
      source: fingerprintOf(area, args.kind, routePattern(args.route)),
      detail: code,
      at: Date.now(),
      reporter: await shortHash(ctx.member._id),
      workspace: await shortHash(ctx.companyId),
    });
    return { recorded: true };
  },
});
