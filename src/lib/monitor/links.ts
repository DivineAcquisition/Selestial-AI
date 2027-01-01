/**
 * The pages a customer or a cleaner opens from a private link that report their failures: quote, pay, sign and portal.
 * Every other page opened by link stays out. Their area starts with "link.", and ./scrub.ts sends less for it: no words
 * of the error at all, and ./browser.ts records nothing. docs/operations/14-error-tracking.md.
 */
export const LINK_AREA = "link.";

/** "/c/pay/<token>" → "link.pay", from an address or from Next.js's own pattern for it. Null for any other page. */
export function linkArea(path: string): string | null {
  const kind = /^\/c\/(quote|pay|sign|portal)(?:\/|$)/.exec(path)?.[1];
  return kind ? `${LINK_AREA}${kind}` : null;
}
