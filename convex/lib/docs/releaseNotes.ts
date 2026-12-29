/**
 * The rules for a public release note (./changelog.ts): its categories and areas, the order notes are shown in, what
 * makes one fit to publish, and a fingerprint of its public words.
 *
 * Pure data and pure functions: shared by the changelog page, Help & Support, HQ's Release notes and the local draft
 * command (scripts/release-notes.mjs), so all four agree on what a note is.
 */
import { sha256 } from "../agreements/hash";
import { AGENT_IDS, type AgentId } from "../billing/publicCatalog";
import type { ChangelogEntry } from "./changelog";
import { DOC_AUDIENCES } from "./model";

export const RELEASE_CATEGORIES = ["new", "improved", "fixed", "action_required"] as const;
export type ReleaseCategory = (typeof RELEASE_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<ReleaseCategory, string> = { new: "New", improved: "Improved", fixed: "Fixed", action_required: "Action required" };

/** An agent's own area, or a part of Selestial every company has. */
export const COMMON_AREAS = ["account", "billing", "booking", "clients", "integrations", "messaging", "schedule", "team", "api"] as const;
export const RELEASE_AREAS = [...AGENT_IDS, ...COMMON_AREAS] as const;
export type ReleaseArea = AgentId | (typeof COMMON_AREAS)[number];
export const AREA_LABEL: Record<ReleaseArea, string> = {
  sales: "Sales",
  retention: "Retention",
  recruiter: "Recruiter",
  dispatch: "Dispatch",
  marketing: "Marketing",
  quality: "Quality",
  "customer-care": "Care",
  prospector: "Prospector",
  account: "Account",
  billing: "Billing",
  booking: "Booking",
  clients: "Clients",
  integrations: "Integrations",
  messaging: "Texting and email",
  schedule: "Schedule",
  team: "Team",
  api: "API",
};

export function agentOfArea(area: ReleaseArea | undefined): AgentId | null {
  return (AGENT_IDS as readonly string[]).includes(area ?? "") ? (area as AgentId) : null;
}

/** A real day on the calendar, written YYYY-MM-DD: 2026-02-30 is not one, and neither is 2026-2-3. */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
}

/** Newest ship date first. Notes that shipped on the same day keep the order they are written in, always. */
export function newestFirst<T extends { date: string }>(entries: readonly T[]): T[] {
  return entries
    .map((entry, at) => ({ entry, at }))
    .sort((a, b) => (a.entry.date === b.entry.date ? a.at - b.at : a.entry.date < b.entry.date ? 1 : -1))
    .map((row) => row.entry);
}

const FIELDS: ReadonlySet<string> = new Set(["id", "date", "audience", "title", "body", "links", "category", "area", "who", "steps", "major"]);
const LINK_FIELDS: ReadonlySet<string> = new Set(["label", "href"]);
/** A guide by its id, or a page on one of Selestial's own hosts. Never another site, and never a bare anchor. */
const LINK = /^(doc:[a-z0-9-]+|\/(?!\/)[A-Za-z0-9/_?=&%.#-]*)$/;

/**
 * Words that belong to how Selestial is built or to someone's record, never to a public note. Each is a pattern and
 * what to say about it. Checked in every note's public fields, by the tests and again before HQ approves one.
 */
const PRIVATE_WORDS: readonly { pattern: RegExp; why: string }[] = [
  { pattern: /(^|\s)#\d{2,}\b|\bpull request\b|\bPR\s?\d+/i, why: "a pull request reference" },
  { pattern: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/, why: "what looks like a commit" },
  { pattern: /\bgithub\.com\b|\bconvex\.(cloud|site)\b|\bvercel\.app\b|\blocalhost\b/i, why: "an internal address" },
  { pattern: /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/, why: "a setting's name" },
  { pattern: /\b(convex|src|scripts|tests)\/[\w./-]+/, why: "a file path" },
  { pattern: /\b(sk|pk|rk|whsec|re)_[A-Za-z0-9_]{8,}/, why: "what looks like a key" },
  { pattern: /[^\s@<>]+@(?!selestial\.io\b)[^\s@<>]+\.[a-z]{2,}/i, why: "someone's email address" },
  { pattern: /(^|[^\d])(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/, why: "a phone number" },
  { pattern: /\b(incident|postmortem|stack trace|exception|TypeError|HTTP 5\d\d)\b/i, why: "an internal report's words" },
];

export function privateWordsIn(text: string): string[] {
  return PRIVATE_WORDS.filter(({ pattern }) => pattern.test(text)).map(({ why }) => why);
}

/**
 * Words that say a change isn't for everyone it names yet. Limited releases aren't announced, publicly or by email (the
 * Owner's decision, December 29, 2026). Asked of what HQ is about to approve, not of notes published before then.
 */
const LIMITED = /\b(beta|pilot|early access|limited (release|rollout|availability|access)|(by invitation|invite|invitation)[- ]?only|by invitation|waitlist(ed)?)\b/i;
export const saysLimited = (entry: Pick<ChangelogEntry, "title" | "body" | "who" | "steps">): boolean => LIMITED.test([entry.title, entry.body, entry.who ?? "", ...(entry.steps ?? [])].join("\n"));

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Everything that keeps this note from being published, in plain words. An empty list means none was found. */
export function entryProblems(entry: ChangelogEntry): string[] {
  const problems: string[] = [];
  const extra = Object.keys(entry).filter((key) => !FIELDS.has(key));
  if (extra.length) problems.push(`It carries a field the public changelog doesn't have: ${extra.join(", ")}.`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(entry.id) || entry.id.length > 80) problems.push("Its id must be short, in lower case letters, numbers and hyphens.");
  if (!isCalendarDate(entry.date)) problems.push("Its date must be a real day, written YYYY-MM-DD.");
  if (!(DOC_AUDIENCES as readonly string[]).includes(entry.audience)) problems.push("It must be for people using Selestial or for developers.");
  if (entry.category !== undefined && !(RELEASE_CATEGORIES as readonly string[]).includes(entry.category)) problems.push("Its category isn't one of New, Improved, Fixed or Action required.");
  if (entry.area !== undefined && !(RELEASE_AREAS as readonly string[]).includes(entry.area)) problems.push("Its area isn't one Selestial has.");
  if (!entry.title.trim() || entry.title.length > 90) problems.push("It needs a title of at most 90 characters.");
  if (!entry.body.trim() || words(entry.body) > 90) problems.push("It needs a body of at most 90 words.");
  if (entry.who !== undefined && (!entry.who.trim() || entry.who.length > 160)) problems.push("Who it's for must be at most 160 characters.");
  if (entry.links.length > 3) problems.push("It has more than three links.");
  for (const link of entry.links) {
    if (Object.keys(link).some((key) => !LINK_FIELDS.has(key))) problems.push("A link carries a field the public changelog doesn't have.");
    if (!link.label.trim() || link.label.length > 80) problems.push("A link needs a label of at most 80 characters.");
    if (!LINK.test(link.href)) problems.push(`“${link.href}” isn't a guide or a page on Selestial's own site.`);
  }
  if (entry.steps !== undefined) {
    if (!entry.steps.length || entry.steps.length > 6) problems.push("Its steps must be one to six, or left out.");
    if (entry.steps.some((step) => !step.trim() || words(step) > 35)) problems.push("Each step must be at most 35 words.");
  }
  if (entry.major !== undefined && entry.major !== true) problems.push("A note is marked major, or not at all.");
  if (entry.category === "action_required" && !entry.steps?.length) problems.push("Action required needs its steps written out.");
  if (entry.category === "action_required" && entry.links.length === 0) problems.push("Action required needs a link to the next step.");
  const found = new Set([entry.title, entry.body, entry.who ?? "", ...(entry.steps ?? []), ...entry.links.map((link) => link.label)].flatMap(privateWordsIn));
  for (const why of found) problems.push(`It contains ${why}, which never belongs in a public note.`);
  return problems;
}

/** Every note's problems, and any id used twice, for the tests and HQ. */
export function changelogProblems(entries: readonly ChangelogEntry[]): string[] {
  const problems = entries.flatMap((entry) => entryProblems(entry).map((problem) => `${entry.id}: ${problem}`));
  const seen = new Set<string>();
  for (const { id } of entries) {
    if (seen.has(id)) problems.push(`${id}: this id is used twice.`);
    seen.add(id);
  }
  return problems;
}

/** Only the public fields, in one order: what is published, compared and approved. */
export function publicEntry(entry: ChangelogEntry): ChangelogEntry {
  return {
    id: entry.id,
    date: entry.date,
    audience: entry.audience,
    title: entry.title,
    body: entry.body,
    links: entry.links.map(({ label, href }) => ({ label, href })),
    ...(entry.category ? { category: entry.category } : {}),
    ...(entry.area ? { area: entry.area } : {}),
    ...(entry.who ? { who: entry.who } : {}),
    ...(entry.steps?.length ? { steps: [...entry.steps] } : {}),
    ...(entry.major ? { major: true as const } : {}),
  };
}

/**
 * A fingerprint of a note's public words. HQ approves an exact one, and the changelog page carries it on each note, so
 * "the approved words are live" is checked against the page people open. It says nothing the note doesn't already say.
 */
export function entryRevision(entry: ChangelogEntry): string {
  return sha256(JSON.stringify(publicEntry(entry))).slice(0, 16);
}
