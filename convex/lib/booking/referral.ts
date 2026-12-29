/**
 * Referrals: who sent a new customer, apart from the campaign they came through, a discount and credit
 * (docs/booking/00-architecture.md, section 15).
 *
 * A code names one customer of one company and says nothing about them. It gives the new customer a discount only when the
 * Owner chose one, and then it is an approved promotion in Services with its own dates and limits: the engine decides
 * whether it takes anything off. The person who referred them earns credit once, after the new customer's first visit was
 * finished and reviewed. Nobody refers themselves, and nobody is referred twice.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { phoneKeyOf } from "../compliance/recipients";
import { recordEvent } from "../events";
import { normalizePostalCode } from "../settings/business";
import { capabilityOn } from "./capabilities";
import { giveCredit } from "./credit";
import type { BookingSettings } from "./settings";

type Ctx = QueryCtx | MutationCtx;
const SYSTEM = { kind: "system" } as const;
const DAY = 24 * 60 * 60_000;
/** Letters and digits nobody mixes up, so a code can be read out. It is random: never a name or an address. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LENGTH = 8;

export const tidyCode = (value: string) => value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);

export async function codeFor(ctx: Ctx, companyId: Id<"companies">, code: string): Promise<Doc<"referralCodes"> | null> {
  const tidy = tidyCode(code);
  if (tidy.length !== LENGTH) return null;
  const row = await ctx.db
    .query("referralCodes")
    .withIndex("by_company_code", (q) => q.eq("companyId", companyId).eq("code", tidy))
    .unique();
  return row && !row.stoppedAt ? row : null;
}

/** The customer's own code, made the first time they share. */
export async function ownCode(ctx: MutationCtx, companyId: Id<"companies">, customerId: Id<"customers">): Promise<string> {
  const mine = await ctx.db
    .query("referralCodes")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .first();
  if (mine && !mine.stoppedAt) return mine.code;
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(LENGTH));
    const code = Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join("");
    const taken = await ctx.db
      .query("referralCodes")
      .withIndex("by_company_code", (q) => q.eq("companyId", companyId).eq("code", code))
      .first();
    if (taken) continue;
    await ctx.db.insert("referralCodes", { companyId, customerId, code, createdAt: Date.now() });
    return code;
  }
}

const line = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

type Who = Pick<Doc<"bookingSessions">, "companyId" | "contact" | "address" | "customerId" | "referral">;

/**
 * Whether the code on this booking still counts for whoever is booking: not the person it belongs to, by email, phone or
 * home, and somebody the company hasn't served or counted as referred before. Asked again every time the booking is worked out.
 */
export async function referralFor(ctx: Ctx, settings: Pick<BookingSettings, "capabilities">, session: Who): Promise<Doc<"referralCodes"> | null> {
  if (!session.referral || !capabilityOn(settings, "referrals")) return null;
  const code = await ctx.db.get(session.referral.codeId);
  if (!code || code.stoppedAt || code.companyId !== session.companyId) return null;
  const referrer = await ctx.db.get(code.customerId);
  if (!referrer || referrer.status !== "active") return null;
  const email = session.contact?.email.trim().toLowerCase();
  const phone = session.contact ? phoneKeyOf(session.contact.phone) : undefined;
  if (session.customerId === referrer._id || (email && email === referrer.email?.trim().toLowerCase()) || (phone && phone === (referrer.phoneKey ?? phoneKeyOf(referrer.phone ?? "")))) return null;
  if (session.address) {
    const homes = await ctx.db
      .query("properties")
      .withIndex("by_company_customer", (q) => q.eq("companyId", session.companyId).eq("customerId", referrer._id))
      .take(50);
    if (homes.some((home) => line(home.address.line1) === line(session.address!.line1) && normalizePostalCode(home.address.postalCode) === normalizePostalCode(session.address!.postalCode))) return null;
  }
  // Someone the company already serves is not new to it because they typed another email: their phone finds them too.
  const byEmail = email
    ? await ctx.db
        .query("customers")
        .withIndex("by_company_email", (q) => q.eq("companyId", session.companyId).eq("email", email))
        .take(5)
    : [];
  const byPhone = phone
    ? await ctx.db
        .query("customers")
        .withIndex("by_company_phone_key", (q) => q.eq("companyId", session.companyId).eq("phoneKey", phone))
        .take(5)
    : [];
  for (const customer of [...byEmail, ...byPhone.filter((row) => !byEmail.some((same) => same._id === row._id))]) {
    const counted = await ctx.db
      .query("referrals")
      .withIndex("by_company_referred", (q) => q.eq("companyId", session.companyId).eq("referredId", customer._id))
      .first();
    const visit = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer", (q) => q.eq("companyId", session.companyId).eq("customerId", customer._id))
      .filter((q) => q.neq(q.field("status"), "cancelled"))
      .first();
    if (counted || visit) return null;
  }
  return code;
}

/** The new customer's booking was made: one referral is counted for them, ever, with the reward as it was promised then. */
export async function countReferral(ctx: MutationCtx, settings: BookingSettings, code: Doc<"referralCodes"> | null, session: Doc<"bookingSessions">, made: { customerId: Id<"customers">; jobId: Id<"jobs"> }): Promise<void> {
  if (!code || code.customerId === made.customerId) return;
  const before = await ctx.db
    .query("referrals")
    .withIndex("by_company_referred", (q) => q.eq("companyId", session.companyId).eq("referredId", made.customerId))
    .first();
  if (before) return;
  const now = Date.now();
  await ctx.db.insert("referrals", { companyId: session.companyId, codeId: code._id, referrerId: code.customerId, referredId: made.customerId, sessionId: session._id, jobId: made.jobId, status: "pending", rewardCents: settings.referrals?.rewardCents ?? 0, ...(settings.referrals?.rewardDays ? { rewardDays: settings.referrals.rewardDays } : {}), createdAt: now, updatedAt: now });
  await recordEvent(ctx, { companyId: session.companyId, type: "referral.counted", actor: SYSTEM, subject: { table: "customers", id: code.customerId } });
}

/** Whether anything about the visit still has to be settled before anybody is thanked for it. */
async function settledWell(ctx: Ctx, job: Doc<"jobs">, sessionId: Id<"bookingSessions">): Promise<"yes" | "wait" | "no"> {
  if (job.status === "cancelled") return "no";
  if (job.status !== "completed" || job.completionReview?.decision !== "closed") return "wait";
  const session = await ctx.db.get(sessionId);
  const invoice = session?.invoiceId ? await ctx.db.get(session.invoiceId) : null;
  if (!invoice) return "yes";
  if (invoice.status === "void" || (invoice.totals.refundedCents > 0 && invoice.totals.paidCents - invoice.totals.refundedCents <= 0)) return "no";
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
    .take(50);
  return payments.some((payment) => payment.dispute && !["won", "warning_closed", "prevented"].includes(payment.dispute.status)) ? "wait" : "yes";
}

/** Gives the reward for a referral whose visit was finished and reviewed, once, or closes one whose visit never happened. */
export async function settleReferral(ctx: MutationCtx, referral: Doc<"referrals">): Promise<void> {
  if (referral.status !== "pending") return;
  const job = await ctx.db.get(referral.jobId);
  const well = job ? await settledWell(ctx, job, referral.sessionId) : "no";
  if (well === "wait") return;
  const now = Date.now();
  if (well === "no" || referral.rewardCents <= 0) return void (await ctx.db.patch(referral._id, { status: well === "no" ? "void" : "earned", updatedAt: now }));
  const creditId = await giveCredit(ctx, { companyId: referral.companyId, customerId: referral.referrerId, cents: referral.rewardCents, reason: "Thank you for a referral", source: { kind: "referral", referralId: referral._id }, ...(referral.rewardDays ? { expiresAt: now + referral.rewardDays * DAY } : {}), actor: SYSTEM });
  await ctx.db.patch(referral._id, { status: "earned", creditId, updatedAt: now });
}

export async function referralOfVisit(ctx: Ctx, job: Pick<Doc<"jobs">, "_id" | "companyId">): Promise<Doc<"referrals"> | null> {
  return ctx.db
    .query("referrals")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .first();
}
