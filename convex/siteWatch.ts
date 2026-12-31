/**
 * Whether Selestial's own website answers, asked from here every five minutes (docs/operations/06-heartbeat.md). The
 * website runs on Vercel and this on Convex, so each can say when the other has stopped: Vercel asks this backend the same
 * way (src/app/api/watch/route.ts). Two misses in a row are an incident (`website`, convex/lib/operations/detectors.ts),
 * and staff are alerted as for any other.
 *
 *   probe   internal action, production only: loads two public pages, each tried twice
 *   record  internal mutation: keeps the answer, and only the last week of answers
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import { linkOrigin } from "./lib/dispatch/links";
import { isNonProduction } from "./lib/environment";
import { appOrigin } from "./lib/invitations";

const KEEP = 7 * 24 * 60 * 60 * 1000;

/** Sign-in, which everyone in an office opens, and the host customers' and cleaners' links open on. */
function pages(): string[] {
  const app = appOrigin();
  const link = linkOrigin();
  return [...new Set([app ? `${app}/login` : null, link ? `${link}/robots.txt` : null].filter((url): url is string => url !== null))];
}

async function problemWith(url: string): Promise<string | null> {
  let problem: string | null = null;
  for (const wait of [0, 5000]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "selestial-uptime-monitor" } });
      if (response.status < 400) return null;
      problem = `answered ${response.status}`;
    } catch {
      problem = "did not answer";
    }
  }
  return `${new URL(url).host}${new URL(url).pathname} ${problem}`;
}

export const probe = internalAction({
  args: {},
  handler: async (ctx): Promise<null> => {
    const asked = pages();
    if (isNonProduction() || asked.length === 0) return null;
    const problems = (await Promise.all(asked.map(problemWith))).filter((problem) => problem !== null);
    await ctx.runMutation(internal.siteWatch.record, { ok: problems.length === 0, detail: problems.join("; ") || "Answered." });
    return null;
  },
});

export const record = internalMutation({
  args: { ok: v.boolean(), detail: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    await ctx.db.insert("opsSignals", { kind: "site_probe", source: "website", detail: args.detail.slice(0, 300), at: now, outcome: args.ok ? "ok" : "unreachable" });
    const old = await ctx.db
      .query("opsSignals")
      .withIndex("by_kind_at", (q) => q.eq("kind", "site_probe").lt("at", now - KEEP))
      .take(100);
    for (const row of old) await ctx.db.delete(row._id);
    return null;
  },
});
