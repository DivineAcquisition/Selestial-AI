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

import { companyMutation, staffQuery } from "./lib/builders";
import { cleanArea, fingerprintOf, isFailureKind, parseFingerprint, routePattern } from "./lib/failures";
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

/** How many reports the staff view reads: enough for a day of a busy failure, bounded so the page stays quick. */
const RECENT_CAP = 2000;

/**
 * For the staff Reliability page: failures screens reported in the last day, grouped by where they happened.
 * Counts and distinct hashes only; there is nothing else to show (no text, no ids were ever kept).
 */
export const recent = staffQuery({
  args: {},
  handler: async (ctx) => {
    const since = Date.now() - 24 * 60 * MINUTE;
    const rows = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", "client_failure").gt("at", since))
      .order("desc")
      .take(RECENT_CAP + 1);
    const groups = new Map<string, { reports: number; people: Set<string>; workspaces: Set<string>; codes: Set<string>; lastAt: number }>();
    for (const row of rows.slice(0, RECENT_CAP)) {
      const group = groups.get(row.source) ?? { reports: 0, people: new Set<string>(), workspaces: new Set<string>(), codes: new Set<string>(), lastAt: row.at };
      group.reports += 1;
      if (row.reporter) group.people.add(row.reporter);
      if (row.workspace) group.workspaces.add(row.workspace);
      group.codes.add(row.detail);
      group.lastAt = Math.max(group.lastAt, row.at);
      groups.set(row.source, group);
    }
    const failures = [...groups.entries()].map(([fingerprint, group]) => {
      const parsed = parseFingerprint(fingerprint);
      return { fingerprint, area: parsed?.area ?? fingerprint, kind: parsed?.kind ?? "unknown", route: parsed?.route ?? "", reports: group.reports, people: group.people.size, workspaces: group.workspaces.size, codes: [...group.codes].slice(0, 5), lastAt: group.lastAt };
    });
    failures.sort((a, b) => b.workspaces - a.workspaces || b.people - a.people || b.lastAt - a.lastAt);
    return { since, capped: rows.length > RECENT_CAP, failures: failures.slice(0, 50) };
  },
});
