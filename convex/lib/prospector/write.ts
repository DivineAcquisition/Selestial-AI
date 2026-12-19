/**
 * Writing a campaign's emails as parts (docs/prospector/05-campaigns.md §5).
 *
 * A writer, by rules or (once its rate is approved) by a model, produces four written parts and nothing else:
 *
 *   subject · opening · offer · closing
 *
 * Everything else is rendered here from records, every time: the greeting (the recipient's first name only when it
 * reads as a name), the link lines (first-party URLs made for this thread, never written by a writer), the signature
 * (the authorized sender), and the footer (the business-offer line, the verified postal address and the opt-out).
 * Parts are checked by `validateParts` whoever wrote them, after an Owner's edit too: no links, addresses, phone
 * numbers, prices, discounts or guarantees; no fake familiarity, invented problems or placeholders; nothing the
 * Owner's guidance says not to mention; and the claims check against the claims the Owner confirmed.
 *
 * Website text and provider data reach a draft only as stored facts with a source; a fact that reads like an
 * instruction is never used. With no business-specific fact the opening is general, and the draft says it needs a
 * person to read it (`needsReview`): such an email is never sent without approval (lib/prospector/outreach.ts).
 */
import type { Claim } from "../marketing/spec";
import { checkClaims, footer } from "./compose";
import { ANGLE_WORDS, isSegment, SEGMENT_DEFS, type Angle, type CampaignAsk } from "./spec";

export type Parts = { subject: string; opening: string; offer: string; closing: string };
export type WriteFact = { id: string; statement: string; topic: string; retrievedAt?: number; source?: string };
export type WriteInput = {
  org: { name: string; target?: string; city?: string };
  services: { name: string; category: string }[];
  claims: Claim[];
  facts: WriteFact[];
  ask: CampaignAsk;
  guidance: string;
  angle?: Angle;
  /** Which of the rules writer's wordings to use; regenerating moves to the next. */
  variant?: number;
};
export type Written = { parts: Parts; angle: Angle; factIds: string[]; claimIds: string[]; reason: string; needsReview?: string };

/** How a link line reads. "request": the walkthrough page takes a request because no walkthrough hours are set. */
export type Links = { walkthrough?: { url: string; mode: "book" | "request" }; quote?: string };

const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const sentence = (text: string) => {
  const t = clean(text).replace(/[.!?]+$/, "");
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}.` : "";
};
export const firstNameOf = (name?: string) => {
  const first = name?.trim().split(/\s+/)[0];
  return first && /^[A-Za-z][A-Za-z'’-]{1,30}$/.test(first) ? first : undefined;
};

/** A fact usable as an opening: plain, short, and nothing that reads like an instruction. */
function usableFact(fact: WriteFact | undefined): string | null {
  if (!fact) return null;
  const statement = clean(fact.statement).replace(/[.]+$/, "");
  if (statement.length < 10 || statement.length > 160) return null;
  if (/(ignore|instruction|prompt|system|password|click here|https?:|www\.)/i.test(statement)) return null;
  return statement;
}

/** "Don't mention discounts" → ["discounts"]. What the Owner said not to mention, for the check. */
export function avoidList(guidance: string): string[] {
  const out: string[] = [];
  for (const match of guidance.matchAll(/\b(?:don['’]?t|do not|never|avoid|no)\s+(?:mention(?:ing)?|talk(?:ing)? about|say(?:ing)?|bring(?:ing)? up)?\s*([a-z][a-z \-]{2,40}?)(?:[.,;!]|$)/gi)) {
    const words = match[1].trim().toLowerCase().replace(/^(the|any|our|a|an)\s+/, "");
    if (words.length >= 3) out.push(words.replace(/s$/, ""));
  }
  return [...new Set(out)].slice(0, 8);
}

/** The services to lead with: those the Owner's guidance names first, then the rest, as published. */
function leadServices(services: WriteInput["services"], guidance: string): WriteInput["services"] {
  const words = guidance.toLowerCase();
  const named = services.filter((s) => s.name.toLowerCase().split(/\s+/).some((w) => w.length > 3 && words.includes(w)));
  return [...named, ...services.filter((s) => !named.includes(s))];
}

const CLOSINGS: Record<CampaignAsk, string[]> = {
  walkthrough: ["Would it help to walk through the space together and see what you'd like covered each week?", "Would a short walkthrough be useful, so anything we suggest fits how the space is used?"],
  quote: ["Would a written estimate be useful, so you have something concrete to compare?", "Would it help to have a written estimate, based on the size of the space and how often you'd want cleaning?"],
  both: ["Would it help to walk through the space together and see what you'd like covered each week?", "Would a short walkthrough be useful, so anything we suggest fits how the space is used?"],
};

/**
 * The rules writer: the existing composer's honest material (one usable fact, the published services by name, at
 * most one confirmed claim, the segment's approach), arranged as parts. It never states a price, availability or
 * anything the records don't hold.
 */
export function rulesParts(input: WriteInput): Written | { error: string } {
  const services = leadServices(input.services, input.guidance);
  if (!services.length) return { error: "None of the services Prospector may offer suits this kind of business, so there is nothing honest to offer." };
  const variant = Math.abs(input.variant ?? 0);
  const org = clean(input.org.name);
  const city = input.org.city ? clean(input.org.city) : null;
  const segment = input.org.target && isSegment(input.org.target) ? SEGMENT_DEFS[input.org.target] : null;
  const angle: Angle = input.angle ?? segment?.angles[0] ?? "walkthrough_proposal";

  // Facts in the order research found them; a regenerate moves to the next usable one.
  const usable = input.facts.map((fact) => ({ fact, text: usableFact(fact) })).filter((row): row is { fact: WriteFact; text: string } => row.text !== null);
  const chosen = usable.length ? usable[variant % usable.length] : null;
  const opening = chosen
    ? sentence(`I saw that ${chosen.text.charAt(0).toLowerCase()}${chosen.text.slice(1)}`)
    : city
      ? `I'm getting in touch with a few ${segment ? segment.label.toLowerCase() : "businesses"} around ${city}.`
      : `I'm getting in touch with a few ${segment ? segment.label.toLowerCase() : "businesses"} in our area.`;

  const names = services.slice(0, 2).map((s) => s.name);
  const claim = [...input.claims].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))[0];
  const claimText = claim && clean(claim.text).length >= 4 && clean(claim.text).length <= 140 ? sentence(claim.text) : "";
  const offer = `We provide ${names.length === 1 ? names[0] : `${names[0]} and ${names[1]}`}${city ? ` in ${city}` : ""}${segment ? ` for ${segment.label.toLowerCase()}` : ""}.${claimText ? ` ${claimText}` : ""}`;
  const closing = CLOSINGS[input.ask][variant % CLOSINGS[input.ask].length];
  const lead = names[0].length <= 40 ? names[0] : "Cleaning";
  const subject = clean(`${lead} for ${org}`).slice(0, 90);
  const reason = chosen
    ? `Opens with one researched fact (${chosen.fact.source ?? "research"}${chosen.fact.retrievedAt ? `, ${new Date(chosen.fact.retrievedAt).toISOString().slice(0, 10)}` : ""}) and offers ${names.join(" and ")}, which you publish. ${ANGLE_WORDS[angle].label} suits ${segment ? segment.label.toLowerCase() : "this business"}.`
    : `No business-specific fact was found, so the opening is general. It offers ${names.join(" and ")}, which you publish.`;
  return {
    parts: { subject, opening, offer, closing },
    angle,
    factIds: chosen ? [chosen.fact.id] : [],
    claimIds: claimText && claim ? [claim.id] : [],
    reason,
    ...(chosen ? {} : { needsReview: "No business-specific detail was found, so this email opens generally. Read it before it goes." }),
  };
}
const ORDER = ["insured", "bonded", "background_checked", "licensed", "years", "rating", "eco", "guarantee", "other"];

const LIMITS: Record<keyof Parts, number> = { subject: 90, opening: 320, offer: 320, closing: 240 };
const BANNED: { pattern: RegExp; words: string }[] = [
  { pattern: /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|us)\b/i, words: "contains a web address; links are added for you" },
  { pattern: /[\w.+-]+@[\w-]+\.[\w.]+/, words: "contains an email address" },
  { pattern: /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/, words: "contains a phone number" },
  { pattern: /\$\s?\d|\b\d+\s?%|\bper (hour|visit|sq)|\bdiscount|\bcoupon|\bpromo(tion)?\b|\bfree (estimate|clean|month|trial)|\bcheapest|\blowest price|\bbest price|\bsave you\b|\bsavings?\b/i, words: "mentions a price, discount or saving" },
  { pattern: /as (we )?(discussed|promised|agreed)|great (speaking|talking|meeting)|following up on our (call|conversation|meeting)|per our conversation|you (requested|asked for)|thanks for your interest/i, words: "implies a conversation that never happened" },
  { pattern: /\bstruggling\b|\bfrustrat|\bunhappy with\b|\bdisappointed\b|\bfed up\b|\bdirty\b|\bfilthy\b/i, words: "assumes a problem nobody mentioned" },
  { pattern: /\{\{|\}\}|\[[A-Za-z _]+\]|<[A-Za-z_]+>|\bTODO\b|lorem ipsum|\bINSERT\b/i, words: "contains a placeholder" },
];

/** What is wrong with written parts, whoever wrote them. An empty list means they may be used. */
export function validateParts(parts: Parts, input: { claims: readonly Claim[]; guidance: string; step?: number }): string[] {
  const out: string[] = [];
  for (const key of ["subject", "opening", "offer", "closing"] as const) {
    const value = parts[key];
    if (!value.trim()) out.push(`The ${key} is empty.`);
    if (value.length > LIMITS[key]) out.push(`Keep the ${key} to ${LIMITS[key]} characters or fewer.`);
    for (const { pattern, words } of BANNED) if (pattern.test(value)) out.push(`The ${key} ${words}.`);
  }
  if (/[\r\n]/.test(parts.subject)) out.push("Keep the subject to one line.");
  if ((input.step ?? 1) <= 1 && /^\s*(re|fwd?)\s*:/i.test(parts.subject)) out.push("A first email's subject can't start with Re: or Fwd:, which would suggest an earlier conversation.");
  const text = `${parts.opening} ${parts.offer} ${parts.closing}`.toLowerCase();
  for (const avoid of avoidList(input.guidance)) if (text.includes(avoid) || parts.subject.toLowerCase().includes(avoid)) out.push(`Your guidance says not to mention "${avoid}".`);
  for (const problem of checkClaims(parts.subject, `${parts.opening}\n${parts.offer}\n${parts.closing}`, [...input.claims])) out.push(problem.words);
  return [...new Set(out)];
}

/** The link lines, as plain text with full first-party URLs. "Both": one prominent line and a quieter alternative. */
export function linkLines(ask: CampaignAsk, links: Links): string[] {
  const walk = links.walkthrough ? `${links.walkthrough.mode === "book" ? "Schedule a walkthrough" : "Request a walkthrough"}: ${links.walkthrough.url}` : null;
  if (ask === "walkthrough") return walk ? [walk] : [];
  if (ask === "quote") return links.quote ? [`Request a quote: ${links.quote}`] : [];
  return [walk, links.quote ? `Prefer a written estimate? Request a quote: ${links.quote}` : null].filter((line): line is string => line !== null);
}

export type RenderInput = {
  parts: Parts;
  firstName?: string;
  ask: CampaignAsk;
  links: Links;
  sender: { name: string; postalAddress: string; person?: string };
  unsubscribeUrl?: string;
};

/** The whole email body, rendered from parts and records. */
export function renderEmail(input: RenderInput): { subject: string; body: string } {
  const first = firstNameOf(input.firstName);
  const signature = input.sender.person ? `${clean(input.sender.person)}\n${clean(input.sender.name)}` : clean(input.sender.name);
  const lines = linkLines(input.ask, input.links);
  const paragraphs = [first ? `Hi ${first},` : "Hello,", `${clean(input.parts.opening)} ${clean(input.parts.offer)}`, clean(input.parts.closing), ...(lines.length ? [lines.join("\n")] : []), signature];
  const body = `${paragraphs.join("\n\n")}\n\n${footer({ sender: input.sender, unsubscribeUrl: input.unsubscribeUrl })}`;
  return { subject: clean(input.parts.subject), body };
}

/** Words before the footer, the way a reader counts them (links count as one word each). */
export function wordCount(body: string): number {
  const before = body.split("\n—\n")[0] ?? body;
  return before.split(/\s+/).filter(Boolean).length;
}

/**
 * A follow-up's parts: each adds one useful detail and never repeats the pitch. The second offers the other way to
 * answer (a written estimate, or a walkthrough); the last leaves the door open. No new claims or facts.
 */
export function followUpParts(input: { org: string; ask: CampaignAsk; step: number; subject: string }): Pick<Parts, "opening" | "closing"> & { subject: string } {
  const org = clean(input.org);
  const subject = /^re:/i.test(input.subject) ? input.subject : `Re: ${input.subject}`;
  if (input.step === 2) {
    const opening =
      input.ask === "quote"
        ? `Following up in case a written estimate for ${org} would help. It takes a couple of minutes to ask for, and nothing is booked until you say so.`
        : input.ask === "walkthrough"
          ? `Following up on my note. A walkthrough usually takes under an hour, and you choose a time that suits you.`
          : `Following up on my note. If a written estimate is easier than a visit, you can ask for one instead.`;
    return { subject, opening, closing: "If it isn't a fit or the timing is wrong, just say so and I'll leave it there." };
  }
  return { subject, opening: `This is my last note. If cleaning for ${org} comes up later, the links below stay open for a while, or you can simply reply.`, closing: "Wishing you a good week." };
}

/** A follow-up's body, rendered like a first email: greeting, the follow-up's words, the same links, signature, footer. */
export function renderFollowUp(input: Omit<RenderInput, "parts"> & { org: string; step: number; subject: string }): { subject: string; body: string } {
  const parts = followUpParts({ org: input.org, ask: input.ask, step: input.step, subject: input.subject });
  const first = firstNameOf(input.firstName);
  const signature = input.sender.person ? `${clean(input.sender.person)}\n${clean(input.sender.name)}` : clean(input.sender.name);
  const lines = linkLines(input.ask, input.links);
  const paragraphs = [first ? `Hi ${first},` : "Hello,", parts.opening, ...(lines.length ? [lines.join("\n")] : []), parts.closing, `Thanks,\n${signature}`];
  return { subject: parts.subject, body: `${paragraphs.join("\n\n")}\n\n${footer({ sender: input.sender, unsubscribeUrl: input.unsubscribeUrl })}` };
}
