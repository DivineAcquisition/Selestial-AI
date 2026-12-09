/**
 * Redaction for the run log. What a step stores is for reading and replay: it keeps the shape of what happened
 * and drops what identifies a person. Email addresses keep their domain, phone numbers their last two digits;
 * card, account and social security numbers are removed. The frozen input of a pending approval is the one
 * unredacted copy, and it is cleared once the approval is decided (gate.ts).
 */

const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;
const CARD = /\b(?:\d[ -]?){13,19}\b/g;
const PHONE = /(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{2}(\d{2})\b/g;

export const LOG_CHARS = 8_000;

export function redactText(text: string): string {
  return text
    .replace(EMAIL, (_m, first: string, domain: string) => `${first}***@${domain}`)
    .replace(SSN, "[ssn removed]")
    .replace(CARD, (match) => (match.replace(/\D/g, "").length >= 13 ? "[number removed]" : match))
    .replace(PHONE, (_m, _c, last: string) => `[phone ••${last}]`);
}

/** Any value, as redacted JSON no longer than the log keeps. */
export function redact(value: unknown, limit = LOG_CHARS): string {
  let json: string;
  try {
    json = typeof value === "string" ? value : JSON.stringify(value ?? null);
  } catch {
    json = String(value);
  }
  const out = redactText(json);
  return out.length > limit ? `${out.slice(0, limit)}…` : out;
}
