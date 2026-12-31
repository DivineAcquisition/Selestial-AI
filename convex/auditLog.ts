/**
 * The audit log: who changed what, for the Owner (docs/operations/13-audit-log.md). The lines are written by the gate every
 * change passes (lib/audit/record.ts); this only reads them. What agents and outside systems did by themselves is in the
 * activity history beside it (convex/settings.ts activity).
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { AUDIT_AREA_NAMES, verbOf } from "./lib/audit/places";
import { auditAreaValidator } from "./lib/audit/schema";
import { ownerMutation, ownerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { describeEvents } from "./lib/eventWords";

const MOST = 200;

/** Everyone who has ever been in the company, for choosing whose changes to see: someone who left is often the one asked about. */
export const people = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(1000);
    const first = await ctx.db.query("auditEntries").withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId)).first();
    return { people: rows.filter((row) => row.status === "active" || row.status === "removed").map((row) => ({ id: row._id, name: row.name, left: row.status === "removed" })).sort((a, b) => Number(a.left) - Number(b.left) || a.name.localeCompare(b.name)), since: first?.at ?? null };
  },
});

const filterArgs = { memberId: v.optional(v.id("members")), area: v.optional(auditAreaValidator), from: v.optional(v.number()), to: v.optional(v.number()) };

/** Newest first. Read through the index of whichever filter narrows most, so a busy company's log stays quick. */
export const list = ownerQuery({
  args: { ...filterArgs, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    if (args.paginationOpts.numItems > MOST) throw userError("That's more than one page can hold.");
    const { companyId } = ctx;
    const [from, to] = [args.from ?? 0, args.to ?? Number.MAX_SAFE_INTEGER];
    const { memberId, area } = args;
    const table = ctx.db.query("auditEntries");
    const rows = memberId
      ? table.withIndex("by_company_member", (q) => q.eq("companyId", companyId).eq("memberId", memberId).gte("at", from).lt("at", to))
      : area
        ? table.withIndex("by_company_area", (q) => q.eq("companyId", companyId).eq("area", area).gte("at", from).lt("at", to))
        : table.withIndex("by_company_at", (q) => q.eq("companyId", companyId).gte("at", from).lt("at", to));
    const page = await (memberId && area ? rows.order("desc").filter((q) => q.eq(q.field("area"), area)) : rows.order("desc")).paginate(args.paginationOpts);
    return { ...page, page: await worded(ctx, page.page) };
  },
});

type Entry = Doc<"auditEntries">;

async function worded(ctx: QueryCtx & { companyId: Id<"companies">; company: Doc<"companies"> }, entries: Entry[]) {
  const events = (await Promise.all(entries.flatMap((entry) => (entry.eventIds ?? []).map((id) => ctx.db.get(id))))).filter((event): event is Doc<"events"> => event !== null && event.companyId === ctx.companyId);
  const said = new Map((await describeEvents(ctx, ctx.company, events, Date.now())).filter((row) => row.described).map((row) => [row.id as string, row.text]));
  const names = new Map<string, string>();
  for (const entry of entries) if (entry.memberId && !names.has(entry.memberId)) names.set(entry.memberId, (await ctx.db.get(entry.memberId))?.name ?? "Someone who left");
  return Promise.all(
    entries.map(async (entry) => {
      const words = (entry.eventIds ?? []).map((id) => said.get(id)).filter((text): text is string => Boolean(text));
      const about = words.length ? null : await nameOf(ctx, entry.record);
      return {
        id: entry._id,
        at: entry.at,
        who: entry.via === "support" ? "Selestial Support" : names.get(entry.memberId ?? "") ?? "Someone who left",
        via: entry.via,
        area: AUDIT_AREA_NAMES[entry.area],
        what: words.length ? words.join("; ") : plainly(entry, about),
      };
    }),
  );
}

/** Words for a change that recorded nothing of its own. It says what kind of change it was and where, never a function's name. */
function plainly(entry: Entry, about: string | null): string {
  const verb = verbOf(entry.did);
  const place = AUDIT_AREA_NAMES[entry.area];
  const thing = verb === "changed" ? `made a change in ${place}` : `${verb} something in ${place}`;
  return about ? `${thing} for ${about}` : thing;
}

async function nameOf(ctx: QueryCtx & { companyId: Id<"companies"> }, record: Entry["record"]): Promise<string | null> {
  if (!record || (record.table !== "customers" && record.table !== "cleaners" && record.table !== "members")) return null;
  const id = ctx.db.normalizeId(record.table, record.id);
  const row = id ? await ctx.db.get(id) : null;
  return row && row.companyId === ctx.companyId ? row.name : null;
}

/** The Owner took a copy away. That is worth a line of its own. */
export const noteDownload = ownerMutation({
  args: { rows: v.number() },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can download the audit log.", "not_allowed");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "audit.downloaded", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { rows: Math.max(0, Math.round(args.rows)) } });
    return null;
  },
});
