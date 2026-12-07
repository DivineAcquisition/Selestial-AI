/**
 * Care in Chat. Chat reads the open client requests the way Care's Requests page lists them: who asked,
 * what it is about, where it stands, who has it, and any update promised to the client. It reads only;
 * replying, resolving and taking a request over stay on the request itself.
 */
import { STATUS_WORDS } from "../clientCare/requests";
import { OPEN_STATUSES } from "../clientCare/schema";
import { CATEGORY_WORDS } from "../clientCare/settings";
import type { ChatTool } from "./tools";

const CARE_PATH = "/app/agents/customer-care";
const LIMIT = 40;

export const CARE_TOOLS: ChatTool[] = [
  {
    name: "list_care_requests",
    label: "Reading Care's open requests",
    description:
      "The open client requests Care is handling: which client, what it is about, where it stands, who has it, what happens next, and any update promised to the client with its time. Set waitingOnYou to list only those waiting on a person's decision. No open request means none is on record, not that every client is happy.",
    kind: "read",
    minimumRole: "office",
    specialist: "customer-care",
    input: { type: "object", properties: { waitingOnYou: { type: "boolean", optional: true, description: "Only requests waiting on a person's decision." } } },
    run: async (ctx, args) => {
      const statuses = args.waitingOnYou === true ? (["waiting_owner"] as const) : OPEN_STATUSES;
      const rows = [];
      for (const status of statuses) {
        rows.push(
          ...(await ctx.db
            .query("careRequests")
            .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", status))
            .order("desc")
            .take(100)),
        );
      }
      // Urgent first, then the most recently changed, as on the Requests page.
      rows.sort((a, b) => Number(b.urgency === "urgent") - Number(a.urgency === "urgent") || b.updatedAt - a.updatedAt);
      const shown = rows.slice(0, LIMIT);
      const requests = [];
      for (const row of shown) {
        const customer = await ctx.db.get(row.customerId);
        requests.push({
          requestId: row._id,
          client: customer?.name ?? "A former client",
          about: CATEGORY_WORDS[row.category],
          summary: row.summary,
          status: STATUS_WORDS[row.status],
          urgency: row.urgency,
          waitingFor: row.waiting?.reason ?? null,
          next: row.nextAction ?? null,
          heldByAPerson: row.owner.kind === "member",
          updatePromisedBy: row.promised ? new Date(row.promised.by).toISOString() : null,
        });
      }
      const waiting = rows.filter((row) => row.status === "waiting_owner").length;
      return {
        status: "done",
        summary: `${rows.length} open ${rows.length === 1 ? "request" : "requests"}${args.waitingOnYou === true ? " waiting on a person" : `, ${waiting} waiting on a person`}`,
        data: {
          requests,
          more: rows.length > LIMIT ? rows.length - LIMIT : 0,
          note: rows.length ? undefined : "No open request is on record. That is what the record shows, not a statement about how any client feels.",
        },
        link: { href: `${CARE_PATH}/requests`, label: "Open Care's requests" },
      };
    },
  },
];
