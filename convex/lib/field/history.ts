/**
 * Everything said about one visit, in order: what each cleaner on it was texted, and apart from that what the customer
 * was sent. Read for the visit's own page, by people in the company only.
 *
 * Each row says what is known and no more: handed over is not delivered, delivered is not read, and a text that waited
 * or did not go says why. A link never appears: whoever holds one can open the visit. What a cleaner is paid is the
 * Owner's to read, here as everywhere (dispatchViews.ts).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { PURPOSE_WORDS } from "../cleaners/words";
import { RULES } from "../notices/catalog";

export type SaidState = "planned" | "waiting" | "sent" | "delivered" | "not_sent" | "failed" | "unknown";
export type Said = {
  id: Id<"messages">;
  /** Who it is to. A cleaner's texts and the customer's messages are never mixed into one. */
  to: "cleaner" | "customer";
  assignmentId: Id<"assignments"> | null;
  name: string;
  channel: "sms" | "email";
  what: string;
  body: string;
  state: SaidState;
  /** Why it is waiting, or did not go. */
  why: string | null;
  /** When it was delivered, sent, or last looked at, in that order. */
  at: number;
};

const STATE: Record<Doc<"messages">["status"], SaidState> = { queued: "planned", sending: "planned", held: "waiting", sent: "sent", delivered: "delivered", not_sent: "not_sent", failed: "failed", unconfirmed: "unknown" };

/** What a message to the customer is, by its purpose. A cleaner's are named in lib/cleaners/words.ts. */
const TO_CUSTOMER: Partial<Record<Doc<"messages">["purpose"], string>> = { customer_message: "Message", conversation_reply: "Reply", booking_confirmation: "Booking confirmation", booking_confirmed: "Booking confirmation", visit_notice: "Notice", client_care_reply: "Care’s reply" };

/** The words without any address in them, a link's or a page's. */
export const withoutLinks = (body: string): string => body.replace(/\{link(?::[^}]*)?\}/g, "[their link]").replace(/https?:\/\/\S+/g, "[their link]");

/** An offer's pay as anyone but the Owner reads it. */
export const withoutPay = (body: string): string => body.replace(/Est\. pay \$[0-9,]+(?:\.[0-9]{2})?\.?/g, "Est. pay (shown to the Owner).");

async function ruleLabel(ctx: QueryCtx, id: Id<"noticeObligations">): Promise<string | null> {
  const row = await ctx.db.get(id);
  return row ? RULES[row.rule].label : null;
}

export async function saidAbout(ctx: QueryCtx, job: Doc<"jobs">, customer: Doc<"customers"> | null, seesPay: boolean): Promise<Said[]> {
  const rows = await ctx.db
    .query("messages")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .order("desc")
    .take(100);
  const names = new Map<string, string>();
  const out: Said[] = [];
  for (const row of rows) {
    const to = row.cleanerId ? ("cleaner" as const) : row.customerId ? ("customer" as const) : null;
    // A notice to the company's own people is not something said to the crew or the customer.
    if (to === null) continue;
    if (row.cleanerId && !names.has(row.cleanerId)) names.set(row.cleanerId, (await ctx.db.get(row.cleanerId))?.name ?? "A cleaner");
    const body = withoutLinks(row.body);
    const state = STATE[row.status];
    out.push({
      id: row._id,
      to,
      assignmentId: row.assignmentId ?? null,
      name: row.cleanerId ? names.get(row.cleanerId)! : (customer?.name ?? "The customer"),
      channel: row.channel ?? "sms",
      // A notice is named by what it was about: "Visit moved", not "Notice".
      what: (row.obligationId ? await ruleLabel(ctx, row.obligationId) : null) ?? (to === "cleaner" ? PURPOSE_WORDS : TO_CUSTOMER)[row.purpose] ?? "Message",
      body: seesPay || to === "customer" ? body : withoutPay(body),
      state,
      why: state === "waiting" || state === "not_sent" || state === "failed" || state === "unknown" ? (row.problem ?? null) : null,
      at: row.deliveredAt ?? row.sentAt ?? row.queuedAt,
    });
  }
  return out.sort((a, b) => a.at - b.at);
}
