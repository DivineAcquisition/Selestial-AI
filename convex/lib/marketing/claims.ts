/**
 * The claims check. Pure: the drafting step, the campaign rules, the content plan and the tests use it.
 *
 * A campaign may say a company is insured, bonded, licensed or background-checked, offers a guarantee, has been
 * in business for some years, has a rating, uses eco-friendly products, or is "the best", only once the company
 * confirmed that claim in Marketing's Playbook, in its own words. Quotes that look like a customer's words are allowed
 * only when that exact text is a confirmed claim (a real review copied word for word). Before-and-after wording
 * needs real job photos: it is refused next to generated media. Nothing here decides a claim is true. It only
 * keeps a draft to what the company itself confirmed.
 */
import type { Claim, ClaimKind } from "./spec";

export type ClaimProblem = { kind: ClaimKind | "quote" | "before_after"; phrase: string; words: string };

const PATTERNS: { kind: ClaimKind; pattern: RegExp; words: string }[] = [
  { kind: "insured", pattern: /\b(fully[- ])?insured\b|\binsurance\b/i, words: "says the company is insured" },
  { kind: "bonded", pattern: /\bbonded\b/i, words: "says the company is bonded" },
  { kind: "licensed", pattern: /\blicen[cs]ed\b/i, words: "says the company is licensed" },
  { kind: "background_checked", pattern: /background[- ]check(ed)?|\bvetted\b/i, words: "says the team is background-checked" },
  { kind: "guarantee", pattern: /guarantee|money[- ]back|100\s?% satisf|risk[- ]free/i, words: "promises a guarantee" },
  { kind: "years", pattern: /\b\d+\+?\s*(years?|yrs?)\b|\bsince (19|20)\d{2}\b|\bdecades?\b/i, words: "states years in business" },
  { kind: "rating", pattern: /\b[1-5](\.\d)?\s*-?\s*stars?\b|\bfive[- ]star\b|\b\d[\d,]*\+?\s*(reviews|ratings)\b|\brated\b/i, words: "states a rating or a number of reviews" },
  { kind: "eco", pattern: /eco[- ]?friendly|non[- ]?toxic|\bgreen clean|chemical[- ]free|organic (products|cleaning)|pet[- ]safe|kid[- ]safe|child[- ]safe/i, words: "says the products are eco-friendly or safe" },
  { kind: "other", pattern: /#\s?1\b|number one|award[- ]winning|top[- ]rated|best[- ]rated|voted best|\bcertified\b|most trusted/i, words: "makes a superlative or certification claim" },
];

const QUOTE = /["“]([^"”]{12,})["”]/;
const BEFORE_AFTER = /before[- ]and[- ]after|before\s*\/\s*after|before & after/i;

/** Whether a confirmed claim covers this phrase: the same kind, and for "other" and quotes, the same words. */
function covered(claims: readonly Claim[], kind: ClaimKind | "quote", phrase: string): boolean {
  const lower = phrase.toLowerCase().trim();
  if (kind === "quote") return claims.some((claim) => claim.text.toLowerCase().includes(lower));
  if (kind === "other") return claims.some((claim) => claim.kind === "other" && claim.text.toLowerCase().includes(lower));
  return claims.some((claim) => claim.kind === kind);
}

/**
 * The problems in one piece of text. `generatedMedia` is true when the creative next to it includes generated
 * images or video, which can never show a before-and-after.
 */
export function claimProblems(text: string, claims: readonly Claim[], options: { generatedMedia?: boolean; realPhotos?: boolean } = {}): ClaimProblem[] {
  const out: ClaimProblem[] = [];
  if (!text.trim()) return out;
  for (const { kind, pattern, words } of PATTERNS) {
    const match = pattern.exec(text);
    if (match && !covered(claims, kind, match[0])) out.push({ kind, phrase: match[0], words: `"${match[0]}" ${words}, which you haven't confirmed in Marketing's Playbook.` });
  }
  const quote = QUOTE.exec(text);
  if (quote && !covered(claims, "quote", quote[1])) out.push({ kind: "quote", phrase: quote[1].slice(0, 80), words: "This looks like a customer's words. Only a real review, copied word for word and confirmed in Marketing's Playbook, can be quoted." });
  const before = BEFORE_AFTER.exec(text);
  if (before && options.generatedMedia) out.push({ kind: "before_after", phrase: before[0], words: "Before-and-after wording can't run beside generated images or video. Use real photos from your own jobs." });
  else if (before && options.realPhotos === false) out.push({ kind: "before_after", phrase: before[0], words: "Before-and-after wording needs real photos from your own jobs, with the customer's permission." });
  return out;
}

/** Every problem across several labeled texts, each said once per phrase. */
export function claimProblemsIn(texts: { label: string; text: string }[], claims: readonly Claim[], options: { generatedMedia?: boolean; realPhotos?: boolean } = {}): (ClaimProblem & { where: string })[] {
  const seen = new Set<string>();
  const out: (ClaimProblem & { where: string })[] = [];
  for (const { label, text } of texts) {
    for (const problem of claimProblems(text, claims, options)) {
      const key = `${problem.kind}:${problem.phrase.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...problem, where: label });
    }
  }
  return out;
}

/** Words that describe people by a protected trait. Targeting describes needs and places, never these. */
const PROTECTED = /\b(race|racial|ethnic|religio\w*|christian|muslim|jewish|hispanic|latino|asian|black|white people|disab\w*|pregnan\w*|gay|lesbian|straight people|national origin|immigrant)\b/i;
export function protectedTraitProblem(text: string): string | null {
  const match = PROTECTED.exec(text);
  return match ? `"${match[0]}" describes people by a protected trait. Describe the audience by their needs and where they live instead.` : null;
}
