/**
 * Chat reading Recurring, as the member chatting: what runs, what needs somebody, and one client's plan with the way to it.
 * It only reads. A change goes through change_recurring_plan, which shows what it does and waits for a yes
 * (docs/recurring/08-agents.md).
 */
import type { Id } from "../../_generated/dataModel";
import { holds } from "../finance/authority";
import { controlOn, recurringOn } from "../recurring/controls";
import { totalsOf } from "../recurring/project";
import { ID } from "./recordTools";
import { refused } from "./screens";
import type { ChatTool } from "./tools";

const SAY = { no_next_visit: "nothing is booked", visit_overdue: "a visit was never closed", no_cleaner: "the next visit has no cleaner", date_undecided: "a day has to be agreed", booking_behind: "booking ahead has fallen behind", service_archived: "its service is archived", payment_unknown: "the bank hasn't confirmed a payment", payment_failed: "a payment was refused", card_not_allowed: "there is no permission to charge a card", invoice_overdue: "a bill is late", benefits_expiring: "included visits run out soon", ending_soon: "it ends soon", import_held: "it was brought in and hasn't been started" } as const;

export const RECURRING_TOOLS: ChatTool[] = [
  {
    name: "read_recurring",
    label: "Reading recurring clients",
    description: "How the company's repeating clients stand: how many plans run, and which need somebody and why. With customerId, that client's plans only. It books, bills and changes nothing. Say 'expected' for a day that isn't booked, and never promise a visit, a price or a refund from it.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: { customerId: ID("Only this client's plans.", true) } },
    run: async (ctx, args) => {
      if (!recurringOn() || !(await controlOn(ctx, ctx.company._id, "visible"))) return refused("Recurring isn't on for this company.");
      const money = holds({ role: ctx.role, member: ctx.member }, "read");
      const customerId = typeof args.customerId === "string" ? ctx.db.normalizeId("customers", args.customerId) : null;
      const rows = customerId
        ? await ctx.db.query("recurringPlanIndex").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customerId as Id<"customers">)).take(20)
        : await ctx.db.query("recurringPlanIndex").withIndex("by_company_attention_next", (q) => q.eq("companyId", ctx.company._id).eq("attention", true)).take(40);
      const plans = [];
      for (const row of rows) {
        const issues = (await ctx.db.query("recurringIssues").withIndex("by_ref_status", (q) => q.eq("ref", row.ref).eq("status", "open")).take(10)).filter((issue) => money || !issue.money);
        if (!customerId && !issues.length) continue;
        plans.push({ planId: row.ref.slice(row.ref.indexOf(":") + 1), client: row.client, customerId: row.customerId, service: row.service, frequency: row.frequencyWords, state: row.held ? "brought in, not started" : row.state, nextVisit: row.nextAt ? new Date(row.nextAt).toLocaleString("en-US", { timeZone: row.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "none booked", crew: row.cleaners, needs: issues.map((issue) => SAY[issue.code]), open: `/app/recurring/plans?plan=${encodeURIComponent(row.ref)}` });
      }
      const totals = ctx.member.scope ? null : await totalsOf(ctx, ctx.company._id);
      return {
        status: "done",
        summary: customerId ? `${plans.length} recurring ${plans.length === 1 ? "plan" : "plans"}` : `${plans.length} recurring ${plans.length === 1 ? "plan needs" : "plans need"} somebody`,
        data: { plans, ...(totals ? { running: totals.running, paused: totals.paused, startLater: totals.pending } : {}) },
        link: customerId && plans[0] ? { href: plans[0].open, label: "Open the plan" } : { href: "/app/recurring", label: "Open Recurring" },
      };
    },
  },
];
