/**
 * Prospector's watches and what they spotted (docs/prospector/07-watches.md). The rules are in
 * lib/prospector/watches.ts. Turning a watch on spends credits every week, so it is the Owner's; turning one off, adding
 * a business and dismissing one are an Owner's or a manager's.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireWorkspace } from "./lib/prospector/access";
import { alsoKnown, knownRecords, nameKeyOf } from "./lib/prospector/fit";
import { wakeBlocked } from "./lib/prospector/runs";
import { settingsOf } from "./lib/prospector/settings";
import { addressIn, canLook, look, placeWords, watchOf, WATCHES, watchViews } from "./lib/prospector/watches";
import { watchKindValidator } from "./lib/research/schema";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "prospector" });

export const view = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) return { started: false as const };
    const now = Date.now();
    const can = await canLook(ctx, ctx.company, now);
    const today = new Date(now).toISOString().slice(0, 10);
    const rows = await ctx.db
      .query("prospectorSpotted")
      .withIndex("by_company_status_at", (q) => q.eq("companyId", ctx.companyId).eq("status", "new"))
      .order("desc")
      .take(100);
    return {
      started: true as const,
      isOwner: ctx.role === "owner",
      canManage: ctx.role === "owner" || ctx.role === "manager",
      ready: can.ok ? { ok: true as const, credits: can.credits, place: placeWords(can.places) } : { ok: false as const, reason: can.reason },
      watches: await watchViews(ctx, ctx.companyId, now),
      // A bid that closed since it was spotted is no longer something to act on.
      spotted: rows
        .filter((row) => !row.deadline || row.deadline >= today)
        .map((row) => ({ id: row._id, kind: row.kind, label: WATCHES[row.kind].label, adds: WATCHES[row.kind].adds, name: row.name, domain: row.domain ?? null, fact: row.fact, place: row.place, openedOn: row.openedOn ?? null, publishedOn: row.publishedOn ?? null, deadline: row.deadline ?? null, sourceUrl: row.sourceUrl, sourceName: row.sourceName, conflict: row.conflict ?? null, at: row.at })),
    };
  },
});

/** Turns a watch on and takes its first look now. The screen says what each look costs before this. */
export const turnOn = ownerMutation({
  args: { kind: watchKindValidator },
  handler: async (ctx, args) => {
    const now = Date.now();
    const can = await canLook(ctx, ctx.company, now, args.kind);
    if (!can.ok) throw userError(can.reason);
    const existing = await watchOf(ctx, ctx.companyId, args.kind);
    if (existing?.on) return null;
    const fields = { on: true, by: ctx.member._id, why: undefined, updatedAt: now };
    const id = existing?._id ?? (await ctx.db.insert("prospectorWatches", { companyId: ctx.companyId, kind: args.kind, nextAt: now, ...fields }));
    // Turned off and on again within its week: it goes on from its last look, and isn't charged for another now.
    const due = (existing?.lastAt ?? 0) + WATCHES[args.kind].every * 24 * 60 * 60 * 1000;
    if (existing) await ctx.db.patch(id, { ...fields, nextAt: Math.max(now, due) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.watch_on", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { kind: args.kind } });
    if (due <= now) await look(ctx, ctx.company, (await ctx.db.get(id))!, now);
    return null;
  },
});

export const turnOff = managerMutation({
  windDown: true,
  args: { kind: watchKindValidator },
  handler: async (ctx, args) => {
    const row = await watchOf(ctx, ctx.companyId, args.kind);
    if (!row?.on) return null;
    await ctx.db.patch(row._id, { on: false, why: undefined, by: ctx.member._id, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.watch_off", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { kind: args.kind } });
    return null;
  },
});

/**
 * Adds a spotted business to Accounts, as one a person added: it goes through the same fit checks, verification and
 * approvals as any other before anyone is written to.
 */
export const add = managerMutation({
  args: { spottedId: v.id("prospectorSpotted") },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ctx.db.get(args.spottedId);
    if (!row || row.companyId !== ctx.companyId || !WATCHES[row.kind].adds) throw userError("That isn't here any more.");
    if (row.organizationId) return { organizationId: row.organizationId };
    const now = Date.now();
    const nameKey = nameKeyOf(row.name);
    const known = await alsoKnown(ctx, ctx.companyId, await knownRecords(ctx, ctx.companyId), { name: row.name, nameKey, domain: row.domain });
    if (known.excludedNames.has(nameKey) || (row.domain && known.excludedDomains.has(row.domain))) throw userError("It's on your do-not-contact list.");
    if (known.customerNames.has(nameKey) || (row.domain && known.customerDomains.has(row.domain))) throw userError("It's already one of your customers.");
    if (known.openNames.has(nameKey) || (row.domain && known.openDomains.has(row.domain))) throw userError("It's already an open opportunity in Sales.");
    const byDomain = row.domain
      ? await ctx.db
          .query("prospectorOrganizations")
          .withIndex("by_company_domain", (q) => q.eq("companyId", ctx.companyId).eq("domain", row.domain))
          .first()
      : null;
    const already =
      byDomain ??
      (await ctx.db
        .query("prospectorOrganizations")
        .withIndex("by_company_name", (q) => q.eq("companyId", ctx.companyId).eq("nameKey", nameKey))
        .first());
    const address = addressIn(row.place) ?? addressIn(row.fact);
    const organizationId =
      already?._id ??
      (await ctx.db.insert("prospectorOrganizations", {
        companyId: ctx.companyId,
        name: row.name.slice(0, 160),
        nameKey,
        ...(row.domain ? { domain: row.domain, website: `https://${row.domain}` } : {}),
        kind: "business",
        ...(address ? { address } : {}),
        stage: "new",
        owner: "prospector",
        source: { kind: "manual", ref: "watch", at: now },
        savedAt: now,
        savedBy: ctx.member._id,
        createdAt: now,
        updatedAt: now,
      }));
    if (already && already.savedAt === undefined) await ctx.db.patch(already._id, { savedAt: now, savedBy: ctx.member._id });
    // Kept with its source for a person to read. Never cited in an email: nobody at Selestial has checked the page.
    await ctx.db.insert("prospectorFacts", { companyId: ctx.companyId, organizationId, topic: "other", kind: "fact", statement: row.fact.slice(0, 300), source: { kind: "manual", label: row.sourceName, url: row.sourceUrl }, retrievedAt: row.at, confidence: "medium", usable: false });
    await decide(ctx, row, { status: "added", organizationId });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.spotted_added", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: organizationId }, data: { kind: row.kind } });
    if (!already) await wakeBlocked(ctx, ctx.companyId);
    return { organizationId };
  },
});

export const dismiss = managerMutation({
  windDown: true,
  args: { spottedId: v.id("prospectorSpotted") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.spottedId);
    if (!row || row.companyId !== ctx.companyId || row.status !== "new") return null;
    await decide(ctx, row, { status: "dismissed" });
    return null;
  },
});

async function decide(ctx: Parameters<typeof recordEvent>[0] & { member: Doc<"members"> }, row: Doc<"prospectorSpotted">, change: Pick<Doc<"prospectorSpotted">, "status" | "organizationId">) {
  await ctx.db.patch(row._id, { ...change, decidedBy: ctx.member._id, decidedAt: Date.now() });
}

/** Every hour: the watches whose next look is due, each in its own transaction. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const due = await ctx.db
      .query("prospectorWatches")
      .withIndex("by_on_next", (q) => q.eq("on", true).lte("nextAt", Date.now()))
      .take(200);
    for (const row of due) await ctx.scheduler.runAfter(0, internal.prospectorWatches.lookNow, { watchId: row._id });
    return { due: due.length };
  },
});

export const lookNow = internalMutation({
  args: { watchId: v.id("prospectorWatches") },
  handler: async (ctx, args) => {
    const watch = await ctx.db.get(args.watchId);
    const now = Date.now();
    if (!watch?.on || (watch.nextAt ?? 0) > now) return null;
    const company = await ctx.db.get(watch.companyId);
    if (company) await look(ctx, company, watch, now);
    return null;
  },
});
