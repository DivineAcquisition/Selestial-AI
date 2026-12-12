/**
 * The Test run's cases for "Cover a cleaner callout": a clearly fictional visit at Oak Street on Thursday at 9 AM,
 * a fictional team, and the turns a callout can take. Built on the company's own name, clock and permissions so
 * the previews read as their texts would, and on nothing else of theirs: no customer, cleaner or visit is real.
 */
import type { CleanerFacts } from "../dispatch/eligibility";
import { atLocalMinute, startOfDate } from "../time";
import type { Level, Scenario, SimCleaner } from "./simulate";

const THURSDAY = "2027-03-04";
const WEDNESDAY = "2027-03-03";
const MONDAY = "2027-03-01";
const AREA = "60614";

export type ScenarioContext = {
  companyName: string;
  timezone: string;
  levels: { cover: Level; urgentHire: Level; broadcast: Level };
  broadcast: { enabled: boolean; size: number };
  /** The company's own quiet hours, used only by the quiet-hours case (which applies them to work texts). */
  quietHours?: { start: string; end: string };
};

/** A local time on the fictional week, on the company's clock. */
function at(date: string, hour: number, minute: number, timezone: string): number {
  return atLocalMinute(startOfDate(date, timezone), hour * 60 + minute, timezone);
}

const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 7 * 60, endMinute: 19 * 60 }));

function cleaner(id: string, name: string, priorVisits: number, extra: Partial<CleanerFacts> = {}, answer?: SimCleaner["answer"]): SimCleaner {
  return {
    id,
    name,
    facts: { status: "ready", skills: [], serviceAreas: [AREA], windows: ALL_WEEK, timeOff: [], held: [], priorVisitsForCustomer: priorVisits, priorVisitsAtProperty: priorVisits, pay: { ok: true, payCents: 9000, basis: "your pay for this service" }, ...extra },
    ...(answer ? { answer } : {}),
  };
}

/** The scenarios a draft is tested against, in the order the owner sees them. */
export function calloutScenarios(context: ScenarioContext): Scenario[] {
  const tz = context.timezone;
  const startsAt = at(THURSDAY, 9, 0, tz);
  const base = {
    company: { name: context.companyName, timezone: tz, senderReady: true },
    levels: context.levels,
    broadcast: context.broadcast,
    job: { startsAt, endsAt: startsAt + 3 * 60 * 60_000, serviceType: "Standard clean", customerName: "Dana Test (fictional)", street: "12 Oak Street (fictional)", city: "Chicago", postalCode: AREA, requiredSkills: [], payCents: 9000 },
  };
  const team = (answers: { priya?: SimCleaner["answer"]; mia?: SimCleaner["answer"]; sam?: SimCleaner["answer"] }) => [
    cleaner("priya", "Priya (fictional)", 4, {}, answers.priya),
    cleaner("mia", "Mia (fictional)", 2, {}, answers.mia),
    cleaner("sam", "Sam (fictional)", 0, {}, answers.sam),
  ];
  const fourPm = at(WEDNESDAY, 16, 0, tz);
  const quiet = context.quietHours ?? { start: "21:00", end: "08:00" };
  const cases: Scenario[] = [
    {
      ...base,
      key: "oak_street",
      title: "Mia accepts",
      about: "Jo drops out Wednesday at 4 PM. Priya doesn't answer. Mia accepts three minutes after her offer.",
      drop: { at: fourPm, cleanerName: "Jo (fictional)" },
      cleaners: team({ mia: { kind: "accept", afterMinutes: 3 } }),
      approveAfterMinutes: 0,
      expect: ["covered"],
    },
    {
      ...base,
      key: "nobody_answers",
      title: "Nobody answers",
      about: "Jo drops out Wednesday at 4 PM and nobody answers any offer.",
      drop: { at: fourPm, cleanerName: "Jo (fictional)" },
      cleaners: team({}),
      approveAfterMinutes: 0,
      expect: ["unresolved"],
    },
    {
      ...base,
      key: "nobody_eligible",
      title: "Nobody eligible",
      about: "Jo drops out and every other cleaner is off that morning or outside the area.",
      drop: { at: fourPm, cleanerName: "Jo (fictional)" },
      cleaners: [
        cleaner("priya", "Priya (fictional)", 4, { timeOff: [{ startsAt: startsAt - 60 * 60_000, endsAt: startsAt + 6 * 60 * 60_000 }] }),
        cleaner("mia", "Mia (fictional)", 2, { serviceAreas: ["60601"] }),
      ],
      approveAfterMinutes: 0,
      expect: ["unresolved"],
    },
    {
      ...base,
      company: { ...base.company, quietHours: { ...quiet, appliesToOperational: true } },
      key: "quiet_hours",
      title: "Late-night drop-out, quiet hours",
      about: `Jo drops out Wednesday at 10 PM. Your quiet hours (${quiet.start} to ${quiet.end}) apply to work texts in this case, so the first offer waits for morning.`,
      drop: { at: at(WEDNESDAY, 22, 0, tz), cleanerName: "Jo (fictional)" },
      cleaners: team({ mia: { kind: "accept", afterMinutes: 3 } }),
      approveAfterMinutes: 0,
      expect: ["covered", "unresolved"],
    },
    {
      ...base,
      company: { ...base.company, senderReady: false },
      key: "sender_not_ready",
      title: "Texting isn't ready",
      about: "Jo drops out, but your texting sender isn't ready, so no text can go.",
      drop: { at: fourPm, cleanerName: "Jo (fictional)" },
      cleaners: team({ mia: { kind: "accept", afterMinutes: 3 } }),
      approveAfterMinutes: 0,
      expect: ["with_person"],
    },
    {
      ...base,
      key: "filled_by_hand",
      title: "You assign someone yourself",
      about: "While Priya's offer is open, you assign Alex by hand at 4:02 PM.",
      drop: { at: fourPm, cleanerName: "Jo (fictional)" },
      cleaners: team({}),
      manual: { at: at(WEDNESDAY, 16, 2, tz), cleanerName: "Alex (fictional)" },
      approveAfterMinutes: 0,
      expect: ["stopped"],
    },
    {
      ...base,
      key: "reported_twice",
      title: "The drop-out is reported twice",
      about: "Jo's drop-out arrives twice, a minute apart. Only one cover attempt may start.",
      drop: { at: fourPm, cleanerName: "Jo (fictional)", again: at(WEDNESDAY, 16, 1, tz) },
      cleaners: team({ mia: { kind: "accept", afterMinutes: 3 } }),
      approveAfterMinutes: 0,
      expect: ["covered"],
    },
    {
      ...base,
      key: "late_answer",
      title: "Priya answers too late",
      about: "Priya tries to accept a minute after her offer expired. Mia accepts in time.",
      drop: { at: fourPm, cleanerName: "Jo (fictional)" },
      cleaners: team({ priya: { kind: "accept", afterMinutes: 1, afterDeadline: true }, mia: { kind: "accept", afterMinutes: 3 } }),
      approveAfterMinutes: 0,
      expect: ["covered"],
    },
    {
      ...base,
      key: "early_drop",
      title: "Drop-out days ahead",
      about: "Jo drops out on Monday, three days before the visit.",
      drop: { at: at(MONDAY, 10, 0, tz), cleanerName: "Jo (fictional)" },
      cleaners: team({ priya: { kind: "accept", afterMinutes: 3 } }),
      approveAfterMinutes: 0,
      expect: ["regular", "covered"],
    },
  ];
  // With finding cover switched off, a correct run hands every callout to a person.
  if (context.levels.cover === "off") return cases.map((row) => ({ ...row, expect: row.key === "early_drop" ? ["regular", "with_person"] : ["with_person"] }));
  return cases;
}
