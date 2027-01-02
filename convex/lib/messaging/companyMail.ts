/**
 * How a company's email leaves through Selestial's shared sender (docs/email/00-architecture.md §2–3): from
 * "{Company} via Selestial" on Selestial's own verified address (convex/lib/email/senders.ts), set in the
 * company's frame (its logo and colour, from Booking's public profile), with a footer saying who sent it
 * and why the person got it. The words are exactly what was written; nothing is added to them. How the frame looks is
 * the company's to choose (Settings › Email branding, docs/email/08-branding.md); what the footer says is not.
 *
 * Email that goes from the company's own connected Gmail doesn't come through here: it's sent as a
 * plain, threaded message from that inbox.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { brandingForMessage, brandWith, currentBranding } from "../email/brandingStore";
import { companySender } from "../email/senders";
import { settingsOf } from "../email/managed";
import { companyLetter, marketingFooterText, type CompanyBrand } from "../email/templates/company";
import { oneLine, webAddress } from "../email/kit";
import { POWERED_BY } from "../email/kit";
import { currentPage, hostedLinks } from "../texting/pages";
import { fileUrl } from "../files/intake";
import { audienceOf, NO_PUBLIC_NAME, publicIdentity } from "./identity";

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

/** What the one link in a customer's email does. A message with its own words for it (`frame.action`) says them instead. */
const ACTIONS: Partial<Record<Doc<"messages">["purpose"], string>> = {
  booking_confirmation: "Manage booking",
  booking_request_received: "View your request",
  booking_recovery: "Finish booking",
  invoice_sent: "View invoice",
  payment_reminder: "View invoice",
  proposal_sent: "Review the proposal",
  sales_quote: "Review the quote",
  signature_request: "Review and sign",
  feedback_request: "Share feedback",
  care_update: "Open your page",
  return_offer: "See the offer",
};

/** The words on the button for a kind of message, or null when its link is written out. */
export const actionFor = (purpose: Doc<"messages">["purpose"]): string | null => ACTIONS[purpose] ?? null;

/** The company's own privacy page: the one on its website when it gave that, or its page on Selestial once published. */
async function privacyPage(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, handle: string | undefined): Promise<string | null> {
  const setup = await ctx.db
    .query("textingSetups")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  if (setup?.hosting === "own_site") return webAddress(setup.ownSite?.privacyUrl);
  return handle && (await currentPage(ctx, companyId, "privacy")) ? hostedLinks(handle).privacy : null;
}

/**
 * The company as a reader sees it: Booking's public profile for the logo, colour and address. `name` is the account's own
 * name, for mail to its people and applicants. Without it, the name is the one its customers know (lib/messaging/identity.ts).
 * `branding` is the save its email uses: the latest unless a message already went with another, or null for none.
 */
export async function companyBrand(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, name?: string, branding?: Doc<"emailBranding"> | null): Promise<CompanyBrand> {
  const settings = await ctx.db
    .query("bookingSettings")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .first();
  const profile = settings?.profile;
  const logoUrl = profile?.logo ? await fileUrl(ctx, profile.logo) : null;
  const brand: CompanyBrand = {
    name: oneLine(name || (await publicIdentity(ctx, company)).name || company.name),
    logoUrl,
    accent: profile?.brandColor ?? null,
    address: profile?.mailingAddress ?? null,
    email: profile?.email ?? null,
    privacyUrl: await privacyPage(ctx, company._id, settings?.handle),
  };
  return brandWith(ctx, brand, branding === undefined ? await currentBranding(ctx, company._id) : branding);
}

/** The From and the HTML for a company email sent through Selestial, or why it can't go. */
export async function companyEmail(ctx: MutationCtx, message: Doc<"messages">, input: { fromName: string; text: string; /** The company's own managed or custom-domain From (lib/email/managed.ts). Without it, "{Company} via Selestial". */ from?: string; /** Marketing email only: the page that stops it. */ unsubscribeUrl?: string }): Promise<{ ok: true; from: string; html: string; text: string; /** The branding it used, kept on the message so a retry looks the same. */ brandingId: Id<"emailBranding"> | null } | { ok: false; problem: string }> {
  const company = await ctx.db.get(message.companyId);
  if (!company) return { ok: false, problem: "The company no longer exists." };
  const customer = audienceOf(message) === "customer";
  const known = customer ? (await publicIdentity(ctx, company)).name : (input.fromName || company.name);
  // Nothing on record can stand as the business's name: it waits for a person to correct that, never signed with nothing.
  if (!known) return { ok: false, problem: NO_PUBLIC_NAME };
  let from = input.from;
  if (!from) {
    const sender = companySender(known);
    // Not configured: it waits with the reason. It never goes from another identity instead.
    if (!sender.ok) return { ok: false, problem: sender.words };
    from = sender.from;
  }
  const branding = await brandingForMessage(ctx, message);
  const brand = await companyBrand(ctx, company, customer ? undefined : company.name, branding);
  // The company's own sign-off, from its email settings, only on its managed identity.
  const settings = input.from ? await settingsOf(ctx, company._id) : null;
  const letter = companyLetter({
    brand,
    text: input.text,
    reason: reasonFor(message, brand.name),
    signature: settings?.signature ?? null,
    unsubscribeUrl: input.unsubscribeUrl,
    action: message.frame?.action ?? (customer ? (ACTIONS[message.purpose] ?? null) : null),
    ...(message.frame?.preheader ? { preheader: message.frame.preheader } : {}),
    ...(message.frame?.facts ? { facts: message.frame.facts } : {}),
    attribution: customer ? "powered" : "via",
  });
  return { ok: true, from, html: letter.html, text: letter.text, brandingId: branding?._id ?? null };
}

/** Marketing email from the company's own Gmail or HighLevel: the words, then who sent it, why, its address and how to stop it. */
export async function withMarketingFooter(ctx: MutationCtx, message: Doc<"messages">, text: string, unsubscribeUrl: string): Promise<string> {
  const company = await ctx.db.get(message.companyId);
  if (!company) return text;
  const brand = await companyBrand(ctx, company);
  return `${text.trimEnd()}\n\n--\n${marketingFooterText({ brand, reason: reasonFor(message, brand.name), unsubscribeUrl })}`;
}

/**
 * A notification from the company's own Gmail or HighLevel, where nothing is framed: its words, with its link named by what
 * it does, then the attribution on a line of its own. Written once: words that already end with it (a retry, or a company
 * that put it there) are left as they are, and nothing of a quoted thread is touched because none is in the new words.
 */
export function withAttribution(message: Pick<Doc<"messages">, "purpose" | "frame">, text: string): string {
  const label = message.frame?.action ?? ACTIONS[message.purpose];
  const named = label && !text.includes(`${label}:\n`) ? text.replace(/^(https?:\/\/\S+)$/m, (url) => `${label}:\n${url}`) : text;
  return named.split("\n").some((line) => line.trim() === POWERED_BY) ? named : `${named.trimEnd()}\n\n${POWERED_BY}`;
}
