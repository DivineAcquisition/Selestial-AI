/**
 * Who to write to, and whether Prospector may (the brief, section 10). Five separate steps, each recorded:
 *
 *  1. identify the business (an organization, with its locations);
 *  2. identify the role that buys cleaning there (spec.ts SEGMENT_DEFS roles), from a title a source stated;
 *  3. find an address: published by the business, provided in an uploaded list, found by a provider, or built from
 *     the domain's pattern, and recorded as which;
 *  4. verify it, and keep the answer with its date;
 *  5. decide eligibility, immediately before each send as well.
 *
 * A verification result is not permission, proof of buying authority or a promise of delivery. A pattern address is
 * never presented as confirmed: it needs a "valid" answer to be written to at all.
 */
import type { Doc } from "../../_generated/dataModel";
import type { FoundPerson } from "./providers/types";
import { isSegment, SEGMENT_DEFS, UNKNOWN_RECHECK_DAYS, VERIFICATION_TTL_DAYS, type EmailOrigin, type Role, type Verification } from "./spec";

const DAY = 24 * 60 * 60 * 1000;

const TITLE_ROLES: { role: Role; pattern: RegExp }[] = [
  { role: "facilities_manager", pattern: /facilit|building (manager|services|operations)|maintenance (director|manager)|plant manager/i },
  { role: "property_manager", pattern: /property manag|portfolio manag|asset manag/i },
  { role: "community_manager", pattern: /community manag|leasing manag|resident/i },
  { role: "regional_manager", pattern: /regional|district|area manag|multi-?site|vp of operations/i },
  { role: "office_manager", pattern: /office manag|office administrator|practice manag|administrative manag|executive assistant/i },
  { role: "general_manager", pattern: /general manag|\bgm\b|store manag|club manag|studio manag|restaurant manag|hotel manag/i },
  { role: "operations_manager", pattern: /operations|\bcoo\b|director of ops/i },
  { role: "purchasing", pattern: /purchas|procure|buyer|vendor manag|sourcing/i },
  { role: "owner_operator", pattern: /\bowner\b|founder|proprietor|president|\bceo\b|principal|managing (partner|member)/i },
];

/** The role a title states, or "other". Inferred, not confirmed: the person's own words in a reply confirm it. */
export function roleFromTitle(title: string | undefined): Role {
  if (!title) return "other";
  return TITLE_ROLES.find((row) => row.pattern.test(title))?.role ?? "other";
}

/**
 * A person's first and last name from how a list wrote it ("Pat Lee", "Lee, Pat", "Dr. Pat J. Lee"), for looking
 * their address up by name. Null when it isn't two names: a single word or a job title is never searched for.
 */
/** Words that name a desk or a team, not a person: "Front Desk", "Office Manager", "Accounts Payable". */
const NOT_A_NAME = /^(front|desk|office|manager|management|team|staff|info|sales|reception|receptionist|accounts?|payable|facilities|facility|admin|administration|billing|support|department|dept|hr|operations|ops|general|contact|owner|leasing|maintenance|services?|customer|purchasing|director)$/i;

export function splitName(full: string | undefined): { firstName: string; lastName: string } | null {
  // A name with digits, an address or a slash in it is a mailbox or a desk, not a person.
  if (!full || /[\d@/]/.test(full)) return null;
  let text = full.replace(/\s+/g, " ").trim();
  const comma = text.match(/^([^,]+),\s*(.+)$/);
  if (comma) text = `${comma[2]} ${comma[1]}`;
  const words = text
    .split(" ")
    .map((word) => word.replace(/^[^\p{L}]+|[^\p{L}'-]+$/gu, ""))
    .filter((word) => word && !/^(mr|mrs|ms|miss|dr|prof|jr|sr|ii|iii|iv)$/i.test(word));
  if (words.length < 2 || words.some((word) => !/^\p{L}[\p{L}'-]*$/u.test(word) || NOT_A_NAME.test(word))) return null;
  return { firstName: words[0]!, lastName: words[words.length - 1]! };
}

/** The roles to look for, in order: the strategy's, or the segment's own. */
export function rolesFor(target: string | undefined, preferred: readonly Role[]): Role[] {
  if (preferred.length) return [...preferred];
  if (target && isSegment(target)) return [...SEGMENT_DEFS[target].roles];
  return ["facilities_manager", "office_manager", "operations_manager", "general_manager", "owner_operator"];
}

/** Titles to ask a provider for, from the roles. */
export function titlesFor(roles: readonly Role[]): string[] {
  const words: Record<Role, string[]> = {
    facilities_manager: ["facilities manager", "facilities director"],
    property_manager: ["property manager"],
    community_manager: ["community manager"],
    regional_manager: ["regional manager", "district manager"],
    office_manager: ["office manager", "practice manager"],
    general_manager: ["general manager"],
    operations_manager: ["operations manager", "director of operations"],
    owner_operator: ["owner", "president"],
    purchasing: ["purchasing manager", "procurement manager"],
    other: [],
  };
  return [...new Set(roles.flatMap((role) => words[role]))];
}

/** The best person among those a source found: the first preferred role, then a found address over a pattern, then confidence. */
export function choosePerson(people: readonly FoundPerson[], roles: readonly Role[]): (FoundPerson & { role: Role }) | null {
  const ranked = people
    .map((person) => ({ ...person, role: roleFromTitle(person.position) }))
    .filter((person) => person.role !== "other" || roles.length === 0)
    .sort((a, b) => {
      const ra = roles.indexOf(a.role);
      const rb = roles.indexOf(b.role);
      const ia = ra === -1 ? roles.length : ra;
      const ib = rb === -1 ? roles.length : rb;
      if (ia !== ib) return ia - ib;
      if (a.provenance !== b.provenance) return a.provenance === "found" ? -1 : 1;
      return (b.confidence ?? 0) - (a.confidence ?? 0);
    });
  return ranked[0] ?? null;
}

export function originOf(person: Pick<FoundPerson, "provenance">): EmailOrigin {
  return person.provenance === "found" ? "provider_found" : "pattern";
}

/** A provider's verification word, mapped. Webmail is a real mailbox; disposable is never written to. */
export function mapVerification(status: string): Verification {
  switch (status) {
    case "valid":
    case "verified":
    case "webmail":
      return "valid";
    case "invalid":
    case "disposable":
    case "undeliverable":
      return "invalid";
    case "accept_all":
      return "accept_all";
    default:
      return "unknown";
  }
}

/** The verification as it stands now: a "valid" older than the TTL is stale and must be checked again. */
export function currentVerification(contact: Pick<Doc<"prospectorContacts">, "verification">, now: number): Verification | null {
  const v = contact.verification;
  if (!v) return null;
  if (v.result === "valid" || v.result === "accept_all") return now - v.checkedAt > VERIFICATION_TTL_DAYS * DAY ? "stale" : v.result;
  return v.result;
}

/** Whether an address should be (re)verified now, and whether that would be a paid check. */
export function needsVerification(contact: Pick<Doc<"prospectorContacts">, "email" | "verification">, now: number): boolean {
  if (!contact.email) return false;
  const current = currentVerification(contact, now);
  if (current === null || current === "stale") return true;
  // An unknown answer is asked again once, a week later; after that it stays unknown and is not written to.
  if (current === "unknown") return !contact.verification!.rechecked && now - contact.verification!.checkedAt > UNKNOWN_RECHECK_DAYS * DAY;
  return false;
}

export type Eligibility = { ok: boolean; reason: string };

/**
 * Whether this contact may receive outreach now, from what is recorded. The send path re-decides this, with the
 * company's suppressions and exclusions, immediately before each email.
 */
export function eligibility(contact: Pick<Doc<"prospectorContacts">, "email" | "emailOrigin" | "verification" | "state">, now: number): Eligibility {
  if (!contact.email) return { ok: false, reason: "No email address yet." };
  if (contact.state === "opted_out" || contact.state === "do_not_contact") return { ok: false, reason: "Asked not to be contacted." };
  if (contact.state === "bounced") return { ok: false, reason: "An earlier email to this address bounced." };
  const current = currentVerification(contact, now);
  switch (current) {
    case null:
      return { ok: false, reason: "Not verified yet." };
    case "invalid":
      return { ok: false, reason: "The address is invalid." };
    case "unknown":
      return { ok: false, reason: "The address couldn't be checked, so Prospector doesn't write to it." };
    case "stale":
      return { ok: false, reason: `Verified more than ${VERIFICATION_TTL_DAYS} days ago, so Prospector doesn't write to it until it is checked again.` };
    case "accept_all":
      // An accept-all domain says yes to every address, so only an address someone stated may be used.
      return contact.emailOrigin === "published" || contact.emailOrigin === "provided" || contact.emailOrigin === "provider_found"
        ? { ok: true, reason: "The domain accepts every address; this one was published or provided, so it is used." }
        : { ok: false, reason: "The domain accepts every address and this one was only guessed from a pattern, so it isn't used." };
    case "valid":
      return { ok: true, reason: contact.emailOrigin === "pattern" ? "Built from the domain's pattern and verified." : "Verified." };
  }
}
