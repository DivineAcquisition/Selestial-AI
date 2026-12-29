/**
 * How a company's email leaves through Selestial's shared sender (docs/email/00-architecture.md §2–3): from
 * "{Company} via Selestial" on Selestial's own verified address (convex/lib/email/senders.ts), set in the
 * company's frame (its logo and colour, from Booking's public profile), with a footer saying who sent it
 * and why the person got it. The words are exactly what was written; nothing is added to them.
 *
 * Email that goes from the company's own connected Gmail doesn't come through here: it's sent as a
 * plain, threaded message from that inbox.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { companySender } from "../email/senders";
import { settingsOf } from "../email/managed";
import { companyLetter, marketingFooterText, type CompanyBrand } from "../email/templates/company";
import { oneLine, webAddress } from "../email/kit";
import { currentPage, hostedLinks } from "../texting/pages";
import { fileUrl } from "../files/intake";

/** Who the person is to the company, for the footer's "why you got this". It says only what the record shows. */
export function reasonFor(message: Pick<Doc<"messages">, "purpose" | "applicationId" | "cleanerId" | "portalLinkId" | "followUpId" | "invoiceId" | "customerId" | "bookingSessionId" | "opportunityId">, company: string): string {
  // Marketing goes only with a recorded permission (lib/messaging/policy.ts), so these may say the person gave it.
  if (message.purpose === "booking_recovery") return `You're getting this because you started a booking with ${company} and agreed to its marketing email.`;
  if (message.purpose === "return_offer") return `You're getting this because you've used ${company} before and agreed to its marketing email.`;
  if (message.purpose === "booking_confirmation") return `You're getting this because you booked with ${company}.`;
  if (message.purpose === "booking_code") return `You're getting this because someone asked to use your credit with ${company}.`;
  if (message.purpose === "booking_request_received") return `You're getting this because you sent ${company} a booking request.`;
  if (message.applicationId) return `You're getting this because you applied to ${company}.`;
  if (message.cleanerId || message.portalLinkId || message.followUpId || message.purpose === "earnings_statement") return `You're getting this because you work with ${company}.`;
  // Someone asking for a price isn't a customer yet.
  if (message.opportunityId && !message.invoiceId) return `You're getting this because you were in touch with ${company}.`;
  if (message.invoiceId || message.customerId || message.bookingSessionId) return `You're getting this because you're a customer of ${company}.`;
  return `You're getting this because you were in touch with ${company}.`;
}

/** The company's own privacy page: the one on its website when it gave that, or its page on Selestial once published. */
async function privacyPage(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, handle: string | undefined): Promise<string | null> {
  const setup = await ctx.db
    .query("textingSetups")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  if (setup?.hosting === "own_site") return webAddress(setup.ownSite?.privacyUrl);
  return handle && (await currentPage(ctx, companyId, "privacy")) ? hostedLinks(handle).privacy : null;
}

/** The company as its customers see it: Booking's public profile when there is one, its name otherwise. */
export async function companyBrand(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, name: string): Promise<CompanyBrand> {
  const settings = await ctx.db
    .query("bookingSettings")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .first();
  const profile = settings?.profile;
  const logoUrl = profile?.logo ? await fileUrl(ctx, profile.logo) : null;
  return {
    name: oneLine(name || profile?.displayName || company.name),
    logoUrl,
    accent: profile?.brandColor ?? null,
    address: profile?.mailingAddress ?? null,
    email: profile?.email ?? null,
    privacyUrl: await privacyPage(ctx, company._id, settings?.handle),
  };
}

/** The From and the HTML for a company email sent through Selestial, or why it can't go. */
export async function companyEmail(ctx: MutationCtx, message: Doc<"messages">, input: { fromName: string; text: string; /** The company's own managed or custom-domain From (lib/email/managed.ts). Without it, "{Company} via Selestial". */ from?: string; /** Marketing email only: the page that stops it. */ unsubscribeUrl?: string }): Promise<{ ok: true; from: string; html: string; text: string } | { ok: false; problem: string }> {
  const company = await ctx.db.get(message.companyId);
  if (!company) return { ok: false, problem: "The company no longer exists." };
  let from = input.from;
  if (!from) {
    const sender = companySender(input.fromName || company.name);
    // Not configured: it waits with the reason. It never goes from another identity instead.
    if (!sender.ok) return { ok: false, problem: sender.words };
    from = sender.from;
  }
  const brand = await companyBrand(ctx, company, company.name);
  // The company's own sign-off, from its email settings, only on its managed identity.
  const settings = input.from ? await settingsOf(ctx, company._id) : null;
  const letter = companyLetter({ brand, text: input.text, reason: reasonFor(message, brand.name), signature: settings?.signature ?? null, unsubscribeUrl: input.unsubscribeUrl });
  return { ok: true, from, html: letter.html, text: letter.text };
}

/** Marketing email from the company's own Gmail or HighLevel: the words, then who sent it, why, its address and how to stop it. */
export async function withMarketingFooter(ctx: MutationCtx, message: Doc<"messages">, text: string, unsubscribeUrl: string): Promise<string> {
  const company = await ctx.db.get(message.companyId);
  if (!company) return text;
  const brand = await companyBrand(ctx, company, company.name);
  return `${text.trimEnd()}\n\n--\n${marketingFooterText({ brand, reason: reasonFor(message, brand.name), unsubscribeUrl })}`;
}
