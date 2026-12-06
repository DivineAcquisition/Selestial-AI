/**
 * Growth triage (docs/growth/00-architecture.md, "Triage"). Pure. Four separate readings, each with the reasons it
 * rests on, so a person can see why:
 *
 *   fit          commercial fit for the full-platform subscription (team size, the qualification tier)
 *   need         operational need (a stated bottleneck or priorities)
 *   complexity   implementation complexity (current software, integrations, migration needs, team size)
 *   readiness    readiness to start (timeline, decision-maker)
 *
 * Anything not known stays "unknown" and is listed as missing. Nothing is guessed, and the readings never block a
 * booking or a sale. The recommended focus orders the first conversation; the offer is always the full platform, and
 * a hiring-led prospect is never steered to the Recruiter-only plan by this.
 */
import type { Category } from "../prospects/scoring";

export const TRIAGE_VERSION = "growth-triage.v1";

export type Level = "high" | "medium" | "low" | "unknown";
export type Reading = { level: Level; reasons: string[] };
export type Profile = {
  currentSoftware?: string;
  teamSize?: number;
  services?: string[];
  bottleneck?: string;
  decisionMaker?: "yes" | "shared" | "no";
  timeline?: "now" | "30_days" | "quarter" | "later";
  integrations?: string[];
  migrationNeeds?: string;
  priorities?: string[];
};
export type Triage = { fit: Reading; need: Reading; complexity: Reading; readiness: Reading; focus: string | null; missing: string[]; version: string; at: number };

export const PROFILE_FIELDS: { key: keyof Profile; label: string }[] = [
  { key: "currentSoftware", label: "Current software" },
  { key: "teamSize", label: "Team size" },
  { key: "services", label: "Services" },
  { key: "bottleneck", label: "Primary bottleneck" },
  { key: "decisionMaker", label: "Decision-maker" },
  { key: "timeline", label: "Intended timeline" },
  { key: "integrations", label: "Required integrations" },
  { key: "migrationNeeds", label: "Migration needs" },
];

/** Platforms Selestial has an import path or connector for today (docs/migration/00-migration.md). */
const KNOWN_PLATFORMS = /jobber|housecall|launch27|zenmaid|maidcentral|bookingkoala|square|quickbooks|highlevel|ghl|spreadsheet|excel|google sheets|paper|none/i;
const SIMPLE_PLATFORMS = /spreadsheet|excel|google sheets|paper|none|nothing|pen/i;

const FOCUS: { match: RegExp; focus: string }[] = [
  { match: /lead|follow.?up|quote|inquir|sales|booking/i, focus: "Sales agent: lead follow-up and quotes" },
  { match: /recruit|hiring|hire|applicant|staff(ing)? shortage/i, focus: "Recruiter agent: hiring pipeline, within the full platform" },
  { match: /schedul|dispatch|coverage|call.?out|assign/i, focus: "Dispatch agent: scheduling and coverage" },
  { match: /quality|re-?clean|inspection|checklist|complain/i, focus: "Quality agent: inspections, complaints and re-cleans" },
  { match: /message|support|customer service|reschedul/i, focus: "Care agent: customer messages" },
  { match: /repeat|retention|churn|recurring|review/i, focus: "Retention agent: repeat bookings" },
];

const TIME_DRAIN_FOCUS: Record<string, string> = {
  lead_follow_up: "Sales agent: lead follow-up and quotes",
  recruiting: "Recruiter agent: hiring pipeline, within the full platform",
  scheduling: "Dispatch agent: scheduling and coverage",
  customer_messages: "Care agent: customer messages",
  repeat_bookings: "Retention agent: repeat bookings",
};

export function triage(profile: Profile, qualification: { category: Category | null; timeDrain: string | null } | null, at: number): Triage {
  const missing = PROFILE_FIELDS.filter(({ key }) => {
    const value = profile[key];
    return value === undefined || value === null || (Array.isArray(value) && value.length === 0) || value === "";
  }).map((f) => f.label);

  // Fit
  const fitReasons: string[] = [];
  let fit: Level = "unknown";
  if (profile.teamSize !== undefined) {
    fit = profile.teamSize >= 4 ? "high" : profile.teamSize >= 2 ? "medium" : "low";
    fitReasons.push(`${profile.teamSize} on the team`);
  }
  if (qualification?.category) {
    const fromTier: Level = qualification.category === "strong" ? "high" : qualification.category === "potential" ? "medium" : "low";
    fit = fit === "unknown" ? fromTier : rank(fit) >= rank(fromTier) ? fit : fromTier;
    fitReasons.push(`Qualification tier: ${qualification.category}`);
  }

  // Need
  const needReasons: string[] = [];
  let need: Level = "unknown";
  if (profile.bottleneck?.trim()) {
    need = "high";
    needReasons.push(`Bottleneck: ${profile.bottleneck.trim().slice(0, 120)}`);
  } else if (qualification?.timeDrain) {
    need = "high";
    needReasons.push("Named what takes the most time on the booking form");
  }
  if (profile.priorities?.length) {
    if (need === "unknown") need = "medium";
    needReasons.push(`${profile.priorities.length} priorities named`);
  }

  // Complexity
  const cxReasons: string[] = [];
  let complexity: Level = "unknown";
  if (profile.currentSoftware?.trim()) {
    const sw = profile.currentSoftware.trim();
    complexity = SIMPLE_PLATFORMS.test(sw) ? "low" : KNOWN_PLATFORMS.test(sw) ? "medium" : "high";
    cxReasons.push(SIMPLE_PLATFORMS.test(sw) ? `Runs on ${sw}: little to move` : KNOWN_PLATFORMS.test(sw) ? `Moving from ${sw} (a known import path)` : `Moving from ${sw} (no known import path: review)`);
  }
  if (profile.integrations && profile.integrations.length >= 2) {
    complexity = "high";
    cxReasons.push(`${profile.integrations.length} integrations required`);
  } else if (profile.integrations?.length === 1 && complexity !== "high") {
    complexity = complexity === "unknown" || complexity === "low" ? "medium" : complexity;
    cxReasons.push(`Integration: ${profile.integrations[0]}`);
  }
  if (profile.migrationNeeds?.trim()) {
    if (complexity === "unknown" || complexity === "low") complexity = "medium";
    cxReasons.push("Migration needs described");
  }
  if (profile.teamSize !== undefined && profile.teamSize > 30) {
    complexity = "high";
    cxReasons.push("31+ on the team: implementation review");
  }

  // Readiness
  const rdReasons: string[] = [];
  let readiness: Level = "unknown";
  if (profile.timeline) {
    readiness = profile.timeline === "now" ? "high" : profile.timeline === "30_days" ? "medium" : "low";
    rdReasons.push(`Timeline: ${TIMELINE_WORDS[profile.timeline]}`);
  }
  if (profile.decisionMaker) {
    if (profile.decisionMaker === "no") {
      readiness = readiness === "high" ? "medium" : readiness === "unknown" ? "low" : readiness;
      rdReasons.push("Not the decision-maker");
    } else rdReasons.push(profile.decisionMaker === "yes" ? "Decision-maker" : "Shares the decision");
  }

  let focus: string | null = null;
  const bottleneck = profile.bottleneck ?? profile.priorities?.join(" ") ?? "";
  focus = FOCUS.find((f) => f.match.test(bottleneck))?.focus ?? (qualification?.timeDrain ? (TIME_DRAIN_FOCUS[qualification.timeDrain] ?? null) : null);

  return { fit: { level: fit, reasons: fitReasons }, need: { level: need, reasons: needReasons }, complexity: { level: complexity, reasons: cxReasons }, readiness: { level: readiness, reasons: rdReasons }, focus, missing, version: TRIAGE_VERSION, at };
}

function rank(level: Level): number {
  return level === "high" ? 3 : level === "medium" ? 2 : level === "low" ? 1 : 0;
}

export const TIMELINE_WORDS: Record<NonNullable<Profile["timeline"]>, string> = { now: "Ready now", "30_days": "Within 30 days", quarter: "This quarter", later: "Later" };
