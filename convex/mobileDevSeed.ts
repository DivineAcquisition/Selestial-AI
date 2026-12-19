/**
 * A small, repeatable development seed for the mobile app's two-phone test (mobile/README.md): one synthetic company
 * with the tester's own development sign-in as its Owner, one synthetic contractor whose email is the second tester's
 * development sign-in (so connecting My Work binds by verified email, the same proof the web uses), a synthetic
 * customer and home, and one priced visit later today with a short checklist, uncovered, ready for Dispatch.
 *
 * Refused on production and on any backend not known to be non-production, and refused unless the backend is the
 * sandbox or explicitly allows it (MOBILE_DEV_SEED=on). Internal: run it from the dashboard or `npx convex run` against
 * the development deployment only. Every name is invented; emails other than the testers' own are on example.com and
 * phone numbers are in the 555-01xx range reserved for fiction. Nothing is addressed to the synthetic customer or cleaner
 * and no invitation goes out; the Owner's own activity notices follow the backend's usual rules (a non-production backend
 * delivers only to TEST_RECIPIENTS).
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { changeRoutineStatus } from "./lib/cleaners/status";
import { environment } from "./lib/environment";
import { recordEvent, type Actor } from "./lib/events";
import { createVisit } from "./lib/jobs/visits";
import { isSandbox } from "./lib/presenter/identity";
import { addLocalDays, startOfLocalDay } from "./lib/time";

export const DEV_COMPANY = "Novara Cleaning (dev)";
const SEED_KEY = "mobile-dev-seed-v1";
const AREA = "10001";
const HOUR = 3_600_000;

export function seedRefusal(env: Record<string, string | undefined> = process.env): string | null {
  if (environment(env) !== "non_production") return "Refused: the mobile seed runs only on a backend known to be non-production.";
  if (!isSandbox(env) && (env.MOBILE_DEV_SEED ?? "").trim() !== "on") return "Refused: set MOBILE_DEV_SEED=on on this development backend, or run it on the sandbox.";
  return null;
}

const synthetic = (email: string) => {
  const clean = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new Error("Give a valid email address.");
  return clean;
};

async function ensureCompany(ctx: MutationCtx, owner: { userId: string; issuer: string; email: string; name: string }, timezone: string) {
  const existing = await ctx.db
    .query("companies")
    .withIndex("by_creator_setupKey", (q) => q.eq("createdBy", owner.userId).eq("setupKey", SEED_KEY))
    .first();
  if (existing) {
    const member = await ctx.db
      .query("members")
      .withIndex("by_company_user", (q) => q.eq("companyId", existing._id).eq("userId", owner.userId))
      .first();
    return { company: existing, memberId: member!._id, created: false };
  }
  const now = Date.now();
  const companyId = await ctx.db.insert("companies", { name: DEV_COMPANY, timezone, pausedAgents: [], cleaners: { startingTemplate: "guided" }, createdBy: owner.userId, setupKey: SEED_KEY, createdAt: now });
  const memberId = await ctx.db.insert("members", { companyId, userId: owner.userId, userIssuer: owner.issuer, email: owner.email, name: owner.name, role: "owner", status: "active", createdAt: now });
  await recordEvent(ctx, { companyId, type: "company.created", actor: { kind: "member", memberId }, subject: { table: "companies", id: companyId } });
  return { company: (await ctx.db.get(companyId))!, memberId, created: true };
}

async function ensureCleaner(ctx: MutationCtx, company: Doc<"companies">, email: string, actor: Actor) {
  const rows = await ctx.db
    .query("cleaners")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id))
    .take(200);
  const found = rows.find((row) => row.email === email);
  if (found) return found._id;
  const now = Date.now();
  const cleanerId = await ctx.db.insert("cleaners", { companyId: company._id, name: "Avery Lane", engagement: "contractor", email, phone: "+12125550142", status: "onboarding", skills: [], serviceAreas: [AREA], pay: { kind: "share", shareBps: 5000 }, createdAt: now });
  for (let weekday = 0; weekday < 7; weekday += 1) await ctx.db.insert("availabilityWindows", { companyId: company._id, cleanerId, weekday, startMinute: 6 * 60, endMinute: 22 * 60 });
  await ctx.db.patch(cleanerId, { availabilityConfirmedAt: now, updatedAt: now });
  await recordEvent(ctx, { companyId: company._id, type: "cleaner.created", actor, subject: { table: "cleaners", id: cleanerId } });
  await changeRoutineStatus(ctx, company, (await ctx.db.get(cleanerId))!, "ready", actor);
  return cleanerId;
}

async function ensurePlace(ctx: MutationCtx, company: Doc<"companies">, actor: Actor) {
  const now = Date.now();
  let customerId = (
    await ctx.db
      .query("customers")
      .withIndex("by_company_email", (q) => q.eq("companyId", company._id).eq("email", "jordan.reyes@example.com"))
      .first()
  )?._id;
  if (!customerId) {
    customerId = await ctx.db.insert("customers", { companyId: company._id, name: "Jordan Reyes", kind: "home", email: "jordan.reyes@example.com", phone: "+12125550117", status: "active", relationship: "active", source: "manual", revision: 1, createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: company._id, type: "customer.created", actor, subject: { table: "customers", id: customerId } });
  }
  const properties = await ctx.db
    .query("properties")
    .withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", customerId))
    .take(10);
  let propertyId = properties[0]?._id;
  if (!propertyId) {
    propertyId = await ctx.db.insert("properties", { companyId: company._id, customerId, address: { line1: "100 Example Ave, Apt 4B", city: "New York", region: "NY", postalCode: AREA }, kind: "home", label: "Chelsea apartment", accessInstructions: "Doorman has the key. Synthetic test record.", status: "active", revision: 1, createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: company._id, type: "property.created", actor, subject: { table: "properties", id: propertyId } });
  }
  return { customerId, propertyId };
}

const CHECKLIST = [
  { section: "Kitchen", label: "Counters and backsplash wiped" },
  { section: "Kitchen", label: "Sink scrubbed and dried" },
  { section: "Bathroom", label: "Shower and tub cleaned", requiresPhoto: true },
  { section: "Living areas", label: "Floors vacuumed and mopped" },
];

/**
 * Seeds (or tops up) the development company and adds one fresh visit for today. Running it again adds another visit
 * and changes nothing else, so a tester can repeat the two-phone path.
 */
export const run = internalMutation({
  args: {
    ownerUserId: v.string(),
    ownerIssuer: v.string(),
    ownerEmail: v.string(),
    ownerName: v.optional(v.string()),
    cleanerEmail: v.string(),
    timezone: v.optional(v.string()),
    /** Hours from now the visit starts; default 2. */
    startsInHours: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const refused = seedRefusal();
    if (refused) throw new Error(refused);
    const timezone = args.timezone ?? "America/New_York";
    const owner = { userId: args.ownerUserId.trim(), issuer: args.ownerIssuer.trim().replace(/\/$/, ""), email: synthetic(args.ownerEmail), name: args.ownerName?.trim() || "Dev Owner" };
    const { company, memberId, created } = await ensureCompany(ctx, owner, timezone);
    const actor: Actor = { kind: "member", memberId };
    const cleanerId = await ensureCleaner(ctx, company, synthetic(args.cleanerEmail), actor);
    const place = await ensurePlace(ctx, company, actor);
    const now = Date.now();
    // Today, on the company's clock: never past midnight, so it is on the owner's Home card.
    const dayEnd = addLocalDays(startOfLocalDay(now, timezone), 1, timezone);
    const startsAt = Math.min(now + Math.max(0.5, Math.min(args.startsInHours ?? 2, 12)) * HOUR, dayEnd - 2.5 * HOUR);
    const start = Math.max(Math.ceil(startsAt / (15 * 60_000)) * 15 * 60_000, now + 30 * 60_000);
    const jobId: Id<"jobs"> = await createVisit({ ...ctx, company, companyId: company._id }, actor, { ...place, serviceType: "Standard home clean", scope: "2 bed, 1 bath standard clean (synthetic)", startsAt: start, endsAt: start + 2 * HOUR, priceCents: 16000 });
    let order = 0;
    for (const item of CHECKLIST) await ctx.db.insert("checklistItems", { companyId: company._id, jobId, order: order++, section: item.section, label: item.label, requiresPhoto: item.requiresPhoto === true, state: "pending" });
    await recordEvent(ctx, { companyId: company._id, type: "job.checklist_set", actor, subject: { table: "jobs", id: jobId }, data: { items: CHECKLIST.length } });
    return { companyId: company._id, created, cleanerId, jobId, startsAt: start };
  },
});
