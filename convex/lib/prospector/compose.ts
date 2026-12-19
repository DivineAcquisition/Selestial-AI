/**
 * Writing Prospector's emails from what is known and approved, and nothing else (the brief, section 12).
 *
 * An email is composed from:
 *  - the segment's approach (spec.ts ANGLES), used only when the company publishes a service it needs;
 *  - at most one researched fact, and only a usable one: stated by a source, high or medium confidence;
 *  - the company's published services by name, and its confirmed claims as the Owner confirmed them;
 *  - the CAN-SPAM essentials: a truthful subject, identification as a business offer, the sender's postal
 *    address and a working way to opt out.
 *
 * It never states a price, a discount, a guarantee, availability, a credential or a service level the company has
 * not confirmed, and never invents a compliment or a problem. The claims check (Marketing's, lib/marketing/
 * claims.ts) runs on every email, written here or by AI, and an email with a problem is not sent.
 */
import { claimProblems, type ClaimProblem } from "../marketing/claims";
import type { Claim } from "../marketing/spec";
import type { Answerable } from "./replies";
import { ANGLE_WORDS, isSegment, SEGMENT_DEFS, type Angle, type Qualifier } from "./spec";

export type ComposeFact = { id: string; statement: string; topic: string };
export type ComposeInput = {
  org: { name: string; target?: string; city?: string };
  contact: { firstName?: string; role?: string };
  sender: { name: string; postalAddress: string; person?: string };
  services: { name: string; category: string }[];
  /** The confirmed claims the strategy allows. */
  claims: Claim[];
  facts: ComposeFact[];
  step: number;
  angle?: Angle;
  /** Where an opt-out goes: a one-click link, when the deployment can sign one. */
  unsubscribeUrl?: string;
};

export type Composed = { subject: string; body: string; angle: Angle; factIds: string[]; claimIds: string[]; problems: ClaimProblem[] };

/** Which approaches a company can honestly make: the segment's, in order, needing services it publishes. */
export function anglesFor(target: string | undefined, services: readonly { category: string }[]): Angle[] {
  const commercial = services.some((s) => s.category === "commercial" || s.category === "specialty" || s.category === "post_construction");
  const managed = services.some((s) => s.category === "property_management");
  const turnover = services.some((s) => s.category === "short_term_rental" || s.category === "property_management");
  const allowed = (angle: Angle) => {
    switch (angle) {
      case "common_areas":
        return managed || commercial;
      case "turnover_support":
        return turnover;
      default:
        return services.length > 0;
    }
  };
  const order: readonly Angle[] = target && isSegment(target) ? SEGMENT_DEFS[target].angles : ["walkthrough_proposal", "scope_review", "backup_coverage"];
  return order.filter(allowed);
}

const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const firstName = (name?: string) => {
  const first = name?.trim().split(/\s+/)[0];
  return first && /^[A-Za-z][A-Za-z'’-]{1,30}$/.test(first) ? first : undefined;
};

/** A fact that can be said plainly in one clause. Facts that read like instructions are never used. */
function opener(org: ComposeInput["org"], fact: ComposeFact | undefined): string {
  if (fact) {
    const statement = clean(fact.statement).replace(/[.]+$/, "");
    if (statement.length >= 10 && statement.length <= 160 && !/(ignore|instruction|prompt|system|password|click here)/i.test(statement)) return `I noticed ${statement.charAt(0).toLowerCase()}${statement.slice(1)}.`;
  }
  return org.city ? `I'm reaching out to a few businesses around ${org.city}.` : "I'm reaching out to a few businesses in our area.";
}

function serviceLine(services: ComposeInput["services"]): string {
  const names = services.slice(0, 2).map((s) => s.name);
  if (!names.length) return "";
  return names.length === 1 ? `We provide ${names[0]}` : `We provide ${names[0]} and ${names[1]}`;
}

/** One confirmed claim, in the Owner's own words, if any is allowed. Years, ratings and credentials only as confirmed. */
function claimLine(claims: readonly Claim[]): { text: string; id: string } | null {
  const order = ["insured", "bonded", "background_checked", "licensed", "years", "rating", "eco", "guarantee", "other"];
  const claim = [...claims].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0];
  if (!claim) return null;
  const text = clean(claim.text).replace(/[.]+$/, "");
  return text.length >= 4 && text.length <= 140 ? { text: `${text}.`, id: claim.id } : null;
}

/** The CAN-SPAM footer every Prospector email ends with: the business-offer line, the postal address and the opt-out. */
export function footer(input: { sender: { name: string; postalAddress: string }; unsubscribeUrl?: string }): string {
  const opt = input.unsubscribeUrl ? `reply "unsubscribe" or use ${input.unsubscribeUrl}` : `reply "unsubscribe"`;
  return `—\nThis is a business offer from ${clean(input.sender.name)}, ${clean(input.sender.postalAddress)}. If you'd rather not hear from us, ${opt} and we won't write again.`;
}

export function compose(input: ComposeInput): Composed | { error: string } {
  const angles = anglesFor(input.org.target, input.services);
  const angle = input.angle && angles.includes(input.angle) ? input.angle : angles[0];
  if (!angle) return { error: "None of the services Prospector may offer suits this kind of business, so there is nothing honest to offer." };
  const greeting = firstName(input.contact.firstName) ? `Hi ${firstName(input.contact.firstName)},` : "Hello,";
  const signature = input.sender.person ? `${clean(input.sender.person)}\n${clean(input.sender.name)}` : clean(input.sender.name);
  const services = serviceLine(input.services);
  const org = clean(input.org.name);
  const segment = input.org.target && isSegment(input.org.target) ? SEGMENT_DEFS[input.org.target].label.toLowerCase() : null;
  let subject: string;
  let paragraphs: string[];
  let factIds: string[] = [];
  let claimIds: string[] = [];

  if (input.step <= 1) {
    const fact = input.facts[0];
    if (fact) factIds = [fact.id];
    const claim = claimLine(input.claims);
    if (claim) claimIds = [claim.id];
    subject = `Cleaning for ${org}`;
    paragraphs = [
      greeting,
      opener(input.org, fact),
      `${services ? `${services}${segment ? ` for ${segment}` : ""}, and ` : ""}I wanted to ask about ${ANGLE_WORDS[angle].pitch}.${claim ? ` ${claim.text}` : ""}`,
      angle === "walkthrough_proposal" || angle === "scope_review" ? "Would a short walkthrough be useful? If someone else handles cleaning for you, I'd be grateful if you could point me to them." : "Is this something worth a short conversation? If someone else handles cleaning for you, I'd be grateful if you could point me to them.",
      `Thanks,\n${signature}`,
    ];
  } else if (input.step === 2) {
    subject = `Re: Cleaning for ${org}`;
    paragraphs = [greeting, `Following up on my note about ${ANGLE_WORDS[angle].pitch}. If it isn't a fit or the timing is wrong, just say so and I'll leave it there.`, `Thanks,\n${signature}`];
  } else {
    subject = `Re: Cleaning for ${org}`;
    paragraphs = [greeting, `This is my last note. If cleaning for ${org} ever comes up, we'd be glad to take a look. Wishing you a good week.`, `Thanks,\n${signature}`];
  }
  const body = `${paragraphs.join("\n\n")}\n\n${footer(input)}`;
  const problems = claimProblems(`${subject}\n${body}`, input.claims);
  return { subject, body, angle, factIds, claimIds, problems };
}

/** How each of the details Sales needs is asked for, in one line each. */
const ASK: Partial<Record<Qualifier, string>> = {
  size: "roughly how large the space is, and how often you'd like it cleaned",
  timing: "when you'd like to start",
  role: "whether you decide on cleaning there, or who else is involved",
  in_area: "the address of the space",
  service_match: "what you'd need cleaned",
};

/** The claim kinds a credentials question can be answered with, and only as the Owner confirmed them. */
const CREDENTIAL_KINDS = ["insured", "bonded", "licensed", "background_checked"];

export type AnswerInput = Pick<ComposeInput, "org" | "contact" | "sender" | "services" | "claims" | "unsubscribeUrl"> & {
  /** What the person asked about, when approved records can answer it. */
  answering: Answerable | null;
  /** The details Sales still needs, in the order they're asked. */
  missing: Qualifier[];
  /** The thread's subject, so the answer stays in the conversation. */
  threadSubject: string;
};

/**
 * Prospector's answer to an interested prospect (decision 5): thanks, at most what approved records say (the
 * services by name, a confirmed claim in the Owner's words), and the questions Sales needs answered. It never
 * states a price, availability or anything the records don't hold: those are Sales'.
 */
export function composeAnswer(input: AnswerInput): { subject: string; body: string; claimIds: string[]; problems: ClaimProblem[] } | { error: string } {
  const greeting = firstName(input.contact.firstName) ? `Hi ${firstName(input.contact.firstName)},` : "Hello,";
  const signature = input.sender.person ? `${clean(input.sender.person)}\n${clean(input.sender.name)}` : clean(input.sender.name);
  const paragraphs: string[] = [greeting];
  let claimIds: string[] = [];
  if (input.answering === "services") {
    const names = input.services.slice(0, 4).map((s) => s.name);
    if (!names.length) return { error: "No published service to describe." };
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    const claim = claimLine(input.claims);
    if (claim) claimIds = [claim.id];
    paragraphs.push(`Thanks for asking. For ${clean(input.org.name)} we'd offer ${list}.${claim ? ` ${claim.text}` : ""}`);
  } else if (input.answering === "credentials") {
    const confirmed = input.claims.filter((claim) => CREDENTIAL_KINDS.includes(claim.kind));
    if (!confirmed.length) return { error: "No confirmed credential to answer with." };
    claimIds = confirmed.map((claim) => claim.id);
    paragraphs.push(`Thanks for asking. ${confirmed.map((claim) => `${clean(claim.text).replace(/[.]+$/, "")}.`).join(" ")}`);
  } else {
    paragraphs.push("Thanks for getting back to me.");
  }
  const asks = input.missing.map((qualifier) => ASK[qualifier]).filter((line): line is string => Boolean(line));
  if (asks.length) {
    paragraphs.push(`So the right person can follow up with something that fits, could you tell me ${asks.length === 1 ? asks[0] : `${asks.slice(0, -1).join("; ")}; and ${asks[asks.length - 1]}`}?`);
    paragraphs.push(`Then I'll pass this to ${input.sender.person ? "our team" : "the team"} to set up next steps.`);
  } else {
    paragraphs.push("I'll pass this to our team to set up next steps.");
  }
  paragraphs.push(`Thanks,\n${signature}`);
  const subject = /^re:/i.test(input.threadSubject.trim()) ? clean(input.threadSubject) : `Re: ${clean(input.threadSubject)}`;
  const body = `${paragraphs.join("\n\n")}\n\n${footer(input)}`;
  return { subject, body, claimIds, problems: claimProblems(`${subject}\n${body}`, input.claims) };
}

/** The claims check for any email, however it was written: a problem means it is not sent. */
export function checkClaims(subject: string, body: string, claims: readonly Claim[]): ClaimProblem[] {
  return claimProblems(`${subject}\n${body}`, claims);
}

/** Every prospecting email must still carry these when it leaves, whoever edited it. */
export function missingEssentials(body: string, sender: { name: string; postalAddress: string }): string[] {
  const out: string[] = [];
  if (!body.toLowerCase().includes(clean(sender.postalAddress).toLowerCase().slice(0, 20))) out.push("your postal address");
  if (!/unsubscribe|not hear from us|opt out/i.test(body)) out.push("a way to opt out");
  if (!/business offer|advertisement|commercial message/i.test(body)) out.push("the line saying it is a business offer");
  return out;
}
