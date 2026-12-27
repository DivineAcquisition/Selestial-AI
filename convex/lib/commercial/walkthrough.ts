/**
 * What a walkthrough of a commercial site counts, and the checks on what AI suggests from its notes and photos.
 *
 * A suggestion is never a finding. Each one shows what it rests on (the exact words in the notes, or the photo it was
 * counted in) and waits for a person. `checkSuggestions` decides what may be suggested at all, whatever the model says:
 *  - a size in square feet comes from the notes only, with the number in the quoted words. Never from a photo;
 *  - a quote has to be in the notes as they were sent;
 *  - only things that can be counted by eye may come from a photo, and they say so;
 *  - two different answers for one question are both kept and marked, for a person to settle.
 * Wages, prices, cleaning speeds and contract terms are not questions here, so they can't be suggested.
 *
 * Pure, so the screens and the server share it.
 */
export type CountKind = "number" | "choice" | "text";
export type Count = { key: string; label: string; kind: CountKind; options: readonly string[]; why: string; /** Whether it may be counted from a photo. */ fromPhoto: boolean };

const WHY = "Optional. Used for the bid.";
const number = (key: string, label: string, fromPhoto = false): Count => ({ key, label, kind: "number", options: [], why: WHY, fromPhoto });

/** Each is optional: what nobody counted stays unknown. */
export const COUNTS: readonly Count[] = [
  number("grossArea", "Whole building or suite (sq ft)"),
  number("cleanableArea", "Area you'll clean (sq ft)"),
  number("carpetArea", "Of that, carpet (sq ft)"),
  number("offices", "Offices"),
  number("workstations", "Workstations", true),
  number("restrooms", "Restrooms"),
  number("fixtures", "Toilets, urinals and sinks", true),
  number("trash", "Trash and recycling bins", true),
  { key: "window", label: "Days and hours the crew can be inside", kind: "text", options: [], why: "Optional. Leave out door codes and alarm codes.", fromPhoto: false },
  { key: "consumables", label: "Who supplies paper, soap and liners?", kind: "choice", options: ["We do", "The client does", "Not agreed yet"], why: WHY, fromPhoto: false },
  { key: "equipment", label: "Equipment and skills needed", kind: "text", options: [], why: WHY, fromPhoto: false },
  { key: "exclusions", label: "Not included", kind: "text", options: [], why: WHY, fromPhoto: false },
];
export const countOf = (key: string): Count | undefined => COUNTS.find((row) => row.key === key);
/** The finding a count is stored under on the walkthrough. */
export const findingKey = (key: string) => `c:${key}`;

/** The most photos read together. */
export const MAX_READ_PHOTOS = 6;
export const MAX_NOTES_CHARS = 12_000;
/** A dictated note's longest length: one charge, whatever its length up to this. */
export const MAX_DICTATION_SECONDS = 600;

/**
 * Door, gate and alarm codes are taken out before notes go to a model, and out of a transcript before it is kept.
 * Words like "code", "alarm" or "lockbox" followed closely by digits.
 */
export function withoutCodes(text: string): string {
  return text.replace(/\b((?:door|gate|alarm|entry|access|key ?pad|lock ?box|badge)?\s*(?:codes?|pin|passcode|combo|combination|alarm|key ?pad|lock ?box)\b[^\d\n]{0,25})(#?\d[\d\s#*-]{1,12}\d#?|\d{3,})/gi, "$1[code removed]");
}

export type RawSuggestion = { key: string; value: string; source: "notes" | "photo"; quote: string | null; photo: number | null };
export type Suggestion = { key: string; value: string | number; source: "notes" | "photo"; quote: string | null; photo: number | null; /** Another suggestion gives a different answer to the same question. */ conflict: boolean };

const plain = (text: string) => text.toLowerCase().replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, " ").trim();
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];

/** Whether the quoted words themselves hold the number: "9,500", "9500", "9.5k", "twelve", "a dozen". */
export function saysNumber(quote: string, value: number): boolean {
  const text = plain(quote).replace(/(\d),(?=\d{3}\b)/g, "$1");
  for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*(k\b|thousand\b)?/g)) if (Math.abs(Number(match[1]) * (match[2] ? 1_000 : 1) - value) < 1e-6) return true;
  if (value === 12 && /\bdozen\b/.test(text)) return true;
  return Number.isInteger(value) && value >= 0 && value <= 20 && new RegExp(`\\b${WORDS[value]}\\b`).test(text);
}

export function checkSuggestions(raw: readonly RawSuggestion[], notes: string, photos: number): { kept: Suggestion[]; dropped: number } {
  const kept: Suggestion[] = [];
  let dropped = 0;
  const text = plain(notes);
  for (const row of raw.slice(0, 60)) {
    const count = countOf(row.key);
    const value = count?.kind === "number" ? Number(String(row.value).replace(/,/g, "")) : String(row.value ?? "").trim().slice(0, 500);
    const quote = row.quote?.trim() || null;
    const good =
      count !== undefined &&
      (count.kind === "number" ? typeof value === "number" && Number.isFinite(value) && value > 0 && value < 10_000_000 : value !== "") &&
      (count.kind !== "choice" || count.options.includes(value as string)) &&
      (row.source === "photo"
        ? count.fromPhoto && Number.isInteger(value) && row.photo !== null && Number.isInteger(row.photo) && row.photo >= 1 && row.photo <= photos
        : quote !== null && quote.length >= 2 && text.includes(plain(quote)) && (count.kind !== "number" || saysNumber(quote, value as number)));
    if (!good) {
      dropped += 1;
      continue;
    }
    if (kept.some((other) => other.key === row.key && other.value === value)) continue;
    kept.push({ key: row.key, value, source: row.source, quote: row.source === "notes" ? quote!.slice(0, 400) : null, photo: row.source === "photo" ? row.photo : null, conflict: false });
  }
  for (const row of kept) row.conflict = kept.some((other) => other !== row && other.key === row.key);
  return { kept, dropped };
}
