/**
 * Operating branches and who works with which (docs/commercial/06-branches.md). For Expand (`team_governance`), not released.
 *
 * A company with no branches works as one, as it always did. Making the first two names the one it already has: every client,
 * site and cleaner that names no branch belongs to that main one, so nothing is rewritten. The Owner makes branches and
 * decides who is limited to them; the limit itself is held in convex/lib/branches/scope.ts, on every read and change.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { featureOpen } from "./lib/billing/access";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isManager, isOwner, roleOf } from "./lib/roles";
import { requireRecentSignIn } from "./lib/recentSignIn";
import { assertRoom } from "./lib/subscriptions/limits";
import { text } from "./lib/text";

const { companyQuery, ownerQuery, managerMutation, ownerMutation } = entitledBuilders({ feature: "team_governance" });
type Ctx = QueryCtx | MutationCtx;
type Branch = Doc<"branches">;
const MOST = 5_000;

const branchesOf = (ctx: Ctx, companyId: Id<"companies">): Promise<Branch[]> =>
  ctx.db
    .query("branches")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(100);
const sorted = (rows: Branch[]) => rows.sort((a, b) => Number(b.main) - Number(a.main) || a.name.localeCompare(b.name));

/** The branches someone may choose from, and whether they are limited to some. */
export const list = companyQuery({
  supervisor: true,
  args: {},
  handler: async (ctx) => {
    const rows = sorted((await branchesOf(ctx, ctx.companyId)).filter((row) => row.status === "active"));
    const released = await featureOpen(ctx, ctx.company, "team_governance");
    const sites = [];
    for (const id of ctx.member.scope?.propertyIds ?? []) {
      const site = await ctx.db.get(id);
      if (site) sites.push({ id: site._id, name: site.label ?? site.address.line1 });
    }
    return {
      /** Whether the Owner can set branches up. Ones already there stay in force without it. */
      open: released.ok,
      canEdit: isOwner(ctx.role) && !ctx.support && released.ok,
      canPlace: isManager(ctx.role) && released.ok && rows.length > 1,
      limited: ctx.member.scope !== undefined,
      company: { name: ctx.company.name, timezone: ctx.company.timezone, supplies: (await featureOpen(ctx, ctx.company, "commercial_supplies")).ok },
      sites,
      branches: rows.map((row) => ({ id: row._id, name: row.name, main: row.main })),
    };
  },
});

/** Where one client, site or cleaner is now, for the line on its page. Null while the company has one branch. */
export const of = companyQuery({
  args: { record: v.union(v.object({ kind: v.literal("client"), id: v.id("customers") }), v.object({ kind: v.literal("site"), id: v.id("properties") }), v.object({ kind: v.literal("cleaner"), id: v.id("cleaners") })) },
  handler: async (ctx, args) => {
    const rows = sorted(await branchesOf(ctx, ctx.companyId));
    const open = rows.filter((row) => row.status === "active");
    if (open.length < 2 && !ctx.member.scope) return null;
    const main = rows.find((row) => row.main);
    const name = (id: Id<"branches"> | undefined) => rows.find((row) => row._id === id)?.name ?? null;
    const canPlace = isManager(ctx.role) && open.length > 1 && (await featureOpen(ctx, ctx.company, "team_governance")).ok;
    const choices = open.map((row) => ({ id: row._id, name: row.name }));
    if (args.record.kind === "cleaner") {
      const cleaner = await owned(ctx, args.record.id);
      const ids = cleaner.branchIds?.length ? cleaner.branchIds : main ? [main._id] : [];
      return { canPlace, choices, chosen: ids.filter((id) => name(id) !== null), words: ids.flatMap((id) => name(id) ?? []).join(", ") || null };
    }
    if (args.record.kind === "client") {
      const customer = await owned(ctx, args.record.id);
      const id = customer.branchId ?? main?._id;
      return { canPlace, choices, chosen: id && name(id) ? [id] : [], words: name(id) };
    }
    const site = await owned(ctx, args.record.id);
    const id = site.branchId ?? (await ctx.db.get(site.customerId))?.branchId ?? main?._id;
    return { canPlace, choices, chosen: id && name(id) ? [id] : [], words: name(id) };
  },
});

async function countOf(ctx: Ctx, companyId: Id<"companies">) {
  const branches = await branchesOf(ctx, companyId);
  const main = branches.find((row) => row.main)?._id;
  const counts = new Map(branches.map((row) => [row._id as string, { clients: 0, sites: 0, cleaners: 0, people: 0 }]));
  const customers = await ctx.db
    .query("customers")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "active"))
    .take(MOST);
  const home = new Map(customers.map((row) => [row._id as string, row.branchId ?? main]));
  for (const id of home.values()) if (id) counts.get(id)!.clients += 1;
  for (const site of await ctx.db
    .query("properties")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId))
    .take(MOST)) {
    const id = site.branchId ?? home.get(site.customerId) ?? main;
    if (id && site.status !== "archived") counts.get(id)!.sites += 1;
  }
  for (const status of ["onboarding", "ready"] as const)
    for (const cleaner of await ctx.db
      .query("cleaners")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(MOST))
      for (const id of cleaner.branchIds?.length ? cleaner.branchIds : main ? [main] : []) counts.get(id)!.cleaners += 1;
  for (const member of await ctx.db
    .query("members")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(500))
    if (member.status === "active" || member.status === "invited") for (const id of member.scope?.branchIds ?? []) if (counts.has(id)) counts.get(id)!.people += 1;
  return counts;
}

/** The Owner's page: each branch and what is in it, and everyone who could be limited to some. */
export const setup = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const released = await featureOpen(ctx, ctx.company, "team_governance");
    const rows = sorted(await branchesOf(ctx, ctx.companyId));
    const counts = rows.length ? await countOf(ctx, ctx.companyId) : new Map();
    const members = [];
    for (const member of await ctx.db
      .query("members")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .take(500)) {
      if ((member.status !== "active" && member.status !== "invited") || roleOf(member.role) === "owner") continue;
      const sites = [];
      for (const id of member.scope?.propertyIds ?? []) {
        const site = await ctx.db.get(id);
        if (site) sites.push({ id: site._id, name: site.label ?? site.address.line1 });
      }
      members.push({ id: member._id, name: member.name, email: member.email, role: roleOf(member.role), status: member.status, scope: member.scope ? { branchIds: member.scope.branchIds, sites } : null });
    }
    /** Sites someone could be limited to. The commercial ones first: those are what a Supervisor runs. */
    const sites = [];
    if (released.ok || members.some((row) => row.scope))
      for (const site of await ctx.db
        .query("properties")
        .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId))
        .take(1_000)) {
        if (site.status === "archived") continue;
        sites.push({ id: site._id, name: site.label ?? site.address.line1, client: (await ctx.db.get(site.customerId))?.name ?? null, first: site.kind === "commercial" || site.kind === "office" });
      }
    sites.sort((a, b) => Number(b.first) - Number(a.first) || a.name.localeCompare(b.name));
    return { sites: sites.map(({ id, name, client }) => ({ id, name, client })), open: released.ok, unreleased: !released.ok && released.unreleased, why: released.ok ? null : released.words, branches: rows.map((row) => ({ id: row._id, name: row.name, main: row.main, status: row.status, ...counts.get(row._id)! })), members };
  },
});

function named(rows: Branch[], value: string, except?: Id<"branches">): { name: string; nameKey: string } {
  const name = text(value, "The branch's name", 60);
  const nameKey = name.toLowerCase().replace(/\s+/g, " ");
  if (rows.some((row) => row.nameKey === nameKey && row._id !== except)) throw userError(`There is already a branch called ${name}.`);
  return { name, nameKey };
}

/** Adds a branch. The first time, it also names the one the company already has. */
export const add = ownerMutation({
  fullPlan: true,
  args: { name: v.string(), mainName: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can make branches.", "not_allowed");
    const rows = await branchesOf(ctx, ctx.companyId);
    await assertRoom(ctx, ctx.company, "locations");
    const now = Date.now();
    const base = { companyId: ctx.companyId, status: "active" as const, createdBy: ctx.member._id, createdAt: now, updatedAt: now };
    if (!rows.length) {
      if (!args.mainName?.trim()) throw userError("Name the branch you already have. Every client, site and cleaner you have now stays with it.");
      const main = named([], args.mainName);
      const second = text(args.name, "The branch's name", 60);
      if (second.toLowerCase().replace(/\s+/g, " ") === main.nameKey) throw userError("Give the two branches different names.");
      const mainId = await ctx.db.insert("branches", { ...base, ...main, main: true });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "branch.added", actor: byMember(ctx), subject: { table: "branches", id: mainId }, data: { main: true } });
      rows.push((await ctx.db.get(mainId))!);
    }
    const id = await ctx.db.insert("branches", { ...base, ...named(rows, args.name), main: false });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "branch.added", actor: byMember(ctx), subject: { table: "branches", id }, data: { main: false } });
    return id;
  },
});

export const rename = ownerMutation({
  fullPlan: true,
  args: { branchId: v.id("branches"), name: v.string() },
  handler: async (ctx, args) => {
    const branch = await owned(ctx, args.branchId);
    await ctx.db.patch(branch._id, { ...named(await branchesOf(ctx, ctx.companyId), args.name, branch._id), updatedAt: Date.now() });
    return null;
  },
});

const part = (count: number, one: string, many: string) => (count ? `${count} ${count === 1 ? one : many}` : null);

/** Closes a branch that nothing is in any more. Its past work keeps its name. */
export const close = ownerMutation({
  windDown: true,
  fullPlan: true,
  args: { branchId: v.id("branches") },
  handler: async (ctx, args) => {
    const branch = await owned(ctx, args.branchId);
    if (branch.status === "closed") return null;
    if (branch.main) throw userError("The main branch can't be closed: every record that names no branch belongs to it.");
    const now = (await countOf(ctx, ctx.companyId)).get(branch._id)!;
    const left = [part(now.clients, "client", "clients"), part(now.sites, "site", "sites"), part(now.cleaners, "cleaner", "cleaners"), part(now.people, "person limited to it", "people limited to it")].filter(Boolean);
    if (left.length) throw userError(`${branch.name} still has ${left.join(", ")}. Move them to another branch first.`);
    await ctx.db.patch(branch._id, { status: "closed", updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "branch.closed", actor: byMember(ctx), subject: { table: "branches", id: branch._id }, data: {} });
    return null;
  },
});

async function openBranch(ctx: MutationCtx & { companyId: Id<"companies"> }, id: Id<"branches">): Promise<Branch> {
  const branch = await owned(ctx, id);
  if (branch.status !== "active") throw userError(`${branch.name} is closed. Choose another branch.`);
  return branch;
}

/** Puts clients, sites or cleaners in a branch. Visits, invoices and history follow the site or client they are about. */
export const place = managerMutation({
  fullPlan: true,
  args: { branchId: v.id("branches"), customerIds: v.optional(v.array(v.id("customers"))), propertyIds: v.optional(v.array(v.id("properties"))) },
  handler: async (ctx, args) => {
    const branch = await openBranch(ctx, args.branchId);
    const ids = [...(args.customerIds ?? []), ...(args.propertyIds ?? [])];
    if (!ids.length || ids.length > 200) throw userError("Choose from 1 to 200 records at a time.");
    for (const id of args.customerIds ?? []) await ctx.db.patch((await owned(ctx, id))._id, { branchId: branch._id });
    for (const id of args.propertyIds ?? []) await ctx.db.patch((await owned(ctx, id))._id, { branchId: branch._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "branch.records_moved", actor: byMember(ctx), subject: { table: "branches", id: branch._id }, data: { clients: args.customerIds?.length ?? 0, sites: args.propertyIds?.length ?? 0 } });
    return null;
  },
});

/** The branches a cleaner works for: one, or several. */
export const placeCleaner = managerMutation({
  fullPlan: true,
  args: { cleanerId: v.id("cleaners"), branchIds: v.array(v.id("branches")) },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    const next = [...new Set(args.branchIds)];
    if (!next.length) throw userError("Choose at least one branch.");
    for (const id of next) await openBranch(ctx, id);
    // Someone limited to a branch decides about theirs only: the cleaner stays in every other one they were in.
    const others = ctx.member.scope ? (cleaner.branchIds ?? []).filter((id) => !ctx.member.scope!.branchIds.includes(id)) : [];
    await ctx.db.patch(cleaner._id, { branchIds: [...others, ...next] });
    return null;
  },
});

/** Limits a person to some branches and sites, or, with null, gives them the whole company again. */
export const setAccess = ownerMutation({
  // Taking someone's reach away, or giving it back, must stay possible if the plan ever changes.
  windDown: true,
  args: { memberId: v.id("members"), scope: v.union(v.object({ branchIds: v.array(v.id("branches")), propertyIds: v.array(v.id("properties")) }), v.null()) },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can change who works where.", "not_allowed");
    const target = await owned(ctx, args.memberId);
    if (target.status !== "active" && target.status !== "invited") throw userError("Choose someone who works here now.");
    if (roleOf(target.role) === "owner") throw userError("The Owner works with every branch.");
    if (!args.scope) {
      if (target.scope && isManager(roleOf(target.role))) await requireRecentSignIn(ctx, "give a Manager the whole company");
      await ctx.db.patch(target._id, { scope: undefined });
    } else {
      const branchIds = [...new Set(args.scope.branchIds)];
      const propertyIds = [...new Set(args.scope.propertyIds)];
      if (!branchIds.length && !propertyIds.length) throw userError("Choose at least one branch or site, or remove the person instead.");
      if (propertyIds.length > 200) throw userError("Choose up to 200 sites, or a whole branch.");
      if (!target.scope) {
        const open = await featureOpen(ctx, ctx.company, "team_governance");
        if (!open.ok) throw userError(open.words, "plan");
      }
      for (const id of branchIds) await openBranch(ctx, id);
      for (const id of propertyIds) await owned(ctx, id);
      await ctx.db.patch(target._id, { scope: { branchIds, propertyIds } });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "member.branches_changed", actor: byMember(ctx), subject: { table: "members", id: target._id }, data: { branches: args.scope ? args.scope.branchIds.length : "all", sites: args.scope?.propertyIds.length ?? 0 } });
    return null;
  },
});
