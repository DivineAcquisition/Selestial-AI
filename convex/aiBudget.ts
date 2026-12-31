/**
 * The functions behind the monthly AI ceiling (docs/economics/11-ai-ceiling.md). The rules are in lib/aiBudget; these run
 * them as transactions.
 *
 *  - Internal: what lib/aiBudget/paid.ts calls around each send, the sweeps that find lost ones, and the daily comparison.
 *  - Staff admins: read it all, stop and restart paid AI, say what an unknown cost was, enter an invoice, lower a limit.
 *    Nobody can raise a limit above the ceiling: it isn't stored anywhere (lib/aiBudget/policy.ts).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { compareMonth, countBefore, workspacesOf } from "./lib/aiBudget/backfill";
import { claim as claimOnce, hasRoom, leave as leaveOpen, limitFor, OFFER_SCOPES, ownerOf, periodOf, raise, release as letGo, reserve as setAside, settle as count, sweepLeases, type Reserved } from "./lib/aiBudget/ledger";
import { effectiveLimit, exposureOf, forecastExhaustion, HARD_LIMIT_MICROS, monthBounds, monthOf, OPERATING_LIMIT_MICROS, PLAN_LIMITS_MICROS, planLimit, PLATFORM_LIMITS_MICROS, type PlatformWork } from "./lib/aiBudget/policy";
import { expiringTariffs, isFresh, OTHER_TARIFFS, TOKEN_TARIFFS, UNIT_TARIFFS } from "./lib/aiBudget/tariffs";
import { staffMutation, staffQuery } from "./lib/builders";
import { DELIVERY, deliveryMargin, supportUsd, USAGE_USD } from "./lib/economics/delivery";
import { planRevenueCents } from "./lib/economics/governorStore";
import { userError } from "./lib/errors";
import { requireAdmin } from "./economics";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const payerValidator = v.union(v.object({ companyId: v.id("companies") }), v.object({ executionId: v.id("aiExecutions") }), v.object({ platform: v.union(...(Object.keys(PLATFORM_LIMITS_MICROS) as PlatformWork[]).map((name) => v.literal(name))) }));
const usedValidator = v.object({ inputTokens: v.optional(v.number()), outputTokens: v.optional(v.number()), cacheReadTokens: v.optional(v.number()), cacheWriteTokens: v.optional(v.number()), seconds: v.optional(v.number()), characters: v.optional(v.number()) });

// ── Around each send ────────────────────────────────────────────────────────────────────────────

export const reserve = internalMutation({
  args: {
    payer: payerValidator,
    key: v.string(),
    task: v.string(),
    once: v.optional(v.boolean()),
    claim: v.optional(v.boolean()),
    agent: v.string(),
    what: v.string(),
    work: v.union(v.literal("customer"), v.literal("discretionary")),
    provider: v.string(),
    model: v.string(),
    fingerprint: v.string(),
    tariff: v.string(),
    boundMicros: v.number(),
    leaseMs: v.number(),
  },
  handler: (ctx, args): Promise<Reserved> => setAside(ctx, args, Date.now()),
});

export const claim = internalMutation({ args: { attemptId: v.id("aiSpendAttempts") }, handler: (ctx, args): Promise<boolean> => claimOnce(ctx, args.attemptId, Date.now()) });

export const settle = internalMutation({
  args: { attemptId: v.id("aiSpendAttempts"), micros: v.number(), evidence: v.string(), used: v.optional(usedValidator), requestId: v.optional(v.string()) },
  handler: (ctx, args): Promise<"settled" | "already" | "missing"> => count(ctx, args, Date.now()),
});

export const leave = internalMutation({
  args: { attemptId: v.id("aiSpendAttempts"), why: v.string(), atMostMicros: v.optional(v.number()), requestId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    await leaveOpen(ctx, args.attemptId, args, Date.now());
    return null;
  },
});

export const release = internalMutation({
  args: { attemptId: v.id("aiSpendAttempts"), evidence: v.string() },
  handler: async (ctx, args): Promise<null> => {
    await letGo(ctx, args.attemptId, args.evidence, Date.now());
    return null;
  },
});

/** Adds up one page of what a company spent before the ceiling began. */
export const countStep = internalMutation({
  args: { payer: payerValidator },
  handler: async (ctx, args): Promise<"counting" | "open" | "held"> => {
    const now = Date.now();
    const owner = await ownerOf(ctx, args.payer);
    const period = owner ? await periodOf(ctx, owner.owner, monthOf(now)) : null;
    if (!period) return "open";
    return countBefore(ctx, period._id, now);
  },
});

const REASON_TITLES: Record<string, string> = {
  exhausted: "AI work is stopping: the month's room is used",
  too_large: "A piece of AI work didn't fit in the month's room",
  blocked: "A kind of AI work can't be given a limit, so it is off",
  unavailable: "AI work couldn't be checked against the ceiling",
};
const REASON_NEXT: Record<string, string> = {
  exhausted: "Look at the company's most expensive work this month. Tell the Owner what still works and when AI work opens again.",
  too_large: "See which work it was. Smaller requests still run.",
  blocked: "Record a verified price and an enforceable limit in lib/aiBudget/tariffs.ts, or leave it off.",
  unavailable: "Check the backend's logs for the ledger's errors.",
};

/** Work that wasn't started, kept so blocked demand is reported beside what was spent. */
export const noteDenied = internalMutation({
  args: { payer: payerValidator, reason: v.string(), agent: v.string(), what: v.string(), provider: v.string(), model: v.string(), boundMicros: v.union(v.number(), v.null()), detail: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    const owner = await ownerOf(ctx, args.payer);
    if (!owner) return null;
    const month = monthOf(now);
    const facts = { reason: args.reason, agent: args.agent, what: args.what, provider: args.provider, model: args.model, boundMicros: args.boundMicros, ...(args.detail ? { detail: args.detail } : {}) };
    await ctx.db.insert("aiBudgetDenials", { owner: owner.owner, ...(owner.companyId ? { companyId: owner.companyId } : {}), month, ...facts, at: now });
    const title = REASON_TITLES[args.reason];
    if (title) {
      // A kind of work that is off is one thing to know, not one for every company that asks for it.
      const everyone = args.reason === "blocked";
      await raise(
        ctx,
        {
          kind: everyone ? "blocked_adapter" : "denied",
          owner: everyone ? "everyone" : owner.owner,
          ...(!everyone && owner.companyId ? { companyId: owner.companyId } : {}),
          month,
          condition: everyone ? `${args.provider}:${args.model}` : args.reason,
          severity: args.reason === "too_large" ? "warning" : "urgent",
          title,
          detail: `${args.what} (${args.provider} ${args.model})${args.detail ? `: ${args.detail}` : "."}`,
          next: REASON_NEXT[args.reason]!,
        },
        now,
      );
    }
    return null;
  },
});

// ── Sweeps ──────────────────────────────────────────────────────────────────────────────────────

/** Sends whose worker stopped. Ones that may have been billed stay set aside. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const done = await sweepLeases(ctx, now);
    if (done.left + done.released >= 100) await ctx.scheduler.runAfter(0, internal.aiBudget.sweep, {});
    return done;
  },
});

/** Every day: this month's owners are compared with the older cost record, and what is still unknown is brought up. */
export const daily = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    const month = monthOf(now);
    if (!args.cursor) {
      const old = await ctx.db.query("aiBudgetDenials").withIndex("by_month", (q) => q.lt("month", monthOf(now - KEEP_DENIALS_MS))).take(1_000);
      for (const row of old) await ctx.db.delete(row._id);
      await closeOver(ctx, month, now);
      for (const row of expiringTariffs(now)) {
        const late = row.staleAt <= now;
        await raise(ctx, { kind: "stale_rate", owner: "everyone", month, condition: row.id, severity: late ? "urgent" : "warning", title: late ? `The price on record for ${row.id} is out of date` : `The price on record for ${row.id} runs out on ${new Date(row.staleAt).toISOString().slice(0, 10)}`, detail: late ? "Work that needs it is refused until the price is read again." : "Work that needs it is refused after that day.", next: "Read the provider's price again and write a new version of lib/aiBudget/tariffs.ts." }, now);
      }
    }
    const page = await ctx.db
      .query("aiBudgetPeriods")
      .withIndex("by_month", (q) => q.eq("month", month))
      .paginate({ cursor: args.cursor ?? null, numItems: 50 });
    for (const [index, period] of page.page.entries()) if (period.companyId) await ctx.scheduler.runAfter(index * 200, internal.aiBudget.compare, { periodId: period._id });
    if (!page.isDone) await ctx.scheduler.runAfter(15_000, internal.aiBudget.daily, { cursor: page.continueCursor });
    return null;
  },
});

/** Closes what is no longer so: warnings about a month that has ended, a price that was read again, unknown costs since found. */
async function closeOver(ctx: Parameters<typeof raise>[0], month: string, now: number): Promise<void> {
  const expiring = new Set(expiringTariffs(now).map((row) => row.id));
  const rows = await ctx.db.query("aiBudgetIncidents").withIndex("by_state_last", (q) => q.eq("state", "open")).take(500);
  for (const row of rows) {
    const ended = row.month < month && ["stage", "denied", "forecast", "margin"].includes(row.kind);
    const read = row.kind === "stale_rate" && ![...expiring].some((id) => row.key.endsWith(`:${id}`));
    const known = row.kind === "unresolved" && ((await periodOf(ctx, row.owner, row.month))?.unresolvedMicros ?? 0) === 0;
    if (ended || read || known) await ctx.db.patch(row._id, { state: "resolved", resolvedAt: now, resolvedBy: "system", resolution: ended ? "That month has ended." : read ? "The price was read again." : "Every call's cost is known now." });
  }
}

const COMPARE_PAGE = 2_000;
/** A paying company whose month already costs more than its price can carry at 65%. On the plan's own price, not money collected. */
async function watchMargin(ctx: Parameters<typeof raise>[0], period: Doc<"aiBudgetPeriods">, now: number): Promise<void> {
  const root = period.companyId ? await ctx.db.get(period.companyId) : null;
  const cents = planRevenueCents(root);
  if (!root?.plan || !cents) return;
  const offerId = root.plan === "essentials" ? "launch" : root.plan;
  const revenue = cents / 100;
  const margin = deliveryMargin({ revenue, ai: exposureOf(period) / 1_000_000, support: supportUsd(offerId).value, usage: USAGE_USD, shared: 0 });
  if (margin === null || margin >= DELIVERY.floor) return;
  await raise(ctx, { kind: "margin", owner: period.owner, companyId: period.companyId, month: period.month, condition: "floor", severity: "warning", title: "This company costs more than its plan can carry", detail: `At its plan's price it is under ${DELIVERY.floor * 100}% before shared bills are counted.`, next: "Open the company in Platform Economics, look at its most expensive work, and check for anything repeating.", amountMicros: exposureOf(period) }, now);
}

export const compare = internalMutation({
  args: { periodId: v.id("aiBudgetPeriods"), at: v.optional(v.object({ company: v.number(), cursor: v.union(v.string(), v.null()), micros: v.number() })) },
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    const period = await ctx.db.get(args.periodId);
    if (!period?.companyId || period.state !== "open") return null;
    const began = (await ctx.db.query("aiBudgetStart").first())?.at ?? now;
    const { from, to } = monthBounds(period.month);
    const companies = await workspacesOf(ctx, period.companyId);
    const at = args.at ?? { company: 0, cursor: null, micros: 0 };
    const companyId = companies[at.company];
    if (companyId === undefined) {
      await compareMonth(ctx, period, at.micros, now);
      if (period.unresolvedMicros > 0) {
        await raise(ctx, { kind: "unresolved", owner: period.owner, companyId: period.companyId, month: period.month, condition: "open", severity: period.unresolvedMicros > OPERATING_LIMIT_MICROS / 10 ? "warning" : "info", title: "Some AI calls have no known cost yet", detail: "They are counted at the most they could have cost until someone says otherwise.", next: "Match them to the provider's usage report by request id, and enter what each one cost.", amountMicros: period.unresolvedMicros }, now);
      }
      const limit = (await limitFor(ctx, { owner: period.owner, companyId: period.companyId, plan: (await ctx.db.get(period.companyId))?.plan, since: 0 })).micros;
      const runsOut = forecastExhaustion(period.settledMicros, exposureOf(period), limit, now);
      if (runsOut !== null && runsOut > now) {
        await raise(ctx, { kind: "forecast", owner: period.owner, companyId: period.companyId, month: period.month, condition: "pace", severity: "warning", title: "This company is on pace to use its month's AI room early", detail: `At the pace so far it runs out on ${new Date(runsOut).toISOString().slice(0, 10)}.`, next: "Open the company in Platform Economics, look at its most expensive work, and check for anything repeating.", amountMicros: exposureOf(period) }, now);
      }
      await watchMargin(ctx, period, now);
      return null;
    }
    const page = await ctx.db
      .query("aiUsage")
      .withIndex("by_company_at", (q) => q.eq("companyId", companyId).gte("at", Math.max(from, began)).lt("at", to))
      .paginate({ cursor: at.cursor, numItems: COMPARE_PAGE });
    const micros = at.micros + page.page.reduce((sum, row) => sum + (row.reconciledMicros ?? row.estimatedMicros ?? 0), 0);
    await ctx.scheduler.runAfter(0, internal.aiBudget.compare, { periodId: args.periodId, at: page.isDone ? { company: at.company + 1, cursor: null, micros } : { company: at.company, cursor: page.continueCursor, micros } });
    return null;
  },
});

// ── Before the ceiling is relied on ─────────────────────────────────────────────────────────────

export const companiesPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor, numItems: 50 });
    return { ids: page.page.map((row) => row._id), cursor: page.isDone ? null : page.continueCursor };
  },
});

export const openMonth = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<"counting" | "open" | "held"> => {
    const now = Date.now();
    const owner = await ownerOf(ctx, args);
    if (!owner) return "open";
    // Nothing is spent: a reservation of nothing opens the month, and is let go at once.
    const answer = await setAside(ctx, { payer: args, key: `open:${owner.owner}:${monthOf(now)}`, task: `open:${owner.owner}`, agent: "ceiling", what: "ceiling.open_month", work: "customer", provider: "none", model: "none", fingerprint: "", tariff: "none", boundMicros: 0, leaseMs: 0 }, now);
    if (answer.ok) await letGo(ctx, answer.attemptId, "never_sent", now);
    const period = await periodOf(ctx, owner.owner, monthOf(now));
    return period?.state ?? "open";
  },
});

/**
 * Opens this month for every company and counts what each had already spent in it, so nobody waits for that at their first
 * request. Safe to run again: a month already open is left alone. `dry` only says what it would find.
 */
export const prepare = internalAction({
  args: { cursor: v.optional(v.union(v.string(), v.null())), totals: v.optional(v.object({ companies: v.number(), open: v.number(), held: v.number() })) },
  handler: async (ctx, args): Promise<{ companies: number; open: number; held: number }> => {
    const page: { ids: Id<"companies">[]; cursor: string | null } = await ctx.runQuery(internal.aiBudget.companiesPage, { cursor: args.cursor ?? null });
    const totals = { ...(args.totals ?? { companies: 0, open: 0, held: 0 }) };
    for (const companyId of page.ids) {
      let state: "counting" | "open" | "held" = await ctx.runMutation(internal.aiBudget.openMonth, { companyId });
      while (state === "counting") state = await ctx.runMutation(internal.aiBudget.countStep, { payer: { companyId } });
      totals.companies += 1;
      totals[state === "held" ? "held" : "open"] += 1;
    }
    if (page.cursor) await ctx.scheduler.runAfter(0, internal.aiBudget.prepare, { cursor: page.cursor, totals });
    return totals;
  },
});

/** Workspaces made by someone who already had one, before new ones shared a budget by themselves. Read-only: staff decide. */
export const sharedOwners = staffQuery({
  args: {},
  handler: async (ctx) => {
    requireAdmin(ctx);
    const rows = await ctx.db.query("companies").take(5_000);
    const by = new Map<string, Doc<"companies">[]>();
    for (const row of rows) if (row.deletedAt === undefined && row.createdBy) by.set(row.createdBy, [...(by.get(row.createdBy) ?? []), row]);
    return [...by.values()].filter((list) => list.length > 1).map((list) => [...list].sort((a, b) => a.createdAt - b.createdAt).map((row) => ({ companyId: row._id, name: row.name, plan: row.plan ?? null, shares: row.budgetRootId ?? null })));
  },
});

// ── Staff ───────────────────────────────────────────────────────────────────────────────────────

const reasonOf = (text: string) => {
  const reason = text.trim().slice(0, 400);
  if (reason.length < 5) throw userError("Say why, in a few words. It is kept with the change.");
  return reason;
};

const SCOPE = /^(all|provider:[a-z]{2,20}|model:[a-z]{2,20}:[\w./-]{1,100}|company:[a-z0-9]{10,64})$/i;

/** Stops paid AI at once: everywhere, one provider, one model or one company. Calls already sent finish and are counted. */
export const stop = staffMutation({
  args: { scope: v.string(), reason: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    if (!SCOPE.test(args.scope)) throw userError("Choose what to stop.");
    const on = await ctx.db
      .query("aiBudgetStops")
      .withIndex("by_scope_ended", (q) => q.eq("scope", args.scope).eq("endedAt", undefined))
      .first();
    if (on) return on._id;
    return ctx.db.insert("aiBudgetStops", { scope: args.scope, reason: reasonOf(args.reason), startedBy: ctx.staff._id, at: Date.now() });
  },
});

/** Ends a stop. The ceiling applies to everything that starts again. */
export const resume = staffMutation({
  args: { stopId: v.id("aiBudgetStops"), reason: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.stopId);
    if (!row || row.endedAt !== undefined) return null;
    await ctx.db.patch(row._id, { endedAt: Date.now(), endedBy: ctx.staff._id, endReason: reasonOf(args.reason) });
    return null;
  },
});

/** Says what a call with an unknown cost really cost, from the provider's own records. */
export const reconcileAttempt = staffMutation({
  args: { attemptId: v.id("aiSpendAttempts"), micros: v.number(), evidence: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.attemptId);
    if (!row || row.state !== "unresolved") throw userError("That call already has a cost.");
    if (!Number.isSafeInteger(args.micros) || args.micros < 0) throw userError("Enter what it cost, zero or more.");
    await count(ctx, { attemptId: row._id, micros: args.micros, evidence: `staff ${ctx.staff._id}: ${reasonOf(args.evidence)}` }, Date.now());
    return null;
  },
});

/** Opens a month that was held because earlier calls had no known cost, once staff say what to count for them. */
export const settleStart = staffMutation({
  args: { periodId: v.id("aiBudgetPeriods"), micros: v.number(), evidence: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const now = Date.now();
    const period = await ctx.db.get(args.periodId);
    if (!period || period.state !== "held") throw userError("This month isn't waiting for that.");
    if (!Number.isSafeInteger(args.micros) || args.micros < 0) throw userError("Enter what the earlier calls cost, zero or more.");
    const evidence = reasonOf(args.evidence);
    await ctx.db.patch(period._id, { state: "open", settledMicros: period.settledMicros + args.micros, broughtMicros: period.broughtMicros + args.micros, updatedAt: now });
    await closeIncidents(ctx, period.owner, period.month, "uncertain_start", ctx.staff._id, `Counted ${args.micros} millionths of a dollar. ${evidence}`, now);
    return null;
  },
});

async function closeIncidents(ctx: Parameters<typeof raise>[0], owner: string, month: string, kind: Doc<"aiBudgetIncidents">["kind"], by: Id<"staff">, resolution: string, now: number) {
  const rows = await ctx.db
    .query("aiBudgetIncidents")
    .withIndex("by_owner_month", (q) => q.eq("owner", owner).eq("month", month))
    .take(200);
  for (const row of rows) if (row.kind === kind && row.state === "open") await ctx.db.patch(row._id, { state: "resolved", resolvedAt: now, resolvedBy: by, resolution: resolution.slice(0, 500) });
}

export const resolveIncident = staffMutation({
  args: { incidentId: v.id("aiBudgetIncidents"), resolution: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.incidentId);
    if (!row || row.state === "resolved") return null;
    await ctx.db.patch(row._id, { state: "resolved", resolvedAt: Date.now(), resolvedBy: ctx.staff._id, resolution: reasonOf(args.resolution) });
    return null;
  },
});

/** Lowers the limit for one company or everyone on a plan. Anything at or above the operating limit is refused, since it would do nothing. */
export const setLimit = staffMutation({
  args: { scope: v.string(), limitMicros: v.number(), rolling: v.optional(v.boolean()), note: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    if (!/^(plan:[a-z_]{2,30}|company:[a-z0-9]{10,64})$/i.test(args.scope) && !(OFFER_SCOPES as readonly string[]).includes(args.scope)) throw userError("Choose a company, a plan or an offer.");
    if (!Number.isSafeInteger(args.limitMicros) || args.limitMicros < 0 || args.limitMicros > effectiveLimit([])) throw userError(`A limit is from $0 to $${OPERATING_LIMIT_MICROS / 1_000_000}. The ceiling itself can't be raised.`);
    const most = args.scope.startsWith("plan:") ? planLimit(args.scope.slice(5)) : null;
    if (most !== null && args.limitMicros > most) throw userError(`This plan's limit is $${most / 1_000_000}. It can be lowered here, not raised.`);
    const row = await ctx.db
      .query("aiBudgetLimits")
      .withIndex("by_scope", (q) => q.eq("scope", args.scope))
      .unique();
    const facts = { limitMicros: args.limitMicros, rolling: args.rolling === true, note: reasonOf(args.note), setBy: ctx.staff._id, at: Date.now() };
    if (row) await ctx.db.patch(row._id, { ...facts, before: [...(row.before ?? []), { limitMicros: row.limitMicros, note: row.note, setBy: row.setBy, at: row.at }].slice(-20) });
    else await ctx.db.insert("aiBudgetLimits", { scope: args.scope, ...facts });
    return null;
  },
});

/** Makes one workspace count towards another company's room. Its own month is added to that company's, so nothing is forgotten. */
export const shareBudget = staffMutation({
  args: { companyId: v.id("companies"), rootId: v.id("companies"), reason: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const [company, root] = [await ctx.db.get(args.companyId), await ctx.db.get(args.rootId)];
    if (!company || !root || company._id === root._id || root.budgetRootId) throw userError("Choose the first company, which has its own room.");
    if (company.budgetRootId) throw userError("This company already shares another's room.");
    if ((await workspacesOf(ctx, company._id)).length > 1) throw userError("Other companies share this one's room. Move them first.");
    reasonOf(args.reason);
    const now = Date.now();
    await ctx.db.patch(company._id, { budgetRootId: root._id });
    const mine = await periodOf(ctx, `company:${company._id}`, monthOf(now));
    const theirs = await periodOf(ctx, `company:${root._id}`, monthOf(now));
    // The first company's month may not be open yet; what this one spent is then in its own records, which the count reads.
    if (mine && theirs) await ctx.db.patch(theirs._id, { adjustmentMicros: theirs.adjustmentMicros + exposureOf(mine), updatedAt: now });
    return null;
  },
});

const invoiceGap = (ledger: number, invoice: number) => invoice - ledger;

/** What a provider's invoice says a month cost. A difference is an incident, never a change to the ledger. */
export const enterInvoice = staffMutation({
  args: { provider: v.string(), month: v.string(), micros: v.number(), source: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const now = Date.now();
    if (!/^\d{4}-\d{2}$/.test(args.month) || args.month > monthOf(now)) throw userError("Choose a month that has started.");
    if (!Number.isSafeInteger(args.micros) || args.micros < 0) throw userError("Enter the invoice's amount.");
    const provider = args.provider.trim().toLowerCase().slice(0, 40);
    await ctx.db.insert("aiProviderInvoices", { provider, month: args.month, micros: args.micros, source: reasonOf(args.source), enteredBy: ctx.staff._id, at: now });
    const periods = await ctx.db
      .query("aiBudgetPeriods")
      .withIndex("by_month", (q) => q.eq("month", args.month))
      .take(5_000);
    const ledger = periods.reduce((sum, row) => sum + (row.byProvider[provider] ?? 0), 0);
    const gap = invoiceGap(ledger, args.micros);
    if (Math.abs(gap) > 1_000_000 + args.micros / 50) {
      await raise(ctx, { kind: "invoice_mismatch", owner: "everyone", month: args.month, condition: provider, severity: gap > 0 ? "urgent" : "warning", title: gap > 0 ? `${provider} billed more than the ledger counted` : `The ledger counted more than ${provider} billed`, detail: `Invoice ${args.micros}, ledger ${ledger} (millionths of a dollar).`, next: gap > 0 ? "Look for calls made outside Selestial's backend, or a price that changed." : "Check the calls still marked unknown, and whether the invoice covers the whole month.", amountMicros: Math.abs(gap) }, now);
    }
    return { ledgerMicros: ledger, gapMicros: gap };
  },
});

/** The ceiling at a glance, for Staff › Platform Economics. Amounts are millionths of a dollar. */
export const overview = staffQuery({
  args: { month: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    const now = Date.now();
    const month = args.month && /^\d{4}-\d{2}$/.test(args.month) ? args.month : monthOf(now);
    const rows = await ctx.db
      .query("aiBudgetPeriods")
      .withIndex("by_month", (q) => q.eq("month", month))
      .take(2_000);
    const stops = (await ctx.db.query("aiBudgetStops").order("desc").take(200)).filter((row) => row.endedAt === undefined);
    const incidents = await ctx.db
      .query("aiBudgetIncidents")
      .withIndex("by_state_last", (q) => q.eq("state", "open"))
      .order("desc")
      .take(100);
    const denials = await ctx.db
      .query("aiBudgetDenials")
      .withIndex("by_month", (q) => q.eq("month", month))
      .take(5_000);
    const invoices = (await ctx.db.query("aiProviderInvoices").withIndex("by_month_provider", (q) => q.eq("month", month)).take(100)).map((row) => ({ provider: row.provider, micros: row.micros, source: row.source, at: row.at }));
    const deniedBy = new Map<string, { count: number; micros: number; unknown: number }>();
    for (const row of denials) {
      const entry = deniedBy.get(row.owner) ?? { count: 0, micros: 0, unknown: 0 };
      deniedBy.set(row.owner, { count: entry.count + 1, micros: entry.micros + (row.boundMicros ?? 0), unknown: entry.unknown + (row.boundMicros === null ? 1 : 0) });
    }
    const names = new Map<string, string>();
    const nameOf = async (id: Id<"companies"> | undefined) => {
      if (!id) return null;
      if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "A deleted company");
      return names.get(id)!;
    };
    const owners = [];
    for (const row of rows) {
      const company = row.companyId ? await ctx.db.get(row.companyId) : null;
      const { micros: limit, rolling } = await limitFor(ctx, { owner: row.owner, ...(row.companyId ? { companyId: row.companyId } : {}), ...(company?.plan ? { plan: company.plan } : {}), since: 0 });
      const exposure = exposureOf(row);
      owners.push({
        periodId: row._id,
        owner: row.owner,
        companyId: row.companyId ?? null,
        name: company?.name ?? (row.companyId ? "A deleted company" : row.owner.slice("platform:".length)),
        plan: company?.plan ?? null,
        state: row.state,
        limitMicros: limit,
        rolling,
        settledMicros: row.settledMicros,
        openMicros: row.openMicros,
        unresolvedMicros: row.unresolvedMicros,
        adjustmentMicros: row.adjustmentMicros,
        mirroredMicros: row.mirroredMicros,
        remainingMicros: Math.max(0, limit - exposure),
        runsOutAt: month === monthOf(now) ? forecastExhaustion(row.settledMicros, exposure, limit, now) : null,
        calls: row.calls,
        byAgent: row.byAgent,
        byProvider: row.byProvider,
        denied: deniedBy.get(row.owner) ?? { count: 0, micros: 0, unknown: 0 },
        comparedAt: row.comparedAt ?? null,
      });
    }
    return {
      month,
      now,
      hardLimitMicros: HARD_LIMIT_MICROS,
      operatingLimitMicros: OPERATING_LIMIT_MICROS,
      planLimits: Object.entries(PLAN_LIMITS_MICROS).map(([plan, limitMicros]) => ({ scope: `plan:${plan}`, limitMicros })),
      owners: owners.sort((a, b) => b.settledMicros - a.settledMicros),
      stops: await Promise.all(stops.map(async (row) => ({ stopId: row._id, scope: row.scope, reason: row.reason, bySystem: row.startedBy === "system", at: row.at, company: row.scope.startsWith("company:") ? await nameOf(ctx.db.normalizeId("companies", row.scope.slice(8)) ?? undefined) : null }))),
      incidents: await Promise.all(incidents.map(async (row) => ({ incidentId: row._id, kind: row.kind, severity: row.severity, title: row.title, detail: row.detail, next: row.next, amountMicros: row.amountMicros ?? null, count: row.count, lastAt: row.lastAt, month: row.month, companyId: row.companyId ?? null, company: await nameOf(row.companyId) }))),
      invoices,
      byProvider: rows.reduce<Record<string, number>>((all, row) => Object.entries(row.byProvider).reduce((sum, [key, micros]) => ({ ...sum, [key]: (sum[key] ?? 0) + micros }), all), {}),
      limits: (await ctx.db.query("aiBudgetLimits").take(500)).filter((row) => !row.scope.startsWith("company:")).map((row) => ({ scope: row.scope, limitMicros: row.limitMicros, rolling: row.rolling === true, note: row.note, at: row.at })),
      tariffs: [...TOKEN_TARIFFS.map((row) => ({ id: `${row.provider} ${row.model}`, verifiedOn: row.verifiedOn, fresh: isFresh(row.verifiedOn, now), source: row.source })), ...[...UNIT_TARIFFS, ...OTHER_TARIFFS].map((row) => ({ id: row.id.replaceAll(":", " "), verifiedOn: row.verifiedOn, fresh: isFresh(row.verifiedOn, now), source: row.source }))],
      complete: rows.length < 2_000 && denials.length < 5_000,
    };
  },
});

/** One company's month: every send, the dearest first, and what didn't start. */
export const company = staffQuery({
  args: { companyId: v.id("companies"), month: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    const month = args.month && /^\d{4}-\d{2}$/.test(args.month) ? args.month : monthOf(Date.now());
    const owner = await ownerOf(ctx, { companyId: args.companyId });
    if (!owner) return null;
    const { from, to } = monthBounds(month);
    const rows = await ctx.db
      .query("aiSpendAttempts")
      .withIndex("by_owner_at", (q) => q.eq("owner", owner.owner).gte("at", from).lt("at", to))
      .order("desc")
      .take(3_000);
    const tasks = new Map<string, { task: string; what: string; agent: string; sends: number; micros: number }>();
    const kinds = new Map<string, { what: string; agent: string; sends: number; micros: number }>();
    for (const row of rows) {
      const micros = row.settledMicros ?? row.heldMicros;
      const one = tasks.get(row.task) ?? { task: row.task, what: row.what, agent: row.agent, sends: 0, micros: 0 };
      tasks.set(row.task, { ...one, sends: one.sends + 1, micros: one.micros + micros });
      const kind = kinds.get(row.what) ?? { what: row.what, agent: row.agent, sends: 0, micros: 0 };
      kinds.set(row.what, { ...kind, sends: kind.sends + 1, micros: kind.micros + micros });
    }
    const denials = await ctx.db
      .query("aiBudgetDenials")
      .withIndex("by_owner_month", (q) => q.eq("owner", owner.owner).eq("month", month))
      .order("desc")
      .take(100);
    return {
      month,
      workspaces: owner.companyId ? (await workspacesOf(ctx, owner.companyId)).length : 1,
      work: [...kinds.values()].sort((a, b) => b.micros - a.micros).slice(0, 30),
      dearest: [...tasks.values()].sort((a, b) => b.micros - a.micros).slice(0, 15),
      repeated: [...tasks.values()].filter((row) => row.sends > 3).sort((a, b) => b.sends - a.sends).slice(0, 15),
      unresolved: rows.filter((row) => row.state === "unresolved").slice(0, 50).map((row) => ({ attemptId: row._id, what: row.what, provider: row.provider, model: row.model, heldMicros: row.heldMicros, why: row.evidence ?? null, requestId: row.requestId ?? null, at: row.at })),
      denied: denials.map((row) => ({ what: row.what, reason: row.reason, boundMicros: row.boundMicros, at: row.at })),
      complete: rows.length < 3_000,
    };
  },
});

/** What is left of a month, in millionths of a dollar, for an action choosing between two sizes of the same work. */
export const left = internalQuery({
  args: { payer: payerValidator },
  handler: async (ctx, args): Promise<number> => {
    const owner = await ownerOf(ctx, args.payer);
    if (!owner) return 0;
    const period = await periodOf(ctx, owner.owner, monthOf(Date.now()));
    return Math.max(0, (await limitFor(ctx, owner)).micros - (period ? exposureOf(period) : 0));
  },
});

/** Whether a company has room, for other backend code that must decide before anything is held. */
export const room = internalQuery({ args: { companyId: v.id("companies") }, handler: (ctx, args) => hasRoom(ctx, args.companyId, Date.now()) });

const KEEP_DENIALS_MS = 400 * DAY;
