/**
 * What went wrong with a model call, kept apart so each is handled for what it is:
 *  - refusal: the model declined. Never retried on another provider.
 *  - invalid_output: the answer did not match the shape asked for.
 *  - not_configured: no key or the capability is off. Nothing was sent.
 *  - rate_limited / outage / timeout: the provider could not answer now. May fall back where allowed.
 *  - provider_account: Selestial's own account with the provider is out of credit or over a spend or usage limit.
 *    Providers send this as a 429 too, but waiting never clears it: someone has to fix the account.
 *  - rejected_input: the provider refused the input itself (too large, wrong type, its own policy).
 *  - business_refusal: Selestial's own rules said no before anything was sent.
 *  - cancelled: a person stopped it.
 *  - budget: the monthly AI ceiling didn't allow it (lib/aiBudget). Nothing was sent, and no other provider is asked.
 *  - uncertain: the request may have run; it must be reconciled, never blindly sent again.
 * `words` are for a person. Provider responses, keys and stack text never go in them.
 */
export const AI_ERROR_KINDS = ["refusal", "invalid_output", "not_configured", "rate_limited", "provider_account", "outage", "timeout", "rejected_input", "business_refusal", "cancelled", "uncertain", "budget"] as const;
export type AiErrorKind = (typeof AI_ERROR_KINDS)[number];

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    readonly words: string,
    /** The provider's HTTP status, for logs. Never shown to a person. */
    readonly status?: number,
  ) {
    super(words);
  }
  /** Whether another allowed provider may try. A refusal or a bad input never qualifies. */
  get fallbackEligible(): boolean {
    return this.kind === "outage" || this.kind === "rate_limited" || this.kind === "provider_account";
  }
}

const WORDS: Record<AiErrorKind, string> = {
  refusal: "The model declined this request. Try rephrasing what you need.",
  invalid_output: "The model's answer could not be read, so nothing was done with it.",
  not_configured: "This AI feature isn’t available yet.",
  rate_limited: "The AI provider is busy right now. Try again in a minute.",
  provider_account: "This AI feature is paused because Selestial’s account with the AI provider has reached a limit. Trying again won’t help until Selestial fixes it.",
  outage: "The AI provider had a problem. Try again.",
  timeout: "The AI provider took too long to answer.",
  rejected_input: "The AI provider could not accept this input.",
  business_refusal: "Selestial's rules do not allow this.",
  cancelled: "Stopped.",
  uncertain: "The provider's answer was lost on the way back. It may still have run, so it was not sent again.",
  budget: "This company has used its AI work for the month.",
};

export function aiError(kind: AiErrorKind, words?: string, status?: number): AiError {
  return new AiError(kind, words ?? WORDS[kind], status);
}

/** The kind of failure an HTTP status means. */
export function kindForStatus(status: number): AiErrorKind {
  if (status === 429) return "rate_limited";
  if (status === 402) return "provider_account";
  if (status === 401 || status === 403) return "not_configured";
  if (status === 400 || status === 404 || status === 413 || status === 415 || status === 422) return "rejected_input";
  if (status === 408 || status === 504) return "timeout";
  return "outage";
}

/**
 * The codes OpenAI gives when the account, not the traffic, is the problem (its error codes guide, read December 28,
 * 2026). `insufficient_quota` is the broader type it may still send alongside them, and the older code.
 */
const ACCOUNT_CODES = new Set(["insufficient_quota", "credit_balance_exhausted", "organization_spend_limit_exceeded", "project_spend_limit_exceeded", "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded", "billing_hard_limit_reached"]);

/** The kind of failure a provider's answer means: its own error code first, then the HTTP status. */
export function kindForAnswer(status: number, codes: readonly string[]): AiErrorKind {
  return codes.some((code) => ACCOUNT_CODES.has(code)) ? "provider_account" : kindForStatus(status);
}
