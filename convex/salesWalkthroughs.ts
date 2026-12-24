/**
 * "Set up walkthroughs": the hours a prospect may book a walkthrough from a Prospector email's link, who goes,
 * how long one takes, the buffer between them and days off (lib/sales/walkthroughs.ts). Each booking is checked
 * against that member's walkthroughs, held requests and Calendar events in the transaction that saves it.
 */
import { v } from "convex/values";

import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { cleanSchedule, DEFAULT_SCHEDULE, openSlots, scheduleOf, scheduleReadiness } from "./lib/sales/walkthroughs";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "prospector" });

/** Weekdays 9 to 5, Monday to Friday: what an empty form starts from. Nothing is saved until a person saves it. */
const WEEKDAYS_9_TO_5 = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: 9 * 60, end: 17 * 60 }));

export const get = companyQuery({
  args: {},
  handler: async (ctx) => {
    const schedule = await scheduleOf(ctx, ctx.companyId);
    const ready = await scheduleReadiness(ctx, ctx.company);
    const members = (
      await ctx.db
        .query("members")
        .withIndex("by_company_user", (q) => q.eq("companyId", ctx.companyId))
        .take(200)
    ).filter((m) => m.status === "active");
    const slots = ready.ok ? await openSlots(ctx, ctx.company, ready.schedule, Date.now(), { days: 14 }) : [];
    return {
      saved: schedule !== null,
      schedule: schedule
        ? { enabled: schedule.enabled, memberId: schedule.memberId, durationMinutes: schedule.durationMinutes, bufferMinutes: schedule.bufferMinutes, hours: schedule.hours, exceptions: schedule.exceptions, minNoticeHours: schedule.minNoticeHours, horizonDays: schedule.horizonDays }
        : { enabled: true, memberId: ctx.member._id, ...DEFAULT_SCHEDULE, hours: WEEKDAYS_9_TO_5, exceptions: [] as string[] },
      ready: ready.ok ? { ok: true as const } : { ok: false as const, why: ready.why },
      openNextTwoWeeks: slots.length,
      timezone: ctx.company.timezone,
      members: members.map((m) => ({ id: m._id, name: m.name, role: m.role })),
      canManage: ctx.role === "owner" || ctx.role === "manager",
    };
  },
});

export const save = managerMutation({
  args: {
    enabled: v.boolean(),
    memberId: v.id("members"),
    durationMinutes: v.number(),
    bufferMinutes: v.number(),
    hours: v.array(v.object({ weekday: v.number(), start: v.number(), end: v.number() })),
    exceptions: v.array(v.string()),
    minNoticeHours: v.number(),
    horizonDays: v.number(),
  },
  handler: async (ctx, args) => {
    const member = await ctx.db.get(args.memberId);
    if (!member || member.companyId !== ctx.companyId || member.status !== "active") throw userError("Choose someone on your team to go to walkthroughs.");
    const clean = cleanSchedule(args);
    if (clean.enabled && !clean.hours.length) throw userError("Add at least one day with walkthrough hours, or turn online booking off.");
    const now = Date.now();
    const existing = await scheduleOf(ctx, ctx.companyId);
    if (existing) await ctx.db.patch(existing._id, { ...clean, updatedBy: ctx.member._id, updatedAt: now });
    else await ctx.db.insert("walkthroughSchedules", { companyId: ctx.companyId, ...clean, updatedBy: ctx.member._id, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.walkthrough_hours_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { enabled: clean.enabled, days: new Set(clean.hours.map((h) => h.weekday)).size } });
    return null;
  },
});
