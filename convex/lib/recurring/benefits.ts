/**
 * Membership benefits: visits a month of a membership includes (docs/recurring/04-memberships.md). Counted in whole visits, never
 * money, customer credit or AI credits.
 *
 * Every change is one entry with a key that names what happened, and a lot's counts are written in the same step as the entry.
 * Asked for twice, the second finds the first and nothing more happens, so a repeated cancellation gives a visit back once and
 * two people using the last one leave exactly one used: the steps run one after the other, and the second finds none left.
 *
 *   free = given + adjusted - reserved - spent - expired, and it is never below zero.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import type { Actor } from "../events";
import { dayBefore, nextMonth } from "../booking/repeat";
import { recurringOn } from "./controls";

type Ctx = QueryCtx | MutationCtx;
export type Lot = Doc<"membershipLots">;
export type Entry = Doc<"membershipEntries">;
type Kind = Entry["kind"];

export const free = (lot: Pick<Lot, "given" | "adjusted" | "reserved" | "spent" | "expired">) => lot.given + lot.adjusted - lot.reserved - lot.spent - lot.expired;

export const lotsOf = (ctx: Ctx, membershipId: Id<"memberships">): Promise<Lot[]> =>
  ctx.db
    .query("membershipLots")
    .withIndex("by_membership_period", (q) => q.eq("membershipId", membershipId))
    .take(200);

export const entryFor = (ctx: Ctx, membershipId: Id<"memberships">, key: string): Promise<Entry | null> =>
  ctx.db
    .query("membershipEntries")
    .withIndex("by_membership_key", (q) => q.eq("membershipId", membershipId).eq("key", key))
    .unique();

const CHANGES: Record<Kind, (units: number) => Partial<Record<"given" | "reserved" | "spent" | "expired" | "adjusted", number>>> = {
  give: (n) => ({ given: n }),
  reserve: (n) => ({ reserved: n }),
  release: (n) => ({ reserved: -n }),
  spend: (n) => ({ reserved: -n, spent: n }),
  expire: (n) => ({ expired: n }),
  adjust: (n) => ({ adjusted: n }),
  restore: (n) => ({ spent: -n }),
};

/** One thing that happened to one lot, once. Refused, and nothing written, when it would take a count below zero. */
export async function write(ctx: MutationCtx, lot: Lot, input: { key: string; kind: Kind; units: number; jobId?: Id<"jobs">; invoiceId?: Id<"invoices">; reason?: string; actor: Actor }): Promise<{ done: boolean }> {
  if (await entryFor(ctx, lot.membershipId, input.key)) return { done: false };
  if (!Number.isSafeInteger(input.units) || (input.kind !== "adjust" && input.units <= 0) || input.units === 0) throw userError("Enter a whole number of visits.");
  const fresh = (await ctx.db.get(lot._id))!;
  const next = { given: fresh.given, reserved: fresh.reserved, spent: fresh.spent, expired: fresh.expired, adjusted: fresh.adjusted };
  for (const [field, by] of Object.entries(CHANGES[input.kind](input.units)) as [keyof typeof next, number][]) next[field] += by;
  if (next.reserved < 0 || next.spent < 0 || next.expired < 0 || free(next) < 0) throw userError("There aren't that many included visits left.");
  const now = Date.now();
  await ctx.db.patch(lot._id, { ...next, updatedAt: now });
  await ctx.db.insert("membershipEntries", { companyId: lot.companyId, membershipId: lot.membershipId, lotId: lot._id, customerId: lot.customerId, key: input.key, kind: input.kind, units: input.units, ...(input.jobId ? { jobId: input.jobId } : {}), ...(input.invoiceId ? { invoiceId: input.invoiceId } : {}), ...(input.reason ? { reason: input.reason } : {}), actor: input.actor, at: now });
  return { done: true };
}

/** What a visit holds now: how many times it was reserved less what was given back or used. A visit skipped and booked again is another time. */
export async function heldFor(ctx: Ctx, companyId: Id<"companies">, jobId: Id<"jobs">): Promise<{ reserve: Entry; turn: number; state: "reserved" | "released" | "spent" | "restored" } | null> {
  const rows = await ctx.db
    .query("membershipEntries")
    .withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId))
    .take(100);
  const reserves = rows.filter((row) => row.kind === "reserve");
  const reserve = reserves.at(-1);
  if (!reserve) return null;
  const turn = reserves.length;
  const has = (kind: Kind) => rows.some((row) => row.kind === kind && row.key === `${kind}:${jobId}:${turn}`);
  return { reserve, turn, state: has("restore") ? "restored" : has("spend") ? "spent" : has("release") ? "released" : "reserved" };
}

/** Keeps one included visit for a booked visit, from the month that runs out first. False when there is none to keep. */
export async function reserveVisit(ctx: MutationCtx, membership: Doc<"memberships">, job: Pick<Doc<"jobs">, "_id" | "companyId">, day: string, actor: Actor): Promise<boolean> {
  const held = await heldFor(ctx, job.companyId, job._id);
  if (held && (held.state === "reserved" || held.state === "spent")) return true;
  const lot = (await lotsOf(ctx, membership._id)).filter((row) => free(row) > 0 && row.periodFrom <= day && row.expiresOn >= day).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.periodFrom.localeCompare(b.periodFrom))[0];
  if (!lot) return false;
  await write(ctx, lot, { key: `reserve:${job._id}:${(held?.turn ?? 0) + 1}`, kind: "reserve", units: 1, jobId: job._id, actor });
  return true;
}

/** The visit is off. What was kept for it is free again, once, and gone at once if its time has passed. */
export async function releaseVisit(ctx: MutationCtx, job: Pick<Doc<"jobs">, "_id" | "companyId">, today: string, actor: Actor): Promise<boolean> {
  const held = await heldFor(ctx, job.companyId, job._id);
  if (held?.state !== "reserved") return false;
  const lot = (await ctx.db.get(held.reserve.lotId))!;
  const { done } = await write(ctx, lot, { key: `release:${job._id}:${held.turn}`, kind: "release", units: held.reserve.units, jobId: job._id, actor });
  if (done && lot.expiresOn < today) await write(ctx, lot, { key: `expire:${job._id}:${held.turn}`, kind: "expire", units: held.reserve.units, jobId: job._id, actor });
  return done;
}

/** The visit was done: what was kept for it is used. */
export async function spendVisit(ctx: MutationCtx, job: Pick<Doc<"jobs">, "_id" | "companyId">, actor: Actor): Promise<boolean> {
  const held = await heldFor(ctx, job.companyId, job._id);
  if (held?.state !== "reserved") return false;
  return (await write(ctx, (await ctx.db.get(held.reserve.lotId))!, { key: `spend:${job._id}:${held.turn}`, kind: "spend", units: held.reserve.units, jobId: job._id, actor })).done;
}

/**
 * Keeps a membership in step with a visit of its plan: booked, one included visit is kept for it; off, it is given back; done, it
 * is used. Called wherever a visit changes, as often as it changes, and each happens once.
 */
export async function followVisit(ctx: MutationCtx, jobId: Id<"jobs">): Promise<void> {
  if (!recurringOn()) return;
  const job = await ctx.db.get(jobId);
  if (!job) return;
  const actor: Actor = { kind: "system" };
  if (job.status === "cancelled") return void (await releaseVisit(ctx, job, new Date(Date.now() - 12 * 3_600_000).toISOString().slice(0, 10), actor));
  if (job.status === "completed") return void (await spendVisit(ctx, job, actor));
  if (!job.planId || !job.planDate || job.recovery) return;
  const membership = await ctx.db
    .query("memberships")
    .withIndex("by_plan", (q) => q.eq("planId", job.planId!))
    .first();
  if (membership?.state === "active") await reserveVisit(ctx, membership, job, job.planDate, actor);
}

/** Whether an included visit pays for this one, so it is never invoiced as well. */
export async function paidByBenefit(ctx: Ctx, job: Pick<Doc<"jobs">, "_id" | "companyId">): Promise<boolean> {
  const held = await heldFor(ctx, job.companyId, job._id);
  return held?.state === "reserved" || held?.state === "spent";
}

/** The last day a month's visits can be used: the month's own end, or that many months later. */
export function expiryOf(periodFrom: string, anchorDay: number, rolloverMonths: number): string {
  let next = nextMonth(periodFrom, anchorDay);
  for (let i = 0; i < rolloverMonths; i += 1) next = nextMonth(next, anchorDay);
  return dayBefore(next);
}

/** Gives a month's visits, once for the month, and no more than may be held. */
export async function giveMonth(ctx: MutationCtx, membership: Doc<"memberships">, version: Doc<"membershipVersions">, periodFrom: string, actor: Actor): Promise<Id<"membershipLots"> | null> {
  const made = (await lotsOf(ctx, membership._id)).find((lot) => lot.periodFrom === periodFrom);
  if (made) return made._id;
  const { terms } = version;
  const expiresOn = expiryOf(periodFrom, membership.anchorDay, terms.rolloverMonths);
  const has = (await lotsOf(ctx, membership._id)).filter((lot) => lot.expiresOn >= periodFrom).reduce((sum, lot) => sum + free(lot), 0);
  const units = terms.mostHeld > 0 ? Math.max(0, Math.min(terms.visits, terms.mostHeld - has)) : terms.visits;
  const now = Date.now();
  const lotId = await ctx.db.insert("membershipLots", { companyId: membership.companyId, membershipId: membership._id, customerId: membership.customerId, periodFrom, periodThrough: dayBefore(nextMonth(periodFrom, membership.anchorDay)), expiresOn, versionId: version._id, given: 0, reserved: 0, spent: 0, expired: 0, adjusted: 0, createdAt: now, updatedAt: now });
  if (units > 0) await write(ctx, (await ctx.db.get(lotId))!, { key: `give:${periodFrom}`, kind: "give", units, actor });
  return lotId;
}

/** What is left of months whose last day has passed is gone. What is kept for a booked visit stays until that visit is settled. */
export async function expireLots(ctx: MutationCtx, membershipId: Id<"memberships">, today: string, actor: Actor): Promise<number> {
  let units = 0;
  for (const lot of await lotsOf(ctx, membershipId)) {
    if (lot.expiresOn >= today || free(lot) <= 0) continue;
    const left = free(lot);
    if ((await write(ctx, lot, { key: `expire:${lot.periodFrom}:${lot.expired}`, kind: "expire", units: left, actor })).done) units += left;
  }
  return units;
}

/** A lot's counts added up again from its entries: what a money check compares them with. */
export function recount(entries: readonly Pick<Entry, "kind" | "units">[]): Pick<Lot, "given" | "reserved" | "spent" | "expired" | "adjusted"> {
  const out = { given: 0, reserved: 0, spent: 0, expired: 0, adjusted: 0 };
  for (const entry of entries) for (const [field, by] of Object.entries(CHANGES[entry.kind](entry.units)) as [keyof typeof out, number][]) out[field] += by;
  return out;
}

