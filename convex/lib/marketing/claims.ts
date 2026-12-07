/**
 * The claims check. Pure: the drafting step, the campaign rules, the content plan and the tests use it.
 *
 * A campaign may say a company is insured, bonded, licensed or background-checked, offers a guarantee, has been
 * in business for some years, has a rating, uses eco-friendly products, or is "the best", only once the company
 * confirmed that claim in Marketing's Playbook, in its own words. A number the copy states (years, stars, reviews, a
 * percentage, a rank) must be one the confirmed claim states too. Quotes that look like a customer's words are allowed
 * only when that exact text is a confirmed claim (a real review copied word for word). Before-and-after wording
 * needs real job photos: it is refused next to generated media. Nothing here decides a claim is true. It only
 * keeps a draft to what the company itself confirmed.
 */
import type { Claim, ClaimKind } from "./spec";

export type ClaimProblem = { kind: ClaimKind | "quote" | "before_after"; phrase: string; words: string };

/** Global, so every phrase in a text is checked (with matchAll), not only the first one of each kind. */
const PATTERNS: { kind: ClaimKind; pattern: RegExp; words: string }[] = [
  { kind: "insured", pattern: /\b(fully[- ])?insured\b|\binsurance\b/gi, words: "says the company is insured" },
  { kind: "bonded", pattern: /\bbonded\b/gi, words: "says the company is bonded" },
  { kind: "licensed", pattern: /\blicen[cs]ed\b/gi, words: "says the company is licensed" },
  { kind: "background_checked", pattern: /background[- ]check(ed)?|\bvetted\b/gi, words: "says the team is background-checked" },
  { kind: "guarantee", pattern: /guarantee|money[- ]back|100\s?% satisf|risk[- ]free/gi, words: "promises a guarantee" },
  { kind: "years", pattern: /\b\d+\+?\s*(years?|yrs?)\b|\bsince (19|20)\d{2}\b|\bdecades?\b/gi, words: "states years in business" },
  { kind: "rating", pattern: /\b[1-5](\.\d)?\s*-?\s*stars?\b|\bfive[- ]star\b|\b\d[\d,]*\+?\s*(reviews|ratings)\b|\brated\b/gi, words: "states a rating or a number of reviews" },
  { kind: "eco", pattern: /eco[- ]?friendly|non[- ]?toxic|\bgreen clean|chemical[- ]free|organic (products|cleaning)|pet[- ]safe|kid[- ]safe|child[- ]safe/gi, words: "says the products are eco-friendly or safe" },
  { kind: "other", pattern: /#\s?1\b|number one|award[- ]winning|top[- ]rated|best[- ]rated|voted best|\bcertified\b|most trusted/gi, words: "makes a superlative or certification claim" },
];

const QUOTE = /["“]([^"”]{12,})["”]/g;
const BEFORE_AFTER = /before[- ]and[- ]after|before\s*\/\s*after|before & after/i;

const NUMBER = /\d[\d,]*(\.\d+)?/g;
/** The numbers a text states, as values: "1,200" and "1200" are the same number, and so are "4.80" and "4.8". */
const numbersIn = (text: string): number[] => [...text.matchAll(NUMBER)].map(([n]) => Number(n.replace(/,/g, "")));

/**
 * Whether a confirmed claim covers this phrase: the same kind, and for "other" and quotes, the same words. A phrase
 * with a number needs a claim stating that same number: a confirmed "10 years in business" covers "10 years" but not
 * "30 years", and "4.8 stars" doesn't cover "5 stars". Wording without a number is covered by the kind alone.
 */
function covered(claims: readonly Claim[], kind: ClaimKind | "quote", phrase: string): boolean {
  const lower = phrase.toLowerCase().trim();
  if (kind === "quote") return claims.some((claim) => claim.text.toLowerCase().includes(lower));
  const numbers = numbersIn(phrase);
  const sameNumbers = (claim: Claim) => {
    const confirmed = numbersIn(claim.text);
    return numbers.every((n) => confirmed.includes(n));
  };
  if (kind === "other") return claims.some((claim) => claim.kind === "other" && claim.text.toLowerCase().includes(lower) && sameNumbers(claim));
  return claims.some((claim) => claim.kind === kind && sameNumbers(claim));
}

/**
 * The problems in one piece of text. `generatedMedia` is true when the creative next to it includes generated
 * images or video, which can never show a before-and-after.
 */
export function claimProblems(text: string, claims: readonly Claim[], options: { generatedMedia?: boolean; realPhotos?: boolean } = {}): ClaimProblem[] {
  const out: ClaimProblem[] = [];
  if (!text.trim()) return out;
  // Every phrase needs a confirmed claim: a confirmed "Award-winning" doesn't cover a "#1" later in the same text.
  for (const { kind, pattern, words } of PATTERNS) {
    const seen = new Set<string>();
    for (const [phrase] of text.matchAll(pattern)) {
      if (seen.has(phrase.toLowerCase()) || covered(claims, kind, phrase)) continue;
      seen.add(phrase.toLowerCase());
      out.push({ kind, phrase, words: `"${phrase}" ${words}, which you haven't confirmed in Marketing's Playbook.` });
      // With nothing of this kind confirmed, one phrase stands for the whole kind; otherwise each differing number is named.
      if (kind !== "other" && !claims.some((claim) => claim.kind === kind)) break;
    }
  }
  // And every quote: a real, confirmed review first doesn't let an invented one through after it.
  const quotes = new Set<string>();
  for (const [, quote] of text.matchAll(QUOTE)) {
    if (quotes.has(quote) || covered(claims, "quote", quote)) continue;
    quotes.add(quote);
    out.push({ kind: "quote", phrase: quote.slice(0, 80), words: "This looks like a customer's words. Only a real review, copied word for word and confirmed in Marketing's Playbook, can be quoted." });
  }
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
