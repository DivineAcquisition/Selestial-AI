/**
 * Received email HTML, made safe to show (docs/email/06-managed-email.md §8). An allowlist, not a blocklist:
 * only plain formatting tags survive, with no attributes except a link's address, and only http(s) and mailto
 * links. Scripts, styles, forms, frames, media, event handlers and every image are removed, so opening an
 * email can't run anything, can't change the page, and can't tell the sender it was opened (no remote images).
 *
 * The app shows the result inside a sandboxed frame with no scripts as well: two independent layers.
 */

const ALLOWED = new Set(["p", "br", "div", "span", "b", "strong", "i", "em", "u", "s", "a", "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "pre", "code", "hr", "small", "sub", "sup"]);
/** Removed together with everything inside them. */
const DROP_WITH_CONTENT = ["script", "style", "head", "title", "iframe", "frame", "frameset", "object", "embed", "applet", "noscript", "template", "svg", "math", "form", "textarea", "select", "button", "video", "audio", "canvas", "xml"];
const VOID = new Set(["br", "hr"]);
const MAX = 100_000;

function escapeText(value: string): string {
  return value.replace(/&(?!(?:[a-z]{2,10}|#\d{1,6}|#x[0-9a-f]{1,6});)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function safeHref(raw: string): string | null {
  const decoded = raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec: string) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/g, "&")
    .replace(/[\u0000- \u007f-\u009f]/g, "")
    .trim();
  if (!/^(https?:\/\/|mailto:)/i.test(decoded)) return null;
  return decoded.replace(/"/g, "%22").replace(/</g, "%3C").replace(/>/g, "%3E").slice(0, 2000);
}

/** The email's HTML with only safe formatting left. Text is kept; everything else goes. */
export function sanitizeEmailHtml(html: string): string {
  let input = html.slice(0, MAX * 3);
  input = input.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "").replace(/<!doctype[^>]*>/gi, "").replace(/<\?[\s\S]*?\?>/g, "");
  for (const tag of DROP_WITH_CONTENT) input = input.replace(new RegExp(`<${tag}\\b[\\s\\S]*?(?:<\\/${tag}\\s*>|$)`, "gi"), "");
  const out: string[] = [];
  const open: string[] = [];
  const pattern = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>|([^<]+)|(<)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input))) {
    const [whole, rawName, attrs, text, stray] = match;
    if (text !== undefined) {
      out.push(escapeText(text));
      continue;
    }
    if (stray !== undefined) {
      out.push("&lt;");
      continue;
    }
    const name = rawName.toLowerCase();
    if (!ALLOWED.has(name)) continue;
    if (whole.startsWith("</")) {
      const at = open.lastIndexOf(name);
      if (at === -1) continue;
      while (open.length > at) out.push(`</${open.pop()}>`);
      continue;
    }
    if (VOID.has(name)) {
      out.push(`<${name}>`);
      continue;
    }
    if (name === "a") {
      const href = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const safe = href ? safeHref(href[2] ?? href[3] ?? href[4] ?? "") : null;
      out.push(safe ? `<a href="${safe}" target="_blank" rel="noopener noreferrer nofollow">` : "<a>");
    } else {
      out.push(`<${name}>`);
    }
    if (/\/\s*$/.test(attrs)) out.push(`</${name}>`);
    else open.push(name);
  }
  while (open.length) out.push(`</${open.pop()}>`);
  return out.join("").slice(0, MAX);
}
