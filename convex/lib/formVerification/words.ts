/**
 * The words the Turnstile counts use (convex/formVerification.ts; docs/website/03-cloudflare-rollout.md §4.4). Fixed
 * lists only, shared by the web server that sends a count and the backend that keeps it: nothing a visitor typed, and
 * no address, token or key, has a place to go. src/lib/turnstile/turnstile.test.ts checks they match the web server's.
 */
export const VERIFIED_FORMS = ["waitlist", "early_access", "texts", "founding_claim"] as const;
export type VerifiedForm = (typeof VERIFIED_FORMS)[number];

export const VERIFICATION_MODES = ["observe", "enforce", "misconfigured"] as const;
export type VerificationMode = (typeof VERIFICATION_MODES)[number];

export const VERIFICATION_OUTCOMES = ["passed", "missing", "rejected", "expired", "unavailable", "skipped"] as const;
export type VerificationOutcome = (typeof VERIFICATION_OUTCOMES)[number];

export const VERIFICATION_REASONS = ["ok", "no_token", "token_too_long", "invalid_token", "expired_or_used", "wrong_action", "wrong_host", "stale", "secret_rejected", "bad_request", "cloudflare_error", "no_answer", "misconfigured"] as const;
export type VerificationReason = (typeof VERIFICATION_REASONS)[number];

/**
 * What became of the submission itself, kept apart from the check.
 *   saved          a new record.
 *   updated        an existing record, updated by a repeat.
 *   invalid        the form's own checks refused it.
 *   limited        a rate limit refused it.
 *   not_saved      the save failed, or saving isn't set up here.
 *   trapped        the hidden field was filled in, so it came from automation. Nothing was saved.
 *   not_submitted  the check refused it (enforce), so the form's own handling never ran.
 */
export const BUSINESS_RESULTS = ["saved", "updated", "invalid", "limited", "not_saved", "trapped", "not_submitted"] as const;
export type BusinessResult = (typeof BUSINESS_RESULTS)[number];

/** test: Selestial's own labelled test (isControlledTest). Everything else is live, which is not a claim that it's a person. */
export const SAMPLES = ["live", "test"] as const;
export type Sample = (typeof SAMPLES)[number];

/** Reasons that mean Selestial's or the widget's settings are wrong, never the visitor. One is enough to act on. */
export const SETTINGS_REASONS = ["secret_rejected", "bad_request", "misconfigured"] as const satisfies readonly VerificationReason[];
/** A token for another form or host. One can be a visitor's tampering; several in a day point at the settings. */
export const MISMATCH_REASONS = ["wrong_action", "wrong_host"] as const satisfies readonly VerificationReason[];
export const MISMATCH_ALERT_AT = 3;

/**
 * An address used only for Selestial's own checks of the live form: <anything>+turnstile-test@selestial.io. Its
 * waitlist entry is real, but it sends no email and opens no prospect, it is counted apart, and
 * waitlist:removeControlledTests deletes it.
 */
export const isControlledTest = (email: string): boolean => /^[a-z0-9._-]+\+turnstile-test@selestial\.io$/i.test(email.trim());
