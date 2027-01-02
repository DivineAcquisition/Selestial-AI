/**
 * Who a customer sees writing to them: one answer, read from the company's own record and used by every message to a
 * customer (docs/notifications/00-architecture.md §2). Nothing a caller passes in can change it, so a payload that names
 * another business, or another tenant, has no effect.
 *
 * In order:
 *   1. the public name on the company's booking profile, the one on the page they booked from;
 *   2. the trading name on its verified business identity;
 *   3. the company's own name.
 *
 * A placeholder is not a name. With none of the three usable there is nothing honest to sign with: the message waits and
 * the office is told what to correct. An address the company chose for its own email (lib/email/managed.ts) keeps the
 * display name chosen with it; that is decided where the From is built.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";

type Ctx = QueryCtx | MutationCtx;

export type PublicIdentity = {
  /** Null when nothing on record can stand as the business's name. */
  name: string | null;
  source: "booking_profile" | "business_identity" | "company" | null;
  /** The sender name in Settings, which agents' own texts use, when it is not the name customers see. A person decides which is right. */
  textingName: string | null;
};

const PLACEHOLDER = /^(?:untitled|unnamed|my (?:company|business|cleaning (?:company|business))|company(?: name)?|business(?: name)?|test|tbd|n\/?a|none|null|undefined|-+|\.+)$/i;

/** One line, without markup or control characters, or null when it isn't a name. */
export function usableName(value: string | null | undefined): string | null {
  const name = (value ?? "").replace(/[\u0000-\u001f\u007f<>]+/g, " ").replace(/\s+/g, " ").trim();
  return name && !PLACEHOLDER.test(name) && /[\p{L}\p{N}]/u.test(name) ? name : null;
}

/** Whether a customer would read these as one name: capitals, spaces and punctuation aside. */
export const sameName = (a: string, b: string) => a.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") === b.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export async function publicIdentity(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "name">): Promise<PublicIdentity> {
  const settings = await ctx.db
    .query("bookingSettings")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .first();
  const profile = await readProfile(ctx, company._id);
  const found = (
    [
      ["booking_profile", usableName(settings?.profile.displayName)],
      ["business_identity", usableName(profile.identity.tradingName)],
      ["company", usableName(company.name)],
    ] as const
  ).find(([, name]) => name !== null);
  const texting = usableName(profile.messaging.senderName);
  return {
    name: found?.[1] ?? null,
    source: found?.[0] ?? null,
    textingName: texting && found?.[1] && !sameName(texting, found[1]) ? texting : null,
  };
}

export const NO_PUBLIC_NAME = "There is no business name to sign with, so this is waiting. Add your public business name in Booking rules.";

/** The name for a sentence to a customer. Falls back to the account's own words only where a sentence can't be left without one. */
export async function publicName(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "name">): Promise<string> {
  return (await publicIdentity(ctx, company)).name ?? company.name;
}

export type MailAudience = "customer" | "cleaner" | "applicant" | "other";

/** Who a message is to, from the records on it. Only a customer's mail carries the company's public identity and the attribution. */
export function audienceOf(message: Pick<Doc<"messages">, "purpose" | "applicationId" | "applicantId" | "cleanerId" | "portalLinkId" | "followUpId" | "customerId" | "bookingSessionId" | "opportunityId" | "invoiceId" | "memberId" | "careRequestId" | "retentionActionId">): MailAudience {
  if (message.purpose === "member_notice" || message.purpose === "email_test" || message.memberId) return "other";
  if (message.applicationId || message.applicantId) return "applicant";
  if (message.cleanerId || message.portalLinkId || message.followUpId || message.purpose === "earnings_statement") return "cleaner";
  if (message.customerId || message.bookingSessionId || message.opportunityId || message.invoiceId || message.careRequestId || message.retentionActionId) return "customer";
  return "other";
}

/** Written by hand, or an answer in a conversation: person to person, whoever typed it. These carry no attribution from the company's own inbox. */
const CONVERSATION: ReadonlySet<Doc<"messages">["purpose"]> = new Set(["conversation_reply", "sales_reply", "client_care_reply", "missed_call_reply", "compliance_reply"]);

/**
 * Whether a message is a customer notification, and not a conversation. From the shared or managed sender every customer
 * email has the frame and its attribution; from the company's own Gmail or HighLevel, only a notification adds the line.
 */
export function isCustomerNotification(message: Parameters<typeof audienceOf>[0] & Pick<Doc<"messages">, "authorId" | "obligationId" | "about">, conversation: boolean | undefined): boolean {
  if (audienceOf(message) !== "customer") return false;
  if (message.obligationId) return true;
  if (conversation || CONVERSATION.has(message.purpose)) return false;
  // A message somebody on the team wrote themselves is theirs, not a notification.
  return !(message.purpose === "customer_message" && message.authorId);
}
