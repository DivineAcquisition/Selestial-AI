/**
 * Only for messages deliberately written for the person doing the work. Keep the
 * same last-line check on the server and in older-server/new-client rollouts.
 * Never feed a provider response, exception or diagnostic into this as copy.
 */
export function publicMessage(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1200) return null;
  const text = value.trim();
  if (!text || /[\p{Cc}]/u.test(text.replace(/[\n\r\t]/g, ""))) return null;
  if (/\[CONVEX\b|\[Request ID:|Server Error\b|\b(?:Type|Reference|Syntax|Convex|Range|Validation)Error:|\bat \S+ \(.+:\d+:\d+\)|\bnode_modules\//i.test(text)) return null;
  if (/\bBearer\s+\S+|\b(?:sk|rk)_(?:live|test)_|\b(?:authorization|api[-_ ]?key|password|secret|access_token|refresh_token|token|cookie)\s*[:=]|\beyJ[\w-]+\.[\w-]+\./i.test(text)) return null;
  // Validation tips can describe a URL format. Never echo an actual destination or its query.
  if (/\bhttps?:\/\/(?!\s|$|\.(?:\s|$)|(?:example|yourcompany)\.com\.?(?:\s|$))/i.test(text)) return null;
  return text;
}
