/**
 * Key health, for staff (/staff/keys): runs one harmless check per provider key on this deployment and keeps the
 * verdicts (convex/lib/keyHealth.ts has the checks and what each one sends). Nothing is sent, bought, charged or
 * changed at any provider, and no key or provider answer is stored: only a verdict and short words.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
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

/** The newest run, and which backend this is. Other staff learn only that the page is for admins. */
export const latest = staffQuery({
  args: {},
  handler: async (ctx) => {
    if (!isAdmin(ctx)) return { allowed: false as const, environment: environment(), run: null };
    const run = await ctx.db.query("keyChecks").withIndex("by_started").order("desc").first();
    // A run whose action never reported back is shown as stopped, so the button is offered again.
    const stuck = run?.status === "running" && Date.now() - run.startedAt > RUN_TIMEOUT_MS;
    return { allowed: true as const, environment: environment(), run: run ? { ...run, status: stuck ? ("stopped" as const) : run.status } : null };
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
