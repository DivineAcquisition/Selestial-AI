/**
 * Which sales need their own service agreement.
 *
 * An agreement is per sale: each booking or accepted proposal that needs one starts its own. There are two
 * exceptions:
 *  - Repeat customer. A customer who already has a signed agreement in force for the same service line is
 *    covered by it, so the new sale points at that agreement and nothing new is sent.
 *  - New service line. Commercial, short-term rental and each specialty service are lines of their own,
 *    separate from residential. A customer moving into a new line signs a new agreement even if they have one
 *    in force for another line.
 *
 * "In force" means all of the following:
 *  - signed at its current version (`signedAtCurrentVersion`, the same test the pay link uses);
 *  - not archived, terminated, expired or superseded;
 *  - linked to this customer.
 *
 * A draft, an agreement out for signature, a declined one and an ended one cover nothing.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { signedAtCurrentVersion } from "../booking/agreementGate";
import type { Segment } from "../sales/schema";
import { DOC_TYPE_BY_KEY } from "./catalog";

export type ServiceLine = { key: string; label: string };

/** The catalog's families that are one service line each. Any other customer type is a line of its own. */
const LINE_OF_FAMILY: Record<string, ServiceLine> = {
  "Customer service": { key: "residential", label: "Residential" },
  Commercial: { key: "commercial", label: "Commercial" },
  "Short-term rental": { key: "str", label: "Short-term rental" },
};

/** The service line a customer agreement type belongs to. null for anything that is not a customer service agreement. */
export function serviceLineOf(docType: string): ServiceLine | null {
  const type = DOC_TYPE_BY_KEY.get(docType);
  if (!type || type.category !== "customer" || type.kind !== "base") return null;
  return LINE_OF_FAMILY[type.family] ?? { key: `specialty:${type.key}`, label: type.label };
}

/** The agreement type a sale gets when nobody chose one: by the deal's segment, and for residential by how often. */
export function defaultDocType(segment: Segment, kind: "one_time" | "recurring" | string): string {
  if (segment === "commercial") return "commercial_msa";
  if (segment === "office") return "office_janitorial";
  if (segment === "str") return "str_turnover";
  return kind === "recurring" ? "recurring_residential" : "one_time_residential";
}

/** The company's calendar date, YYYY-MM-DD. */
export function companyToday(timezone: string, now = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
}

/** True when nothing has ended the agreement. Whether it is signed at its current version is checked separately. */
export function notEnded(agreement: Doc<"agreements">, today: string): boolean {
  if (agreement.archivedAt !== undefined || agreement.workflow !== "signed") return false;
  const life = agreement.lifecycle;
  if (life.supersededBy) return false;
  if (life.terminatedOn && life.terminatedOn <= today) return false;
  if (life.expiresOn && life.expiresOn < today) return false;
  return true;
}

/**
 * The customer's signed agreement in force for this service line, or null. When several qualify, it returns
 * the one signed most recently.
 */
export async function agreementInForce(ctx: QueryCtx, input: { companyId: Id<"companies">; customerId: Id<"customers">; line: ServiceLine; today: string }): Promise<Doc<"agreements"> | null> {
  const links = await ctx.db
    .query("agreementLinks")
    .withIndex("by_company_record", (q) => q.eq("companyId", input.companyId).eq("table", "customers").eq("recordId", input.customerId))
    .take(200);
  let best: Doc<"agreements"> | null = null;
  const seen = new Set<string>();
  for (const link of links) {
    if (seen.has(link.agreementId)) continue;
    seen.add(link.agreementId);
    const agreement = await ctx.db.get(link.agreementId);
    if (!agreement || agreement.companyId !== input.companyId || agreement.category !== "customer") continue;
    if (serviceLineOf(agreement.docType)?.key !== input.line.key) continue;
    if (!notEnded(agreement, input.today)) continue;
    if (!(await signedAtCurrentVersion(ctx, agreement))) continue;
    if (!best || agreement.updatedAt > best.updatedAt) best = agreement;
  }
  return best;
}

export type Coverage = { docType: string; line: ServiceLine | null; covering: Doc<"agreements"> | null };

/** What a new sale needs: the agreement type it would get, its line, and the agreement already covering it, if any. */
export async function coverageFor(
  ctx: QueryCtx,
  input: { company: Pick<Doc<"companies">, "_id" | "timezone">; customerId: Id<"customers"> | null | undefined; segment: Segment; kind: string; docType?: string },
): Promise<Coverage> {
  const docType = input.docType || defaultDocType(input.segment, input.kind);
  const line = serviceLineOf(docType);
  const covering = line && input.customerId ? await agreementInForce(ctx, { companyId: input.company._id, customerId: input.customerId, line, today: companyToday(input.company.timezone) }) : null;
  return { docType, line, covering };
}

/** The agreement requirement a new booking starts with. */
export async function bookingAgreementRequirement(
  ctx: QueryCtx,
  input: { company: Pick<Doc<"companies">, "_id" | "timezone">; customerId: Id<"customers">; segment: Segment; kind: string; agreement: { required?: boolean; docType?: string } | undefined },
): Promise<Doc<"bookings">["requirements"]["agreement"]> {
  if (!input.agreement?.required) return { state: "not_required" };
  const { docType, covering } = await coverageFor(ctx, { ...input, docType: input.agreement.docType });
  if (covering) return { state: "signed", agreementId: covering._id, docType, coveredBy: "earlier_sale" };
  return { state: "to_send", docType };
}
