/**
 * Account health in Help & Support (docs/support/00-architecture.md, Phase 2): for the Owner and Managers, how
 * each part of the set-up stands, read from what Selestial already recorded (lib/support/health.ts), and a
 * "Check again" that asks a provider once through the same work Selestial's own scheduled checks use.
 *
 * Office members don't see account health. When they report a problem, the account status for its area still
 * goes to Selestial's team with the request (supportRequests.create); `forArea` tells them so without the details.
 *
 * Works while the account is locked: that is when people most need to see what is wrong.
 */
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { billingState } from "./lib/billing/access";
import { companyQuery, managerMutation, managerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { allow } from "./lib/rateLimit";
import { isManager } from "./lib/roles";
import { accountHealth, AREA_HEALTH, HEALTH_LABELS, overallTone, type Detail, type HealthKey, type HealthRow } from "./lib/support/health";
import { areaValidator } from "./lib/support/requestCatalog";
import { healthKeyValidator } from "./lib/support/requestSchema";

/** How long a check may take before the row stops saying "Checking" and says no answer came yet. */
export const CHECK_WINDOW_MS = 3 * 60_000;
/** Each part can be checked again this often per company, and all parts together this often. */
export const CHECK_LIMITS = { perPart: 3, perPartWindowMs: 15 * 60_000, perCompany: 12, perCompanyWindowMs: 60 * 60_000 } as const;

export type LiveRow = HealthRow & { checking: boolean; unanswered: boolean; askedAt: number | null };

/** Adds what "Check again" is doing: asked and waiting, or asked and no answer written yet. */
async function withChecks(ctx: QueryCtx, companyId: Id<"companies">, rows: HealthRow[], now: number): Promise<LiveRow[]> {
  const out: LiveRow[] = [];
  for (const row of rows) {
    const asked = await ctx.db
      .query("supportChecks")
      .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", row.key))
      .first();
    const askedAt = asked?.requestedAt ?? null;
    // Answered once the row's own facts are newer than the question.
    const waiting = askedAt !== null && (row.checkedAt === null || row.checkedAt < askedAt);
    out.push({ ...row, askedAt, checking: waiting && now - askedAt! < CHECK_WINDOW_MS, unanswered: waiting && now - askedAt! >= CHECK_WINDOW_MS && now - askedAt! < 24 * 60 * 60_000 });
  }
  return out;
}

function detailFor(role: string): Detail {
  return role === "owner" ? "owner" : "manager";
}

/** Every part, for the Owner and Managers. */
export const overview = managerQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await withChecks(ctx, ctx.companyId, await accountHealth(ctx, ctx.company, detailFor(ctx.role), undefined, now), now);
    return { tone: overallTone(rows), rows, readAt: now };
  },
});

/**
 * What a report about `area` would carry. The Owner and Managers see the rows themselves; Office sees only
 * which parts go to Selestial's team, never their state.
 */
export const forArea = companyQuery({
  args: { area: areaValidator },
  whileLocked: true,
  handler: async (ctx, args) => {
    const keys = AREA_HEALTH[args.area];
    const parts = keys.map((key) => ({ key, label: HEALTH_LABELS[key] }));
    if (!keys.length) return { parts, rows: null };
    if (!isManager(ctx.role)) return { parts, rows: null };
    return { parts, rows: await accountHealth(ctx, ctx.company, detailFor(ctx.role), keys) };
  },
});

/**
 * Asks the provider about one part again. What runs is the same work Selestial's own checks schedule, so it
 * can't do anything a scheduled check wouldn't: it reads, and records what it finds.
 *  - Email: reads each connected inbox (one read at a time per inbox; a read already running is left alone).
 *  - Texting: asks the carriers' registry about an active or paused number's campaign.
 *  - Other apps (Owner): QuickBooks and Quo check their connection. Google, Jobber and Housecall Pro are checked when used.
 *  - Imports: runs the import's checks again in Selestial. No provider is involved.
 *  - Billing (Owner): refreshes the plan and credits from billing, and asks Stripe about an unpaid invoice.
 */
export const checkAgain = managerMutation({
  anyArea: true,
  args: { key: healthKeyValidator },
  whileLocked: true,
  support: { capability: "agents.recover", summary: "checked account health again" },
  handler: async (ctx, args) => {
    const key: HealthKey = args.key;
    const owner = ctx.role === "owner";
    if ((key === "billing" || key === "apps") && !owner) throw userError("Only the Owner can check this again.", "not_allowed");
    const scheduled = await plan(ctx, ctx.company, key);
    if (!scheduled.length) throw userError("There's nothing Selestial can check again here right now.");
    if (!(await allow(ctx, `health-check:${ctx.companyId}:${key}`, CHECK_LIMITS.perPart, CHECK_LIMITS.perPartWindowMs))) throw userError("Checked a few times already. Selestial keeps checking on its own; try again in a few minutes.", "limit");
    if (!(await allow(ctx, `health-check:${ctx.companyId}`, CHECK_LIMITS.perCompany, CHECK_LIMITS.perCompanyWindowMs))) throw userError("Checked many times this hour. Try again later.", "limit");
    for (const run of scheduled) await run();
    const now = Date.now();
    const existing = await ctx.db
      .query("supportChecks")
      .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key))
      .first();
    if (existing) await ctx.db.patch(existing._id, { requestedAt: now, requestedBy: ctx.member._id });
    else await ctx.db.insert("supportChecks", { companyId: ctx.companyId, key, requestedAt: now, requestedBy: ctx.member._id });
    return { asked: scheduled.length };
  },
});

type Ctx = Parameters<Parameters<typeof managerMutation>[0]["handler"]>[0];

/** The scheduled work for one part, not yet started: nothing runs unless every limit allows it. */
async function plan(ctx: Ctx, company: Doc<"companies">, key: HealthKey): Promise<(() => Promise<unknown>)[]> {
  const runs: (() => Promise<unknown>)[] = [];
  if (key === "email") {
    const inboxes = await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .take(20);
    for (const inbox of inboxes) if (inbox.provider !== "mock" && (inbox.status === "connected" || inbox.status === "error")) runs.push(() => ctx.scheduler.runAfter(0, internal.recruiterInbox.sync, { connectionId: inbox._id }));
  } else if (key === "texting") {
    const request = await ctx.db
      .query("textingRequests")
      .withIndex("by_company_requested", (q) => q.eq("companyId", company._id))
      .order("desc")
      .first();
    if (request && (request.status === "active" || request.status === "interrupted") && request.campaignId) runs.push(() => ctx.scheduler.runAfter(0, internal.texting.checkActive, { requestId: request._id }));
  } else if (key === "apps") {
    const quickbooks = await ctx.db
      .query("quickbooksConnections")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .first();
    if (quickbooks && quickbooks.status !== "disconnected") runs.push(() => ctx.scheduler.runAfter(0, internal.quickbooks.check, { connectionId: quickbooks._id }));
    const quo = await ctx.db
      .query("quoConnections")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .first();
    if (quo && quo.status !== "disconnected") runs.push(() => ctx.scheduler.runAfter(0, internal.quo.check, { connectionId: quo._id, clear: true }));
  } else if (key === "imports") {
    const migration = await ctx.db
      .query("migrations")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .order("desc")
      .first();
    if (migration && migration.status === "open" && !migration.checking) {
      runs.push(async () => {
        // The same as the import screen's own re-check: a newer check token replaces an older one.
        const token = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        await ctx.db.patch(migration._id, { dirty: true, checking: { token, startedAt: Date.now() }, updatedAt: Date.now() });
        await ctx.scheduler.runAfter(800, internal.migration.check, { migrationId: migration._id, token });
      });
    }
  } else if (key === "billing") {
    if (billingState().connected) {
      runs.push(() => ctx.scheduler.runAfter(0, internal.billing.syncCompany, { companyId: company._id }));
      if (company.billingLockedAt !== undefined) runs.push(() => ctx.scheduler.runAfter(0, internal.billingLock.recheck, { companyId: company._id }));
    }
  }
  return runs;
}
