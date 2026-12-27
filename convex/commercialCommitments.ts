/**
 * The response and resolution times a contract promises, and how each request did (docs/commercial/05-expand.md). For Expand,
 * not released. Nothing is assumed: a time the Owner doesn't enter from the contract has no deadline and can't be late.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { STATUS_WORDS } from "./lib/clientCare/requests";
import { commercialVerdict } from "./lib/commercial/access";
import { lookAgain, noteResponse } from "./lib/commercial/clocks";
import { calendarProblem, standing, targetProblem } from "./lib/commercial/commitments";
import { commitmentCalendarValidator, commitmentTargetsValidator } from "./lib/commercial/schema";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isOwner } from "./lib/roles";
import { text } from "./lib/text";

const { companyQuery, companyMutation, ownerMutation } = entitledBuilders({ feature: "commercial_commitments" });

/** A contract's times, and its latest requests against them, each with the history its deadlines come from. */
export const forContract = companyQuery({
  args: { contractId: v.id("serviceContracts"), asOf: v.number() },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_commitments");
    if (!verdict.ok) return { allowed: false as const, unreleased: verdict.unreleased, why: verdict.words };
    const versions = await ctx.db
      .query("serviceCommitments")
      .withIndex("by_company_contract", (q) => q.eq("companyId", ctx.companyId).eq("contractId", contract._id))
      .order("desc")
      .take(50);
    const latest = versions[0] ?? null;
    const byId = new Map(versions.map((row) => [row._id, row]));
    const requests = [];
    for (const clock of await ctx.db
      .query("commitmentClocks")
      .withIndex("by_company_contract", (q) => q.eq("companyId", ctx.companyId).eq("contractId", contract._id))
      .order("desc")
      .take(40)) {
      const request = await ctx.db.get(clock.requestId);
      const terms = byId.get(clock.commitmentId) ?? (await ctx.db.get(clock.commitmentId));
      if (!request || !terms) continue;
      const property = await ctx.db.get(clock.propertyId);
      requests.push({
        id: clock._id,
        requestId: request._id,
        summary: request.summary,
        status: STATUS_WORDS[request.status],
        closed: clock.closed,
        site: property ? (property.label ?? property.address.line1) : "A site",
        urgent: clock.urgent,
        openedAt: clock.openedAt,
        respondedAt: clock.respondedAt ?? null,
        ...standing(clock, terms, args.asOf),
        version: terms.version,
        log: [...clock.log].sort((a, b) => a.at - b.at),
      });
    }
    return {
      allowed: true as const,
      owner: isOwner(ctx.role),
      timezone: contract.timezone,
      current: latest ? { version: latest.version, ended: latest.endedAt !== undefined, targets: latest.targets, calendar: latest.calendar, pauseForClient: latest.pauseForClient, automaticCounts: latest.automaticCounts, warnMinutes: latest.warnMinutes, agreed: latest.agreed } : null,
      requests,
    };
  },
});

const latestOf = (ctx: MutationCtx, contract: Doc<"serviceContracts">) =>
  ctx.db
    .query("serviceCommitments")
    .withIndex("by_company_contract", (q) => q.eq("companyId", contract.companyId).eq("contractId", contract._id))
    .order("desc")
    .first();

/** Records what the contract promises, for requests from now on. Requests already open keep the times they started with. */
export const save = ownerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), version: v.number(), targets: commitmentTargetsValidator, calendar: commitmentCalendarValidator, pauseForClient: v.boolean(), automaticCounts: v.boolean(), warnMinutes: v.number(), agreed: v.string() },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    const latest = await latestOf(ctx, contract);
    if ((latest?.version ?? 0) !== args.version) throw userError("Someone else changed these times after you opened them. Reload and check them.");
    const problem = targetProblem(args.targets) ?? calendarProblem(args.calendar);
    if (problem) throw userError(problem);
    if (!Number.isInteger(args.warnMinutes) || args.warnMinutes < 0 || args.warnMinutes > 7 * 24 * 60) throw userError("The warning can come up to 7 days before.");
    const agreed = text(args.agreed, "Where the contract says so", 200);
    const id = await ctx.db.insert("serviceCommitments", { companyId: ctx.companyId, contractId: contract._id, version: args.version + 1, targets: args.targets, calendar: args.calendar, timezone: contract.timezone, pauseForClient: args.pauseForClient, automaticCounts: args.automaticCounts, warnMinutes: args.warnMinutes, agreed, by: ctx.member._id, createdAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service_contract.commitment_set", actor: byMember(ctx), subject: { table: "serviceContracts", id: contract._id }, data: { version: args.version + 1 } });
    return id;
  },
});

/** Stops timing new requests. What is running finishes against the times it started with. */
export const end = ownerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), version: v.number() },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    const latest = await latestOf(ctx, contract);
    if (!latest || latest.version !== args.version) throw userError("Someone else changed these times after you opened them. Reload and check them.");
    if (latest.endedAt === undefined) await ctx.db.patch(latest._id, { endedAt: Date.now() });
    return null;
  },
});

/** An answer given outside Selestial: by phone, or in person. */
export const recordResponse = companyMutation({
  fullPlan: true,
  args: { clockId: v.id("commitmentClocks"), at: v.number(), how: v.string() },
  handler: async (ctx, args) => {
    const clock = await owned(ctx, args.clockId);
    if (clock.respondedAt !== undefined) return null;
    if (!Number.isFinite(args.at) || args.at > Date.now() + 60_000) throw userError("Choose a time that has passed.");
    if (args.at < clock.openedAt) throw userError("That is before the client asked.");
    await noteResponse(ctx, clock.requestId, { at: args.at, words: `${ctx.member.name} answered the client: ${text(args.how, "How they were answered", 200)}`, automatic: false });
    return null;
  },
});

/** Looks at each clock when its warning or deadline comes. Late to run or run twice, it says each thing once. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("commitmentClocks")
      .withIndex("by_check", (q) => q.gt("nextCheckAt", 0).lte("nextCheckAt", now))
      .take(50);
    const companies = new Map<Id<"companies">, boolean>();
    for (const clock of rows) {
      if (!companies.has(clock.companyId)) {
        const company = await ctx.db.get(clock.companyId);
        companies.set(clock.companyId, Boolean(company && !company.closingAt && !company.deletedAt));
      }
      const commitment = await ctx.db.get(clock.commitmentId);
      if (!companies.get(clock.companyId) || !commitment) await ctx.db.patch(clock._id, { nextCheckAt: undefined });
      else await lookAgain(ctx, clock, commitment, now);
    }
    if (rows.length === 50) await ctx.scheduler.runAfter(0, internal.commercialCommitments.sweep, {});
    return rows.length;
  },
});
