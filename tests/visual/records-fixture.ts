/**
 * One day of visits and a searchable list of applicants, for Live Jobs and for a company that screens by rules. Made from what the
 * test backend answered (tests/fixtures/fieldScreens.json) and invented people, for layout and for pressing. Every name is made up.
 */
import field from "../fixtures/fieldScreens.json";

/* eslint-disable @typescript-eslint/no-explicit-any -- the records are read by name, in the shapes the pages ask for */
type Args = Record<string, any>;
const base = field as any;
export const LIVE_NOW: number = base.now;
const MINUTE = 60_000;

/** The same question gets the same answer, as a live query does. */
const kept = <T>(ask: (args: Args) => T) => {
  const seen = new Map<string, T>();
  return (args: Args) => {
    const key = JSON.stringify(args);
    if (!seen.has(key)) seen.set(key, ask(args));
    return seen.get(key)!;
  };
};

// ── A day of visits ──────────────────────────────────────────────────────────────────────────────

const [working, offered, accepted] = base.day.visits;
type Spot = { customer: string; street: string; service: string; from: number; minutes: number; at: [number, number] | null; cleaner?: string; second?: string; like: "working" | "offered" | "accepted"; stage?: string; execution?: string };
const SPOTS: Spot[] = [
  { customer: "Dana Whitfield", street: "418 Juniper Ave", service: "Deep clean", from: -25, minutes: 180, at: [30.0068, -97.0132], cleaner: "Lena Ruiz", like: "working" },
  { customer: "Sam Ortiz", street: "77 Oak Hollow Dr", service: "Standard clean", from: 90, minutes: 120, at: null, like: "offered" },
  { customer: "Priya Shah", street: "1206 Pemberton St, Apartment 14B", service: "Move-out clean", from: 120, minutes: 240, at: [29.9931, -97.0254], like: "offered" },
  { customer: "Marcus Lee", street: "9 Quillback Ln", service: "Standard clean", from: 150, minutes: 120, at: [30.0151, -96.9981], cleaner: "Rosa Diaz", like: "accepted" },
  { customer: "Halcyon Dental and Orthodontics of Greater Fernhollow", street: "300 Cooper Mill Rd, Suite 210", service: "Office clean", from: 210, minutes: 150, at: [29.9868, -96.9893], cleaner: "Mia Tran", second: "Jules Lee", like: "accepted" },
  { customer: "Nora Bell", street: "52 Alder Pl", service: "Standard clean", from: 270, minutes: 120, at: [30.0207, -97.0309], cleaner: "Lena Ruiz", like: "accepted" },
  { customer: "Theo Grant", street: "14 Lantern Sq", service: "Deep clean", from: -210, minutes: 120, at: [29.9989, -97.0042], cleaner: "Rosa Diaz", like: "accepted", stage: "completed", execution: "completed" },
];
const visitId = (n: number) => `visit${String(n + 1).padStart(27, "0")}`;
const visits = SPOTS.map((spot, n) => {
  const from = { working, offered, accepted }[spot.like];
  const startsAt = LIVE_NOW + spot.from * MINUTE;
  const names = [spot.cleaner, spot.second].filter(Boolean) as string[];
  const attention = spot.like === "accepted" ? [] : from.field.attention;
  return {
    ...from,
    jobId: visitId(n),
    customer: spot.customer,
    serviceType: spot.service,
    startsAt,
    endsAt: startsAt + spot.minutes * MINUTE,
    arrivalEndsAt: startsAt + 30 * MINUTE,
    requiredCrew: Math.max(1, names.length),
    acceptedCrew: names.length,
    crew: names.map((name, i) => ({ ...(from.crew[0] ?? accepted.crew[0]), name, cleanerId: `cleaner${name.replace(/\W/g, "").toLowerCase()}`, assignmentId: `assign${n}${i}`.padEnd(20, "0") })),
    offers: spot.like === "offered" ? from.offers.map((offer: object) => ({ ...offer, name: "Mia Tran" })) : [],
    field: {
      ...from.field,
      street: spot.street,
      propertyId: `place${n}`.padEnd(20, "0"),
      point: spot.at ? { lat: spot.at[0], lng: spot.at[1], source: "census" } : null,
      unmapped: spot.at ? null : offered.field.unmapped,
      stage: spot.stage ?? from.field.stage,
      attention,
      area: n % 2 ? { id: "zip:75998", label: "ZIP 75998" } : { id: "zip:75999", label: "ZIP 75999" },
      dims: { ...from.field.dims, execution: spot.execution ?? from.field.dims.execution },
      next: spot.stage === "completed" ? null : from.field.next,
    },
  };
});
const counted = (test: (visit: any) => boolean) => visits.filter(test).length;

export function liveAnswers(params: URLSearchParams): Record<string, unknown> {
  const none = params.get("visits") === "none";
  const shown = none ? [] : visits;
  const day = {
    ...base.day,
    visits: shown,
    total: shown.length,
    summary: none ? { awaitingConfirmation: 0, completed: 0, inProgress: 0, needsAttention: 0, qualityPending: 0, scheduled: 0 } : { scheduled: visits.length, awaitingConfirmation: counted((v) => v.field.stage === "unconfirmed"), inProgress: counted((v) => v.field.stage === "in_progress"), completed: counted((v) => v.field.stage === "completed"), needsAttention: counted((v) => v.field.attention.length > 0), qualityPending: 0 },
    filters: { areas: [{ id: "zip:75999", label: "ZIP 75999", count: 4 }, { id: "zip:75998", label: "ZIP 75998", count: 3 }], serviceTypes: ["Deep clean", "Move-out clean", "Office clean", "Standard clean"], teams: [{ id: "team0000000000000001", name: "North crew", cleanerIds: ["cleanerlenaruiz", "cleanerrosadiaz"] }] },
  };
  return {
    "fieldOps:day": params.get("visits") === "loading" ? undefined : day,
    "fieldOps:visit": kept((args) => {
      const row = visits.find((visit) => visit.jobId === args.jobId);
      if (!row) throw Object.assign(new Error("Not found."), { data: { code: "not_found", message: "Not found." } });
      return { ...base.visit, row };
    }),
    "compliance:readiness": { operations: [{ key: "sms", state: "ready", blockers: [] }] },
    // Who could be asked, for the crew tools inside an open visit.
    "dispatchViews:candidates": [],
  };
}

// ── Applicants a company screens by rules ────────────────────────────────────────────────────────

const DAY = 24 * 60 * MINUTE;
const ROLES = [{ _id: "need00000000000000000001", title: "Residential cleaner", status: "open" }, { _id: "need00000000000000000002", title: "Office cleaner", status: "open" }];
type Who = [name: string, stage: string, standing: string, low: number, high: number, role: 0 | 1, by: "owner" | "recruiter" | "applicant", what: string, days: number];
const PEOPLE: Who[] = [
  ["Dana Cole", "screening", "ready", 88, 88, 0, "owner", "Decide whether to interview", 1],
  ["Olivia Hart", "screening", "ready", 81, 81, 0, "owner", "Decide whether to interview", 1],
  ["Noah Kim", "interview", "ready", 76, 76, 0, "owner", "Choose an interview time", 2],
  ["Maria Lopez", "application_started", "not_scored", 0, 0, 0, "applicant", "Finish the application", 2],
  ["Leo Martin", "screening", "needs_information", 54, 82, 0, "applicant", "Answer about weekend hours", 3],
  ["Ava Chen", "offer_sent", "ready", 91, 91, 1, "applicant", "Accept the offer", 4],
  ["Sam Ortiz with a much longer name than usual", "invited", "not_scored", 0, 0, 1, "applicant", "Start the application", 4],
  ["Zoe Martin", "application_submitted", "person", 69, 69, 1, "recruiter", "Check the driving record", 5],
  ["Cole Smith", "screening", "mismatch", 47, 47, 0, "recruiter", "Ask about transport", 6],
  ["Lucy Bell", "onboarding_handoff", "ready", 84, 84, 1, "recruiter", "Collect documents", 9],
];
const MUSTS = ["Can work weekends", "Has transport", "Can work in the US"];
export const applicantId = (n: number) => `applicant${String(n + 1).padStart(15, "0")}`;
const people = PEOPLE.map(([name, stage, standing, low, high, role, by, what, days], n) => ({
  applicationId: applicantId(n), rev: 1, name, detailsRemoved: false, needId: ROLES[role]._id, role: ROLES[role].title, roleSeen: null, stage, next: by === "owner" ? "you" : by, source: n % 3 ? "indeed" : "website",
  appliedAt: Date.UTC(2026, 11, 14, 15) - days * DAY, submittedAt: null, requirement: standing === "mismatch" ? "unmet" : "met", standing, standingWords: standing,
  musts: standing === "not_scored" ? [] : MUSTS.map((label, i) => ({ key: `m${i}`, label, state: standing === "mismatch" && i === 1 ? "unmet" : standing === "needs_information" && i === 0 ? "unknown" : "met" })),
  match: high ? { low, high, complete: low === high, words: `${low}` } : null, stale: false, rubricVersion: 1, pending: [], nextAction: { by, what, dueAt: Date.UTC(2026, 11, 15, 15) }, hold: null, route: null, closure: null, contactStatus: "direct", bounced: false, withPerson: by === "owner", waitingOnReply: false,
}));
const matching = (filter: Args) =>
  people.filter((row) => filter.open !== false && (!filter.needId || row.needId === filter.needId) && (!filter.stages || filter.stages.includes(row.stage)) && (!filter.standings || filter.standings.includes(row.standing)) && (!filter.next || filter.next.includes(row.next)) && (!filter.sources || filter.sources.includes(row.source)) && (!filter.text || `${row.name} ${row.role}`.toLowerCase().includes(String(filter.text).toLowerCase())));
const PRESETS = [
  { key: "all", name: "All", words: "Everyone still being worked, whatever their answers.", filter: { open: true }, sort: "newest" },
  { key: "ready", name: "Ready for review", words: "Every requirement is met and nothing is missing.", filter: { open: true, stages: ["screening", "interview", "decision_pending"], standings: ["ready"] }, sort: "newest" },
  { key: "needs_information", name: "Needs information", words: "An answer is missing, or two sources disagree.", filter: { open: true, standings: ["needs_information", "conflict"] }, sort: "newest" },
  { key: "mismatch", name: "Requirement mismatch", words: "A requirement isn’t met.", filter: { open: true, standings: ["mismatch"] }, sort: "newest" },
];

export function foundAnswers(answers: Record<string, unknown>): Record<string, unknown> {
  const one = answers["applications:get"] as Args;
  return {
    "applicantSearch:state": { offered: true, ready: true },
    "applicantSearch:page": kept((args) => ({ rows: matching(args.filter), next: null, done: true, looked: people.length, unresolved: 0, search: { ready: true } })),
    "applicantSearch:count": kept((args) => {
      const rows = matching(args.filter);
      const stages: Record<string, number> = {};
      for (const row of rows) stages[row.stage] = (stages[row.stage] ?? 0) + 1;
      return { matched: rows.length, unresolved: args.filter.text ? 0 : 0, looked: people.length, next: null, done: true, stages, standings: {} };
    }),
    "applicantSearch:unresolved": { rows: [], total: 0, next: null, done: true },
    "applicantSearch:views": kept((args) => ({
      screening: true, presets: PRESETS.map((row) => ({ ...row, count: matching({ ...row.filter, needId: args.needId }).length })), next: null, done: true, ready: null,
      saved: [{ viewId: "view0000000000000000001", name: "Weekend people", filter: { open: true, shift: { days: ["saturday", "sunday"], match: "all" } }, sort: "newest", shared: true, mine: true, byRecruiter: false }], canShare: true, search: { ready: true },
    })),
    "hiringNeeds:list": ROLES,
    "applicantImports:open": [],
    "recruiterFindings:forApplication": [],
    "hiringOffers:forApplicant": { mark: "m1", needId: ROLES[0]._id, role: ROLES[0].title, engagement: "employee", pay: "$22 an hour", startConditions: "After onboarding is complete.", expectations: "Weekday mornings", to: "someone@example.test", answerWithinDays: 5, openingsLeft: 2, status: null, sends: true },
    "applications:get": kept((args) => {
      const row = people.find((person) => person.applicationId === args.applicationId) ?? people[0];
      return { ...one, ...row, applicant: { ...(one.applicant ?? {}), name: row.name }, byRules: true, detailsRemoved: false, match: row.match ? { ...(one.match ?? {}), current: { low: row.match.low, high: row.match.high, standing: row.standing, stale: false, results: row.musts.map((must) => ({ ...must, use: "required", weight: 0, earned: 0, answer: null, why: "" })) } } : null };
    }),
  };
}
