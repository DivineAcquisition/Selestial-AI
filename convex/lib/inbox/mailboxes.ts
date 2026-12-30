/**
 * A company's connected inboxes, shared by every agent (docs/email/00-architecture.md §2, §6).
 *
 * One question is answered here and nowhere else: may this message go from the company's own inbox, and
 * if the inbox that should send it isn't working, what then? The rule:
 *
 *  - An inbox connected for the message's purpose, working, and allowed to send: the message goes from
 *    it, in the conversation's thread.
 *  - An inbox connected for that purpose and allowed to send, but not working (Google's permission
 *    expired, or Gmail stopped answering): the message waits, with the reason, until it's reconnected.
 *    It never goes from Selestial's shared address instead, because the person expects the company's own.
 *  - No inbox for that purpose: it goes through Selestial's shared sender, as "{Company} via Selestial".
 *
 * A message only ever goes one way. The way it went is recorded on the message.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { CONNECTION_STATUS } from "../google/schema";
import type { InboxPurpose } from "../recruiter/schema";
import type { Agent } from "../statuses";

type Ctx = QueryCtx | MutationCtx;

export const PURPOSE_INFO: Record<InboxPurpose, { label: string; agent: Agent | null; agentName: string; does: string }> = {
  sales: { label: "Sales", agent: "sales", agentName: "Sales", does: "Quotes, proposals and replies to people asking about service go from this address, in the same thread." },
  hiring: { label: "Hiring", agent: "recruiter", agentName: "Recruiter", does: "Recruiter reads job-board and applicant mail here, and applicant email goes from this address." },
  care: { label: "Care & Retention", agent: "retention", agentName: "Retention", does: "Booking confirmations, invoices, payment reminders and Retention's email to customers go from this address. If you turn it on in Retention's Playbook, Retention also reads replies here from addresses on your customer records." },
  operations: { label: "Operations", agent: "dispatch", agentName: "Dispatch", does: "Kept for operations mail. Dispatch texts cleaners, so nothing is sent from it yet." },
  // Prospector's first emails never go through Selestial's shared sender: without an outreach inbox they wait (convex/lib/prospector/mailbox.ts).
  outreach: { label: "Outreach", agent: "prospector", agentName: "Prospector", does: "Prospector's emails to commercial businesses go from this address, and only from it. Ideally a dedicated address on your business domain." },
};

/** An inbox connected before purposes existed did hiring, and was also used to send sales and customer mail. */
const LEGACY: readonly InboxPurpose[] = ["hiring", "sales", "care"];

export function purposesOf(row: Pick<Doc<"mailboxConnections">, "purposes">): readonly InboxPurpose[] {
  return row.purposes ?? LEGACY;
}

export function agentsOf(purposes: readonly InboxPurpose[]): Agent[] {
  return [...new Set(purposes.map((p) => PURPOSE_INFO[p].agent).filter((a): a is Agent => a !== null))];
}

/** The company's inboxes as every agent is told about them: connected ones and ones that need reconnecting. */
export async function inboxesOf(ctx: Pick<QueryCtx, "db">, companyId: Id<"companies">): Promise<Doc<"mailboxConnections">[]> {
  return (
    await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", companyId))
      .take(20)
  ).filter((row) => row.status !== "disconnected" && (row.provider !== "mock" || process.env.EMAIL_PROVIDER === "mock"));
}

/** One inbox in a sentence, so no agent says Gmail isn't connected when it is, or that it may use one it may not. */
export function inboxWords(row: Pick<Doc<"mailboxConnections">, "address" | "provider" | "status" | "canSend" | "purposes">): string {
  const name = row.provider === "microsoft" ? "Microsoft 365" : "Gmail";
  if (row.status !== "connected") return `${name} ${row.address} is connected but needs reconnecting before any agent can use it.`;
  const used = purposesOf(row).map((p) => PURPOSE_INFO[p].label).join(", ");
  return `${name} ${row.address} is connected for ${used}${row.canSend ? " and may send" : ", for reading only"}.`;
}

/** Which purpose a message would go out under, or null for mail that always uses Selestial's shared sender. */
export function inboxPurposeOf(message: Pick<Doc<"messages">, "purpose" | "applicationId" | "salesLinks" | "opportunityId" | "invoiceId" | "bookingSessionId" | "channel" | "careRequestId">): InboxPurpose | null {
  if ((message.channel ?? "sms") !== "email") return null;
  if (message.applicationId) return "hiring";
  if (message.salesLinks || message.opportunityId) return "sales";
  if (message.invoiceId || message.bookingSessionId || message.careRequestId || message.purpose === "visit_notice") return "care";
  return null;
}

export type Route =
  | { kind: "gmail"; connectionId: Id<"mailboxConnections">; address: string }
  | { kind: "wait"; connectionId: Id<"mailboxConnections">; address: string; words: string }
  | { kind: "shared" };

/** The way a message for this purpose goes now (see the rule at the top of the file). */
export async function routeFor(ctx: Ctx, companyId: Id<"companies">, purpose: InboxPurpose | null): Promise<Route> {
  if (!purpose) return { kind: "shared" };
  const rows = (
    await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", companyId))
      .take(20)
  ).filter((row) => row.provider === "gmail" && row.canSend && row.status !== "disconnected" && purposesOf(row).includes(purpose));
  const working = rows.find((row) => row.status === "connected");
  if (working) return { kind: "gmail", connectionId: working._id, address: working.address };
  const broken = rows[0];
  if (broken) return { kind: "wait", connectionId: broken._id, address: broken.address, words: `This goes from ${broken.address}, which needs reconnecting. It's waiting and will go once the inbox is reconnected; it won't be sent from another address.` };
  return { kind: "shared" };
}

/** The code on a message that's waiting for its inbox, so reconnecting it sends them. */
export const WAITING_FOR_INBOX = "inbox_disconnected";

/**
 * The Gmail thread a reply should join: the applicant's own last email to this inbox. A job board's
 * notification is not the applicant's thread, so it's never joined.
 */
export async function threadFor(ctx: Ctx, message: Doc<"messages">, connectionId: Id<"mailboxConnections">): Promise<string | null> {
  // A Care reply joins the client's own thread in the inbox it came from.
  if (message.careRequestId) {
    const request = await ctx.db.get(message.careRequestId);
    return request && request.conversation.mailboxConnectionId === connectionId ? (request.conversation.threadId ?? null) : null;
  }
  if (!message.applicationId || !message.to) return null;
  const to = message.to.trim().toLowerCase();
  const rows = await ctx.db
    .query("sourceMessages")
    .withIndex("by_company_application", (q) => q.eq("companyId", message.companyId).eq("applicationId", message.applicationId))
    .take(50);
  const own = rows.filter((row) => row.connectionId === connectionId && row.threadId && row.fromAddress?.toLowerCase() === to).sort((a, b) => b.receivedAt - a.receivedAt);
  return own[0]?.threadId ?? null;
}

/**
 * Whether a working Gmail inbox is connected for this Google account, in any company. Google keeps one
 * grant per account for Selestial (the inbox and the Google tools use the same Google app), and revoking
 * any token ends all of it, so nothing on that account may be revoked while such an inbox is in use.
 */
export async function gmailInboxOn(ctx: Ctx, email: string, except?: Id<"mailboxConnections">): Promise<boolean> {
  const rows = await ctx.db
    .query("mailboxConnections")
    .withIndex("by_address", (q) => q.eq("address", email.trim().toLowerCase()))
    .take(50);
  return rows.some((row) => row._id !== except && row.provider === "gmail" && row.status !== "disconnected");
}

/** Google tool connections that may still hold a grant: everything but disconnected. */
const GOOGLE_LIVE_STATUSES = CONNECTION_STATUS.filter((status) => status !== "disconnected");

/**
 * Whether ending Google's grant for this address would also end another connection: another inbox, or a Google
 * tool, in ANY company. Revoking ends the account's whole grant to Selestial's Google app, so a Drive or Calendar
 * connection another company made with the same Google account would stop too (platform review P4-001). The
 * other revoke paths already look across companies (google.ts accountInUse, recruiterMailbox.ts discardPending).
 */
export async function sharesGoogleGrant(ctx: Ctx, companyId: Id<"companies">, address: string, except?: Id<"mailboxConnections">): Promise<boolean> {
  void companyId;
  const email = address.trim().toLowerCase();
  const sameAddress = (
    await ctx.db
      .query("mailboxConnections")
      .withIndex("by_address", (q) => q.eq("address", email))
      .take(50)
  ).some((other) => other._id !== except && other.status !== "disconnected");
  if (sameAddress) return true;
  for (const status of GOOGLE_LIVE_STATUSES) {
    const rows = await ctx.db
      .query("googleConnections")
      .withIndex("by_status", (q) => q.eq("status", status))
      .take(5000);
    if (rows.some((connection) => connection.email.trim().toLowerCase() === email)) return true;
  }
  return false;
}
