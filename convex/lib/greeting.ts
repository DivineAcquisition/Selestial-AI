/**
 * How a message greets the person it is written to. A record made from an incoming text often has no name, only the
 * number or the address it came from: nobody is greeted by a phone number, an email address, or a merge field a
 * template left behind. Pure, so the server, the editors and the tests use the same rule.
 */

/** Records made from a call, a form or an import carry these where a name should be. */
const PLACEHOLDER_NAME = /^(unknown|unnamed|anonymous|undefined|null|none|nil|n\/?a|tbd|test|lead|customer|client|prospect|applicant|candidate|cleaner|guest|visitor|caller|user|contact|homeowner|resident|tenant|there|name|first ?name|(no|new|website|web|wireless|private|blocked|sms|text|phone|valued|dear)\s.*)$/i;
const PLACEHOLDER_FIRST = /^(unknown|unnamed|anonymous|undefined|null|lead|customer|client|prospect|applicant|candidate|cleaner|visitor|caller|homeowner)$/i;
const TITLE = /^(mr|mrs|ms|miss|mx|dr|prof|rev|sir|madam)\.?$/i;
const BUSINESS_NAME = /\b(llc|l\.l\.c|inc|ltd|corp|gmbh|plc)\b\.?/i;

/** The first name to greet by, or null when the record has only a number, an address or a placeholder for the person. */
export function knownFirstName(name: string | null | undefined): string | null {
  const whole = (name ?? "").replace(/[\u2018\u2019\u02bc]/g, "'").trim().replace(/\s+/g, " ");
  if (!whole || PLACEHOLDER_NAME.test(whole) || BUSINESS_NAME.test(whole)) return null;
  // A record named after a phone number ("Dana's phone 555-0100").
  if ((whole.match(/\d/g) ?? []).length >= 5) return null;
  // "Lopez, Maria", as many systems export a name.
  const listed = /^[^,]+,\s*([^,]+)$/.exec(whole)?.[1] ?? whole;
  const first = listed.trim().split(" ")[0].replace(/[,;:]+$/, "");
  if (PLACEHOLDER_FIRST.test(first) || TITLE.test(first)) return null;
  // Letters in any script, with the marks names carry. A number, an address, a link or a merge field has others.
  return /^\p{L}[\p{L}\p{M}'.-]*$/u.test(first) && (first.length > 1 || !/^[a-z]$/i.test(first)) ? first : null;
}

/** "Dana", or "there" when nobody told us their name. */
export const greetingName = (name: string | null | undefined): string => knownFirstName(name) ?? "there";
