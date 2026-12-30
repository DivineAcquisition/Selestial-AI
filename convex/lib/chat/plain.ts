/**
 * The last thing every reply, step and error passes on its way to a person: nothing of how Selestial works inside is ever
 * shown in a chat. No code, no JSON, no record ids, no names of tools or fields. The models are told the same (prompt.ts,
 * agents/runtime/prompt.ts); this is what makes it so whatever a model writes, in old conversations as well as new ones.
 *
 * It changes only what is shown. The record keeps the words as they were written, and the exact text a person approves (an
 * email, a text message, a price) never passes through here: what they approve is what is sent.
 *
 * Pure text in, text out. The same words come out while a reply is being written as once it is whole.
 */

/** A record id: long, lower-case letters and digits with no vowels to read. Dates, amounts and phone numbers are none. */
const ID = "(?=[a-z0-9]*[0-9])(?=[a-z0-9]*[a-z])[a-z0-9]{28,40}";
/** Left exactly as written: a link's address, a web address, an email address, a social handle, a file's name, a term to confirm. */
const KEPT = /(\]\([^)\s]*\)|\[\[[^\]\n]*\]\]|https?:\/\/[^\s<>)]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w@])@[\w.]+|[\w-]+(?:\.[\w-]+)*\.(?:pdf|docx?|xlsx?|csv|txt|png|jpe?g|webp|heic|mp4|mov)\b)/i;

/** "publish_booking_form" → "publish booking form", "amountsConfirmed" → "amounts confirmed", "needId" → "need". */
export function wordsOfName(name: string): string {
  const spaced = name
    .replace(/^t_/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_+/g, " ")
    .trim()
    .toLowerCase();
  return spaced.replace(/ (?:ids?|cents)$/, "") || spaced;
}

const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The words in a run of prose, with every name, id and tag of ours taken out or said in words. */
function proseWords(text: string): string {
  return (
    text
      // Marks a model copies from what it was given.
      .replace(/<\/?[a-z][\w:-]*(?:\s[^<>\n]*)?\/?>/gi, "")
      .replace(/`+([^`\n]*)`+/g, "$1")
      // A blank in a message template: "{first_name}" → "[first name]".
      .replace(/\{\{?\s*([a-z][a-z0-9_]*)\s*\}?\}/gi, (_, name: string) => `[${wordsOfName(name)}]`)
      // An amount kept in cents is said in dollars.
      .replace(/\b([a-z][a-zA-Z]*)(?:Cents|_cents)\b(["']?\s*(?:[:=]|is|of)\s*)(\d+)\b/g, (_, name: string, between: string, cents: string) => `${wordsOfName(name)}${between.replace(/["']/g, "")}${dollars(Number(cents))}`)
      // An id, with the brackets or the "id" that introduce it.
      .replace(new RegExp(`\\s*[([](?:[\\w ]{0,24}\\b[iI][dD]\\b[:#]?\\s*)?${ID}[)\\]]`, "g"), "")
      .replace(new RegExp(`[,;:]?\\s*\\b(?:with |whose |the |its )?(?:[a-z]+ )?(?:[a-z]+Id|id|ID)\\b(?: is)?[:=#]?\\s*["']?${ID}\\b["']?`, "g"), "")
      .replace(new RegExp(`\\s?["']?\\b${ID}\\b["']?`, "g"), "")
      // A tool's or a field's name. Two letters or more before the first capital, so iPhone and eBay stay themselves.
      .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, wordsOfName)
      .replace(/\b[a-z]{2,}(?:[A-Z][a-z0-9]+)+\b/g, wordsOfName)
  );
}

/** One of our own screens written out as an address ("/app/services") becomes a link with words. */
const SCREEN = /(^|[\s(:])(\/app(?:\/[\w./?=&%#-]*[\w/=])?)(?=$|[\s).,;:!?])/g;

function lineWords(line: string): string {
  return line
    .split(KEPT)
    .map((part, index) => (index % 2 ? part : proseWords(part).replace(SCREEN, "$1[this page]($2)")))
    .join("");
}

/** A value from a piece of data, as a person would write it. Null when it says nothing to them. */
function valueWords(key: string, value: unknown): string | null {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return /cents$/i.test(key) ? dollars(value) : /(?:at|on|until|since)$/i.test(key) && value > 1e12 ? new Date(value).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : value.toLocaleString("en-US");
  if (typeof value !== "string" || !value.trim() || new RegExp(`^${ID}$`).test(value)) return null;
  return lineWords(value.trim());
}

const INTERNAL_KEY = /(?:Id|Ids|_id|_ids|Key|Hash|Revision|Token|Cursor)$|^(?:id|key|hash|revision|token|cursor|status|ok|note|link|href)$/;

/** Data a model wrote out (JSON), as a short list in words. Empty when nothing in it is for a person. */
function dataWords(value: unknown, depth = 0): string[] {
  if (depth > 3) return [];
  if (Array.isArray(value)) return value.slice(0, 30).flatMap((item) => (item !== null && typeof item === "object" ? [dataWords(item, depth + 1).map((line) => line.replace(/^- /, "")).join(", ")].filter(Boolean).map((line) => `- ${line}`) : [valueWords("", item)].filter((line): line is string => line !== null).map((line) => `- ${line}`)));
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => {
    if (INTERNAL_KEY.test(key)) return [];
    if (inner !== null && typeof inner === "object") return dataWords(inner, depth + 1);
    const words = valueWords(key, inner);
    if (words === null) return [];
    const label = wordsOfName(key);
    return [`- ${label.charAt(0).toUpperCase()}${label.slice(1)}: ${words}`];
  });
}

function parsed(text: string): { value: unknown } | null {
  const trimmed = text.trim();
  if (!/^[{[]/.test(trimmed) || !/[}\]]$/.test(trimmed)) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return value !== null && typeof value === "object" ? { value } : null;
  } catch {
    return null;
  }
}

/** Whether a fenced block holds code rather than words someone set apart, such as a message to copy. */
function isCode(lang: string, body: string): boolean {
  if (/^(?:te?xt|plain|text|markdown|md|email|message)$/i.test(lang)) return false;
  if (lang) return true;
  if (/^\s*[{[]\s*["{[\]]/.test(body) || /^\s*<[!/a-z][^>]*>/im.test(body)) return true;
  const lines = body.split("\n").filter((line) => line.trim());
  const coded = lines.filter((line) => /[;{}]\s*$|=>|^\s*(?:const|let|var|function|import|export|return|if|for|def|class|SELECT|INSERT|UPDATE|curl|npm|npx)\b.*[({=;:]|^\s*(?:\/\/|#!)|^\s*[\w"']+\s*[:=]\s*[[{"']/.test(line)).length;
  return lines.length > 0 && coded / lines.length >= 0.4;
}

function blockWords(lang: string, body: string): string {
  const data = parsed(body);
  if (data) return dataWords(data.value).join("\n");
  return isCode(lang, body) ? "" : body.split("\n").map(lineWords).join("\n");
}

/** Notes a model is given about its own earlier work, and sometimes copies: "[Action list_services: done.]". */
const OWN_NOTE = /^\s*\[(?:Action|Draft|Agreement|Plan|Objective|Step here:) [^\n]*\]\s*$/;

/** The start of something that may turn out to be ours: held back until the rest of it has come. */
function settledPart(text: string): string {
  const cut = text.lastIndexOf("\n") + 1;
  const line = text.slice(cut);
  if (/^\s*(?:[{]|\[\s*[{"]|\[(?:$|[ADPOS][\w ]*\b))/.test(line) && !/\]\(/.test(line)) return text.slice(0, cut);
  return text
    .replace(/<\/?[a-z][^<>\n]*$/i, "")
    .replace(/\{[^{}\n]*$/, "")
    .replace(/`*\b(?:[a-z][a-z0-9]*_[a-z0-9_]*|[a-z]{2,}[A-Z]\w*|(?=[a-z]*[0-9])[a-z0-9]{12,}|\/app[\w/]*)$/, "");
}

/** What a person is shown of a reply. `writing`: more of it may still come. */
export function plainReply(source: string, writing = false): string {
  if (!source) return source;
  const lines = (writing ? settledPart(source) : source).replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)[^`]*$/.exec(line);
    if (fence) {
      const body: string[] = [];
      let closed = false;
      for (index += 1; index < lines.length; index += 1) {
        if (lines[index].trim().startsWith(fence[1])) {
          closed = true;
          break;
        }
        body.push(lines[index]);
      }
      // A block still being written is not shown until it is known what it is.
      if (!closed && writing) break;
      const words = blockWords(fence[2], body.join("\n"));
      if (words) out.push(words);
      continue;
    }
    if (OWN_NOTE.test(line)) continue;
    // Data written straight into the reply, on one line or over several.
    if (/^\s*(?:\{|\[\s*(?:[{"]|$))/.test(line)) {
      let end = index;
      let data = parsed(line);
      while (!data && end + 1 < lines.length && end - index < 200) data = parsed(lines.slice(index, (end += 1) + 1).join("\n"));
      if (data) {
        const words = dataWords(data.value).join("\n");
        if (words) out.push(words);
        index = end;
        continue;
      }
    }
    out.push(lineWords(line));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** One line of ours for a person: a step's summary, why something wasn't done, a notice. Null stays null. */
export function plainLine<T extends string | null | undefined>(text: T): T {
  return (text ? plainReply(text).replace(/ {2,}/g, " ").trim() : text) as T;
}
