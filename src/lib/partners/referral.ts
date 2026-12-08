/**
 * The Selestial Partners referral cookie (selestial_ref): up to five opaque click tokens, newest last, on the parent
 * domain so the public site, the partners host and the workspace read the same value. A token is a random id the
 * backend issued when it recorded the link visit (convex/partners.ts recordClick); it says nothing about the
 * visitor. The partner is decided on the server when the company is created, never from this cookie alone.
 *
 * It holds no personal data and is not used for advertising. Legal review: list it on the Cookies and Tracking page
 * before launch (docs/partners/launch.md).
 */
export const REFERRAL_COOKIE = "selestial_ref";
export const REFERRAL_DAYS = 60;
/**
 * The partner code from the last referral link opened (selestial_ref_code). Kept beside the click tokens so a link
 * still counts when its visit could not be recorded (the backend was slow or unreachable): company creation then
 * sends the code, which lockReferral treats as a click at that moment. Only used when there are no click tokens.
 */
export const REFERRAL_CODE_COOKIE = "selestial_ref_code";
const TOKEN = /^[0-9a-f]{36}$/;

export function parseReferral(value: string | null | undefined): string[] {
  if (!value) return [];
  return decodeURIComponent(value)
    .split(".")
    .filter((t) => TOKEN.test(t))
    .slice(-5);
}

export function withToken(existing: readonly string[], token: string): string[] {
  if (!TOKEN.test(token)) return [...existing];
  return [...existing.filter((t) => t !== token), token].slice(-5);
}

export function serializeReferral(tokens: readonly string[]): string {
  return tokens.join(".");
}

export function referralFromCookieHeader(header: string | null | undefined): string[] {
  if (!header) return [];
  const match = header.split(/;\s*/).find((part) => part.startsWith(`${REFERRAL_COOKIE}=`));
  return match ? parseReferral(match.slice(REFERRAL_COOKIE.length + 1)) : [];
}

/** A referral code as the link carried it, or null when it is not a possible code (6–20 of a–z, 0–9 and hyphens). */
export function cleanReferralCode(raw: string | null | undefined): string | null {
  const code = (raw ?? "").trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){5,19}$/.test(code) ? code : null;
}

/** The remembered partner code, in the browser. */
export function readReferralCode(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.split(/;\s*/).find((part) => part.startsWith(`${REFERRAL_CODE_COOKIE}=`));
  return match ? cleanReferralCode(decodeURIComponent(match.slice(REFERRAL_CODE_COOKIE.length + 1))) : null;
}

/** Read in the browser where the company is created (src/components/app/gate.tsx). */
export function readReferralTokens(): string[] {
  if (typeof document === "undefined") return [];
  return referralFromCookieHeader(document.cookie);
}
