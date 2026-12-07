/**
 * What the Jobber screens show besides health and findings: the records kept from Jobber, the clients held
 * for a person to decide, and the Jobber team members waiting to be matched to cleaners. Read-only here; the
 * decisions are jobberSync.resolveClient and jobberSync.linkTeamMember.
 *
 * Amounts are shown to the Owner, and to Managers whose areas include Finance, as other money in Selestial is
 * (convex/lib/areas.ts). Without a currency sign: Jobber's currency isn't read yet.
 */

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { memberMayUse } from "./lib/areas";
import { companyQuery, type MemberAccess } from "./lib/builders";
import { kindsOf, recordKindValidator } from "./lib/jobber/schema";

const LIST_LIMIT = 200;

function names(ctx: { db: QueryCtx["db"] }) {
  const seen = new Map<string, string | null>();
  return async (id?: Id<"customers"> | Id<"cleaners">) => {
    if (!id) return null;
    if (!seen.has(id)) seen.set(id, ((await ctx.db.get(id)) as Doc<"customers"> | Doc<"cleaners"> | null)?.name ?? null);
    return seen.get(id) ?? null;
  };
}

/** The Owner, or a Manager whose areas include Finance. Office never; a Manager kept out of Finance neither. */
function seesJobberMoney(ctx: Pick<MemberAccess, "member" | "role">): boolean {
  return ctx.role === "owner" || (ctx.role === "manager" && memberMayUse(ctx.member, ctx.role, "finance"));
}

const amount = (cents?: number) => (cents === undefined ? null : (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** Clients held for a decision, and team members with their suggested or confirmed cleaner. */
export const review = companyQuery({
  args: {},
  handler: async (ctx) => {
    const name = names(ctx);
    const clients = await ctx.db
      .query("jobberRecords")
      .withIndex("by_company_kind_jobber", (q) => q.eq("companyId", ctx.companyId).eq("kind", "client"))
      .take(5000);
    const held = clients.filter((c) => !c.customerId && c.match && !c.removedAt && !c.detachedAt).slice(0, 100);
    const users = await ctx.db
      .query("jobberRecords")
      .withIndex("by_company_kind_jobber", (q) => q.eq("companyId", ctx.companyId).eq("kind", "user"))
      .take(500);
    const manager = ctx.role === "owner" || ctx.role === "manager";
    const cleaners = ctx.role === "owner"
      ? (await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId)).take(300)).filter((c) => c.status !== "ended").map((c) => ({ id: c._id, name: c.name }))
      : [];
    return {
      clients: await Promise.all(
        held.map(async (c) => ({
          recordId: c._id,
          name: c.name ?? c.companyName ?? "Jobber client",
          email: c.email ?? null,
          phone: c.phone ?? null,
          address: c.address ? [c.address.line1, c.address.city].filter(Boolean).join(", ") : null,
          match: { customerId: c.match!.customerId, name: await name(c.match!.customerId), reason: c.match!.reason },
        })),
      ),
      team: await Promise.all(
        users
          .filter((u) => !u.removedAt && !u.detachedAt && !u.archived)
          .map(async (u) => ({
            recordId: u._id,
            jobberId: u.jobberId,
            name: u.name ?? "Jobber team member",
            email: u.email ?? null,
            linked: u.cleanerId ? { id: u.cleanerId, name: await name(u.cleanerId) } : null,
            suggested: u.suggestedCleanerId && !u.cleanerId ? { id: u.suggestedCleanerId, name: await name(u.suggestedCleanerId) } : null,
          })),
      ),
      cleaners,
      canResolve: manager,
      canLink: ctx.role === "owner",
    };
  },
});

/** The records kept from Jobber of one kind, for the records tab. Visits are listed from today on, then the past. */
export const records = companyQuery({
  args: { kind: recordKindValidator },
  handler: async (ctx, args) => {
    const name = names(ctx);
    const connection = await ctx.db
      .query("connectorConnections")
      .withIndex("by_company_system", (q) => q.eq("companyId", ctx.companyId).eq("system", "jobber"))
      .order("desc")
      .first();
    const now = Date.now();
    let rows: Doc<"jobberRecords">[];
    let limited = false;
    if (args.kind === "visit") {
      const upcoming = await ctx.db
        .query("jobberRecords")
        .withIndex("by_company_kind_start", (q) => q.eq("companyId", ctx.companyId).eq("kind", "visit").gte("startsAt", now - 86_400_000))
        .take(LIST_LIMIT);
      const past = await ctx.db
        .query("jobberRecords")
        .withIndex("by_company_kind_start", (q) => q.eq("companyId", ctx.companyId).eq("kind", "visit").lt("startsAt", now - 86_400_000))
        .order("desc")
        .take(LIST_LIMIT / 2);
      rows = [...upcoming, ...past];
      limited = upcoming.length === LIST_LIMIT;
    } else {
      rows = await ctx.db
        .query("jobberRecords")
        .withIndex("by_company_kind_jobber", (q) => q.eq("companyId", ctx.companyId).eq("kind", args.kind))
        .take(LIST_LIMIT + 1);
      limited = rows.length > LIST_LIMIT;
      rows = rows.slice(0, LIST_LIMIT).sort((a, b) => (b.jobberUpdatedAt ?? b.fetchedAt) - (a.jobberUpdatedAt ?? a.fetchedAt));
    }
    const money = seesJobberMoney(ctx);
    return {
      kinds: kindsOf(connection?.jobberSetup),
      total: connection?.sync?.counts?.[args.kind] ?? null,
      limited,
      rows: await Promise.all(
        rows.map(async (r) => ({
          id: r._id,
          label: r.kind === "client" || r.kind === "user" ? (r.name ?? r.companyName ?? "Unnamed") : r.number ? `#${r.number}${r.title ? ` · ${r.title}` : ""}` : (r.title ?? (r.kind === "property" ? [r.address?.line1, r.address?.city].filter(Boolean).join(", ") || "Property" : "Untitled")),
          client: r.kind === "client" ? null : await name(r.customerId),
          customerId: r.customerId ?? null,
          status: r.status ?? null,
          startsAt: r.startsAt ?? null,
          allDay: r.allDay ?? false,
          unscheduled: r.unscheduled ?? false,
          recurring: r.recurring ?? false,
          assigned: r.assignedUserIds?.length ?? 0,
          amount: money ? amount(r.amountCents) : null,
          balance: money ? amount(r.balanceCents) : null,
          held: r.kind === "client" && !r.customerId && Boolean(r.match),
          removed: r.removedWhy ?? null,
          snapshot: Boolean(r.detachedAt),
          updatedAt: r.jobberUpdatedAt ?? r.fetchedAt,
        })),
      ),
    };
  },
});
