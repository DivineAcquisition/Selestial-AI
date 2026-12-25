/**
 * Who Selestial is in its own email: the one place its name, help address, policy pages and postal address live
 * (docs/email/07-footers.md). Every platform footer, the sign-in templates (scripts/auth-emails.mjs) and Growth read
 * these. A cleaning company's email never does: its footer comes from that company's own profile.
 *
 * Pure: no imports, nothing only Convex or only Node has.
 */

export const PLATFORM = {
  brand: "Selestial",
  tagline: "Software for cleaning companies",
  supportEmail: "support@selestial.io",
  privacyUrl: "https://selestial.io/privacy",
  termsUrl: "https://selestial.io/terms",
} as const;

export const PLATFORM_POLICIES = [
  { label: "Privacy Notice", url: PLATFORM.privacyUrl },
  { label: "Terms of Service", url: PLATFORM.termsUrl },
] as const;

/**
 * The legal name in footers. Since 2026-12-24, at the owner's request, footers say who operates Selestial. Both facts are
 * set by a person, in code review, and never worked out from revenue or anything else:
 *   formationConfirmed  the Owner confirmed the company is formed.
 *   policiesMatch       the public Privacy Notice, Terms and trust record already name it.
 * It changes only the name in footers. The verified operator in public legal documents is edited where those live
 * (src/lib/trust/documents/types.ts and the trust record).
 */
export type FutureLegalName = { name: string; formationConfirmed: boolean; policiesMatch: boolean };
export const FUTURE_LEGAL_NAME: FutureLegalName = { name: "Selestial, operated by Divine Agency LLC", formationConfirmed: true, policiesMatch: true };

export function platformSenderName(future: FutureLegalName = FUTURE_LEGAL_NAME): string {
  return future.formationConfirmed === true && future.policiesMatch === true ? future.name : PLATFORM.brand;
}

/** "Selestial · Software for cleaning companies". */
export const platformSenderLine = () => `${platformSenderName()} · ${PLATFORM.tagline}`;
export const PLATFORM_HELP = `Questions? Contact ${PLATFORM.supportEmail}.`;

/** The help, policy and sender lines for mail set in the older frame (layout.ts). */
export const platformClosing = (more: readonly { label: string; url: string }[] = []) => ({ help: PLATFORM_HELP, links: [...more, ...PLATFORM_POLICIES], sender: platformSenderLine() });

/**
 * The postal address on Selestial's own promotional email, the same as in the verified trust record, the public documents
 * and its Stripe account's public details. If the record ever differs, promotionalAddressProblem
 * (convex/lib/growth/address.ts) keeps new email campaigns from being turned on until the two agree.
 */
export const SELESTIAL_POSTAL_ADDRESS = "7404 Executive Place, Suite 400 #1014, Lanham, MD 20706";

/** The same address, however it is punctuated or cased. */
export function sameAddress(a: string, b: string): boolean {
  const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9#]+/g, " ").trim();
  return key(a) !== "" && key(a) === key(b);
}
