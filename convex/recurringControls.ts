/**
 * A company's own switches for Recurring (lib/recurring/controls.ts has what each does). The Owner's. Each change is kept with
 * who made it and why, and none of them books, bills or charges anything by being pressed.
 */
import { v } from "convex/values";

import { companyQuery, ownerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { BEFORE_ANYONE_CHOSE, CONTROL_WORDS, controlOn, latest, openedFor, recurringOn } from "./lib/recurring/controls";
import { CONTROLS, controlValidator } from "./lib/recurring/schema";
import { isOwner } from "./lib/roles";
import { notYetComparable } from "./lib/recurring/recovery";
import { text } from "./lib/text";

export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (!recurringOn()) return null;
    return {
      canChange: isOwner(ctx.role),
      rows: await Promise.all(
        CONTROLS.map(async (control) => {
          const row = await latest(ctx, ctx.companyId, control);
          const by = row?.by.kind === "member" ? ((await ctx.db.get(row.by.memberId))?.name ?? "Someone on the team") : row ? "Selestial" : null;
          return { control, on: row?.on ?? BEFORE_ANYONE_CHOSE[control], name: CONTROL_WORDS[control].name, whenOn: CONTROL_WORDS[control].on, whenOff: CONTROL_WORDS[control].off, changed: row ? { at: row.at, by, reason: row.reason } : null };
        }),
      ),
    };
  },
});

export const set = ownerMutation({
  wholeCompany: true,
  // Somebody whose plan is unpaid can still stop a charge.
  whileLocked: true,
  args: { control: controlValidator, on: v.boolean(), reason: v.string() },
  handler: async (ctx, args) => {
    if (!(await openedFor(ctx, ctx.companyId))) throw userError("Recurring isn't on for this company.", "not_allowed");
    const reason = text(args.reason, "The reason", 300);
    if ((await controlOn(ctx, ctx.companyId, args.control)) === args.on) return { changed: false };
    // After a restore the bank may know of payments this copy never saw. Charging again before they are recorded could take the
    // same money twice, so the switch stays off until the bank's list and this one agree (docs/recurring/09-runbook.md).
    const why = args.control === "collect" && args.on ? await notYetComparable(ctx, ctx.companyId) : null;
    if (why) throw userError(why);
    await ctx.db.insert("recurringControls", { companyId: ctx.companyId, control: args.control, on: args.on, reason, by: byMember(ctx), at: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring.control_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { control: args.control, on: args.on, reason } });
    return { changed: true };
  },
});
