/**
 * How a message greets the person it is written to. A record made from an incoming text often has no name, only the
 * number or the address it came from: nobody is greeted by a phone number, an email address, or a merge field a
 * template left behind. Pure, so the server, the editors and the tests use the same rule.
 */
export function knownFirstName(name: string | null | undefined): string | null {
  const text = (name ?? "").trim();
  if (!text || text.includes("@") || /[{}<>[\]]/.test(text)) return null;
  // A phone number however it is written, or a record named after one ("Caller 555-0100").
  if (/^[+\d\s().-]+$/.test(text) || (text.match(/\d/g) ?? []).length >= 5) return null;
  if (/^(unknown|anonymous|n\/?a|no name|new (lead|customer|client|contact)|customer|client|caller|lead|guest)\b/i.test(text)) return null;
  const first = text.split(/\s+/)[0]!.replace(/[,;:]+$/, "");
  return /\p{L}/u.test(first) ? first : null;
}

/** "Dana", or "there" when nobody told us their name. */
export const greetingName = (name: string | null | undefined): string => knownFirstName(name) ?? "there";
