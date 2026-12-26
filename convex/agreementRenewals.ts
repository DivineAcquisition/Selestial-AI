/**
 * Renewal and expiry reminders. A reminder opens a task for a person ("decide on this renewal"); it never
 * renews, extends, reprices or ends anything. A renewal or price change is a new draft that goes through
 * review, approval and signing like any other, started by a person.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { localParts } from "./lib/availability";
import { recordEvent } from "./lib/events";
import { addDays } from "./lib/agreements/store";
import { openTask } from "./lib/taskState";
import { atLocalMinute, startOfDate } from "./lib/time";

const DAY = 24 * 60 * 60 * 1000;
const LEAD_DAYS = 30;
/** How far back a missed date is still reminded (a date entered late, or days the sweep didn't run). */
const LOOKBACK_DAYS = 60;
const COMPANIES_PER_STEP = 10;

/**
 * Once a day, for every company. Companies are read a page at a time so all are reached (platform review
 * P5-003: it used to stop at the first 500). Only dates from LOOKBACK_DAYS ago to LEAD_DAYS ahead are read: an
 * ended, replaced or archived agreement keeps its old date, and reading from the beginning of time let a
 * company's first 200 of those hide every later renewal from its reminder.
 */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    let opened = 0;
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: COMPANIES_PER_STEP });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.agreementRenewals.sweep, { cursor: page.continueCursor });
    for (const company of page.page) {
      if (company.suspendedAt) continue;
      const today = localParts(Date.now(), company.timezone).day;
      const horizon = addDays(today, LEAD_DAYS);
      const rows = ctx.db
        .query("agreements")
        .withIndex("by_company_renewal", (q) => q.eq("companyId", company._id).gte("lifecycle.renewalOn", addDays(today, -LOOKBACK_DAYS)).lte("lifecycle.renewalOn", horizon));
      for await (const agreement of rows) {
        const l = agreement.lifecycle;
        if (agreement.archivedAt || l.terminatedOn || l.supersededBy || !l.renewalOn) continue;
        if (agreement.workflow !== "signed" && agreement.provenance === "unsigned") continue;
        const key = `agreement-renewal:${agreement._id}:${l.renewalOn}`;
        // A service contract gives its own reminders for its agreement (convex/commercialBilling.ts), so it isn't asked about twice.
        if (await ctx.db.query("contractRenewals").withIndex("by_agreement", (q) => q.eq("agreementId", agreement._id)).first()) continue;
        const earlier = await ctx.db.query("tasks").withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", key)).first();
        if (earlier) continue;
        // A restricted document's name does not appear in a task a wider group can read.
        const named = agreement.access === "company" ? `"${agreement.title}"` : "an agreement";
        const renews = agreement.terms.autoRenew === true;
        // Noon on the company's clock on the renewal day. Noon UTC was the next day east of UTC+12 (platform review P4-089).
        const noon = atLocalMinute(startOfDate(l.renewalOn, company.timezone), 12 * 60, company.timezone);
        await openTask(ctx, {
          companyId: company._id,
          agent: agreement.category === "customer" || agreement.category === "supporting" ? "retention" : "recruiter",
          title: `Decide on the end of term for ${named}`.slice(0, 200),
          nextAction: `Open Agreements and decide: ${renews ? "it is set to renew; confirm, change or end it" : "it ends; renew it, replace it, or let it end"}. Selestial will not renew it for you.`,
          dueAt: noon > Date.now() ? noon : Date.now() + DAY,
          completionCondition: "A person has decided, and any renewal or amendment is its own signed document.",
          key,
          actor: { kind: "system" },
        });
        await recordEvent(ctx, { companyId: company._id, type: "agreement.renewal_reminder", actor: { kind: "system" }, subject: { table: "agreements", id: agreement._id }, data: { renewalOn: l.renewalOn } });
        opened += 1;
      }
    }
    return opened;
  },
});
