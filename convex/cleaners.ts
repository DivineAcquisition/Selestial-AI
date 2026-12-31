/**
 * Cleaners. Every change here is made by a person. An agent never changes a cleaner's pay or standing
 * (brief, section 5), and there is no function through which one could.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { owned } from "./lib/access";
import { companyQuery, managerMutation, ownerMutation } from "./lib/builders";
import { cleanerNumberChanged } from "./lib/dispatch/numberChange";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { cleanerStatusValidator } from "./lib/statuses";
import { changeRoutineStatus } from "./lib/cleaners/status";
import { optionalEmail, optionalText, tags, text } from "./lib/text";
import { payValidator } from "./schema";
import { assertRoom } from "./lib/subscriptions/limits";

/** Pay is the Owner's. Everyone else sees the cleaner without it. */
function withoutPay(cleaner: Doc<"cleaners">): Doc<"cleaners"> {
  const rest = { ...cleaner };
  delete rest.pay;
  return rest;
}

/** The most cleaners `cleaners.list` returns for one status. A larger team uses the Cleaners directory. */
export const LIST_CAP = 1000;

export const list = companyQuery({
  args: { status: v.optional(cleanerStatusValidator) },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("cleaners")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", args.status ?? "ready"))
      .take(LIST_CAP);
    return ctx.role === "owner" ? rows : rows.map(withoutPay);
  },
});

export const get = companyQuery({
  args: { cleanerId: v.id("cleaners") },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    return ctx.role === "owner" ? cleaner : withoutPay(cleaner);
  },
});

export const create = managerMutation({
  args: {
    name: v.string(),
    engagement: v.union(v.literal("contractor"), v.literal("employee")),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    skills: v.optional(v.array(v.string())),
    serviceAreas: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    // A new cleaner starts onboarding, which counts toward the plan's active cleaners.
    await assertRoom(ctx, ctx.company, "active_cleaners");
    const cleanerId = await ctx.db.insert("cleaners", {
      companyId: ctx.companyId,
      name: text(args.name, "Name", 160),
      engagement: args.engagement,
      email: optionalEmail(args.email),
      phone: optionalText(args.phone, "Phone", 40),
      // A new cleaner is not offered work until a person marks them ready.
      status: "onboarding",
      skills: tags(args.skills ?? [], "Skills"),
      serviceAreas: tags(args.serviceAreas ?? [], "Service areas", 200).map((code) => code.toUpperCase()),
      createdAt: Date.now(),
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.created", actor: byMember(ctx), subject: { table: "cleaners", id: cleanerId } });
    return cleanerId;
  },
});

export const update = managerMutation({
  args: {
    cleanerId: v.id("cleaners"),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    skills: v.optional(v.array(v.string())),
    serviceAreas: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    await ctx.db.patch(cleaner._id, {
      ...(args.name !== undefined ? { name: text(args.name, "Name", 160) } : {}),
      ...(args.email !== undefined ? { email: optionalEmail(args.email) } : {}),
      ...(args.phone !== undefined ? { phone: optionalText(args.phone, "Phone", 40) } : {}),
      ...(args.skills !== undefined ? { skills: tags(args.skills, "Skills") } : {}),
      ...(args.serviceAreas !== undefined ? { serviceAreas: tags(args.serviceAreas, "Service areas", 200).map((code) => code.toUpperCase()) } : {}),
    });
    if (args.phone !== undefined) await cleanerNumberChanged(ctx, { companyId: ctx.companyId, cleanerId: cleaner._id, name: cleaner.name, before: cleaner.phone, after: optionalText(args.phone, "Phone", 40), actor: byMember(ctx) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.updated", actor: byMember(ctx), subject: { table: "cleaners", id: cleaner._id } });
    return null;
  },
});

/** A person decides routine changes to a cleaner's engagement: active ("ready") or paused. */
export const setStatus = managerMutation({
  args: { cleanerId: v.id("cleaners"), status: cleanerStatusValidator },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    if (cleaner.status === args.status) return null;
    // Suspending, ending, and leaving a suspension or an ending are personnel decisions (convex/personnel.ts).
    if (args.status === "suspended" || args.status === "ended" || cleaner.status === "suspended" || cleaner.status === "ended") {
      throw userError("Suspending or ending an engagement, and undoing either, is a personnel request an authorized person decides.");
    }
    await changeRoutineStatus(ctx, ctx.company, cleaner, args.status, byMember(ctx));
    return null;
  },
});

export const setPay = ownerMutation({
  args: { cleanerId: v.id("cleaners"), pay: payValidator },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    const pay = args.pay;
    if (pay.kind === "share") {
      if (cleaner.engagement !== "contractor") throw userError("A share of the job is for contractors. Employees are paid hourly.");
      if (!Number.isInteger(pay.shareBps) || pay.shareBps < 0 || pay.shareBps > 10000) throw userError("The share must be between 0% and 100%.");
    } else if (pay.kind === "tier") {
      if (cleaner.engagement !== "contractor") throw userError("Pay tiers are for contractors. Employees are paid hourly.");
      const tier = (ctx.company.payTiers ?? []).find((row) => row.id === pay.tierId && !row.archived);
      if (!tier) throw userError("Choose one of your current pay tiers.");
    } else if (pay.kind === "fixed") {
      if (cleaner.engagement !== "contractor") throw userError("A fixed amount per job is for contractors. Employees are paid hourly.");
      if (!Number.isSafeInteger(pay.perJobCents) || pay.perJobCents < 0 || pay.perJobCents > 1_000_000) throw userError("Enter the amount per job, up to $10,000.");
    } else {
      if (cleaner.engagement !== "employee") throw userError("An hourly rate is for employees. Contractors are paid a share of the job, a tier, or a fixed amount.");
      if (!Number.isSafeInteger(pay.hourlyCents) || pay.hourlyCents < 0) throw userError("The hourly rate must be a whole number of cents, zero or more.");
    }
    await ctx.db.patch(cleaner._id, { pay });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.pay_changed", actor: byMember(ctx), subject: { table: "cleaners", id: cleaner._id }, data: { kind: pay.kind } });
    return null;
  },
});
