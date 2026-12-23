/**
 * Key health, for staff (/staff/keys): runs one harmless check per provider key on this deployment and keeps the
 * verdicts (convex/lib/keyHealth.ts has the checks and what each one sends). Nothing is sent, bought, charged or
 * changed at any provider, and no key or provider answer is stored: only a verdict and short words.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, type QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { notAllowed } from "./lib/errors";
import { runKeyChecks } from "./lib/keyHealth";
import { environment } from "./lib/environment";

const RUN_TIMEOUT_MS = 2 * 60_000;

const resultValidator = v.object({
  key: v.string(),
  label: v.string(),
  group: v.string(),
  names: v.array(v.string()),
  state: v.union(v.literal("passed"), v.literal("failed"), v.literal("warning"), v.literal("not_set"), v.literal("untestable")),
  detail: v.string(),
});

/** Admins only, as Account economics: a check calls every outside provider with this backend's keys. */
const isAdmin = (ctx: { staff: { role: string } }) => ctx.staff.role === "admin";

export type KeyEvidence = { at: number | null; words: string };

/** Where each webhook's provider calls in (convex/http.ts). */
export const WEBHOOK_ROUTES: Record<string, string> = {
  wh_stripe_connect: "/webhooks/stripe",
  wh_stripe_billing: "/webhooks/stripe-billing",
  wh_autumn: "/webhooks/autumn",
  wh_resend: "/webhooks/resend",
  wh_clerk: "/webhooks/clerk",
  wh_telnyx: "/webhooks/telnyx",
  wh_square: "/webhooks/square",
  wh_cal: "/webhooks/cal",
  wh_iclosed: "/webhooks/iclosed",
};

const newest = (rows: (number | undefined)[]) => {
  const known = rows.filter((at): at is number => at !== undefined);
  return known.length ? Math.max(...known) : null;
};

/**
 * What real use says about each key, apart from the check: a key can be accepted and nothing ever go through it. Times
 * only, across all companies; never whose. A key with nothing here has no such record to read.
 */
async function evidence(ctx: QueryCtx): Promise<Record<string, KeyEvidence>> {
  const out: Record<string, KeyEvidence> = {};
  const say = (key: string, at: number | null, did: string, never: string) => (out[key] = { at, words: at === null ? never : did });
  for (const [key, route] of Object.entries(WEBHOOK_ROUTES)) {
    const row = await ctx.db
      .query("webhookDeliveries")
      .withIndex("by_route", (q) => q.eq("route", route))
      .first();
    say(key, row?.lastAcceptedAt ?? null, "Last signed delivery accepted", "No signed delivery seen yet, so the secret isn't proven");
  }
  // The last message of each channel its provider said was delivered: the newest few hundred cover both.
  const delivered = await ctx.db
    .query("messages")
    .withIndex("by_status_attempted", (q) => q.eq("status", "delivered"))
    .order("desc")
    .take(200);
  say("telnyx", newest(delivered.filter((m) => (m.channel ?? "sms") === "sms").map((m) => m.deliveredAt ?? m.attemptedAt)), "Last text confirmed delivered (any text provider)", "No recent text is confirmed delivered");
  say("resend", newest(delivered.filter((m) => m.channel === "email").map((m) => m.deliveredAt ?? m.attemptedAt)), "Last company email confirmed delivered", "No recent company email is confirmed delivered");
  const google = await ctx.db.query("googleConnections").order("desc").take(200);
  say("google_oauth", newest(google.filter((c) => c.status === "connected").map((c) => c.lastRefreshAt)), "Last time a company's Google access was renewed", "No company's Google access has been renewed yet");
  const square = await ctx.db.query("squareConnections").order("desc").take(100);
  say("square", newest(square.map((c) => c.refreshedAt ?? c.confirmedAt)), "Last time a company's Square access was granted or renewed", "No company has connected Square yet");
  const qbo = await ctx.db.query("quickbooksConnections").order("desc").take(100);
  say("quickbooks", newest(qbo.map((c) => c.lastCheckedAt ?? c.lastRefreshAt)), "Last time a company's QuickBooks answered", "No company has connected QuickBooks yet");
  const highlevel = await ctx.db.query("highlevelConnections").order("desc").take(100);
  say("highlevel_app", newest(highlevel.map((c) => c.lastSuccessAt)), "Last successful read of a company's HighLevel", "No company's HighLevel has been read yet");
  const events = await ctx.db.query("metaEvents").withIndex("by_status_next", (q) => q.eq("status", "accepted")).order("desc").take(50);
  say("meta", newest(events.map((e) => e.acceptedAt ?? e.updatedAt)), "Last conversion event Meta accepted", "Meta has accepted no event from this backend yet");
  const usage = await ctx.db.query("aiUsage").order("desc").take(300);
  for (const provider of ["anthropic", "openai", "gemini", "openrouter"]) say(provider, newest(usage.filter((u) => u.provider === provider && u.outcome === "ok").map((u) => u.at)), "Last answer used for real work", "No recent work used it");
  const crm = (await ctx.db.query("acquisitionSettings").first())?.health.ghl;
  say("highlevel_own", crm?.lastOkAt ?? null, "Last successful sync of Selestial's own prospects", "Selestial's own prospects have not synced yet");
  return out;
}

/** The newest run, and which backend this is. Other staff learn only that the page is for admins. */
export const latest = staffQuery({
  args: {},
  handler: async (ctx) => {
    if (!isAdmin(ctx)) return { allowed: false as const, environment: environment(), run: null, evidence: {} as Record<string, KeyEvidence> };
    const run = await ctx.db.query("keyChecks").withIndex("by_started").order("desc").first();
    // A run whose action never reported back is shown as stopped, so the button is offered again.
    const stuck = run?.status === "running" && Date.now() - run.startedAt > RUN_TIMEOUT_MS;
    return { allowed: true as const, environment: environment(), run: run ? { ...run, status: stuck ? ("stopped" as const) : run.status } : null, evidence: await evidence(ctx) };
  },
});

export const start = staffMutation({
  args: {},
  handler: async (ctx) => {
    if (!isAdmin(ctx)) notAllowed();
    const running = await ctx.db.query("keyChecks").withIndex("by_started").order("desc").first();
    if (running?.status === "running" && Date.now() - running.startedAt <= RUN_TIMEOUT_MS) return running._id;
    const id = await ctx.db.insert("keyChecks", { startedAt: Date.now(), startedBy: ctx.staff._id, status: "running", results: [] });
    await ctx.scheduler.runAfter(0, internal.keyHealth.run, { id });
    return id;
  },
});

export const run = internalAction({
  args: { id: v.id("keyChecks") },
  handler: async (ctx, args) => {
    const results = await runKeyChecks();
    await ctx.runMutation(internal.keyHealth.done, { id: args.id, results });
    return null;
  },
});

export const done = internalMutation({
  args: { id: v.id("keyChecks"), results: v.array(resultValidator) },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.id, { status: "done", finishedAt: Date.now(), results: args.results });
    return null;
  },
});
