/**
 * Recruiter's front page in plain functions: which stop of the line someone is at, and what one person needs, said in a few
 * words. Everyone is at exactly one stop. "Your call" is whoever waits for a person before an offer; someone further along who
 * waits for a person stays where they are, and that stop is marked.
 */
import type { Doc } from "../../../../convex/_generated/dataModel";
import { percentWords } from "../../../../convex/lib/recruiter/match/evaluate";
import type { Pending } from "../../../../convex/lib/recruiter/match/schema";
import type { Standing } from "../../../../convex/lib/recruiter/match/shapes";

type Stage = Doc<"applications">["stage"];
export const EARLY: readonly Stage[] = ["received", "contact_needed", "invitation_awaiting_approval", "invited", "application_started", "application_submitted", "screening", "interview", "decision_pending"];
export const OFFERED: readonly Stage[] = ["offer_sent", "accepted"];
export const STARTING: readonly Stage[] = ["onboarding_handoff"];

export type Counts = Readonly<Record<string, number>>;
const sum = (counts: Counts, stages: readonly Stage[]) => stages.reduce((total, stage) => total + (counts[stage] ?? 0), 0);

export type Line = { applied: number; yours: number; offered: number; offeredYours: number; starting: number; startingYours: number };
/** `all`: open applications by stage. `yours`: the ones among them that wait for a person. */
export const lineOf = (all: Counts, yours: Counts): Line => ({
  applied: Math.max(0, sum(all, EARLY) - sum(yours, EARLY)),
  yours: sum(yours, EARLY),
  offered: sum(all, OFFERED),
  offeredYours: sum(yours, OFFERED),
  starting: sum(all, STARTING),
  startingYours: sum(yours, STARTING),
});

export type Person = {
  name: string | null;
  role: string | null;
  stage: Stage;
  standing?: Standing | null;
  pending?: readonly Pending[];
  nextAction: { what: string } | null;
  waitingOnReply?: boolean;
  bounced?: boolean;
  /** The role's points for them: a range while an answer is missing. */
  match?: { low: number; high: number } | null;
};
export type Need = { title: string; detail: string; act: string };

/** Never rounded up to a line someone set: 79.6 is not 80. */
export const pointsWords = ({ low, high }: { low: number; high: number }): string => (low === high ? `${percentWords(low)}%` : `${percentWords(low)}% to ${percentWords(high)}%`);
export const callName = (name: string | null): string => name?.trim().split(/\s+/)[0] || "Someone";
const own = (name: string) => (/s$/i.test(name) ? `${name}’` : `${name}’s`);

/** What one person needs from whoever is looking, most pressing first. The press opens their page: nothing happens from here. */
export function needOf(row: Person): Need {
  const who = callName(row.name);
  const has = (what: Pending) => row.pending?.includes(what) ?? false;
  const next = row.nextAction?.what ?? "";
  const detail = next || row.role || "On their page";
  const points = row.match ? `${pointsWords(row.match)} role match` : (row.role ?? "Open their application");
  if (row.bounced || has("delivery_problem")) return { title: `An email didn’t reach ${who}`, detail, act: "Fix it" };
  if (row.stage === "contact_needed") return { title: `No way to reach ${who} yet`, detail, act: "Add one" };
  if (row.waitingOnReply || has("reply_waiting")) return { title: `${who} wrote to you`, detail, act: "Answer" };
  if (has("conflict")) return { title: `${own(who)} answers disagree`, detail, act: "Settle it" };
  if (STARTING.includes(row.stage)) return { title: `${who} is getting ready`, detail, act: "Look" };
  if (OFFERED.includes(row.stage)) return { title: `${own(who)} offer needs you`, detail, act: "Look" };
  if (has("person_check")) return { title: `${who} needs a check`, detail, act: "Check" };
  if (row.stage === "invitation_awaiting_approval" || row.stage === "received") return { title: `${who} is new`, detail, act: "Look" };
  if (row.standing === "ready") return { title: `${who} meets everything`, detail: points, act: "Decide" };
  if (row.standing === "mismatch") return { title: `${who} misses a requirement`, detail: "Nobody is turned down until you say so", act: "Look" };
  if (row.standing === "needs_information") return { title: `${who} left an answer out`, detail: points, act: "Look" };
  if (["application_submitted", "screening", "decision_pending"].includes(row.stage)) return { title: `${who} waits for your decision`, detail: points, act: "Decide" };
  return { title: `${who} needs you`, detail, act: "Look" };
}

export type Saying = { words: string; /** Refused, failed or not met: said in red. */ bad?: boolean };
/** Where one person in a list is, in a few words: what holds them, then how they fit, then how far along they are. */
export function sayRow(
  row: Pick<Person, "stage" | "standing" | "pending" | "bounced" | "waitingOnReply"> & { hold?: { kind: string; dueAt: number } | null; closure?: string | null; musts?: readonly { label: string; state: string }[] },
  words: { stage: (stage: Stage) => string; closure: (reason: string) => string; day: (at: number) => string },
): Saying {
  if (row.closure) return { words: words.closure(row.closure) };
  if (row.stage === "closed" || row.stage === "withdrawn") return { words: words.stage(row.stage) };
  if (row.bounced) return { words: "An email didn’t reach them", bad: true };
  if (row.hold) return { words: `${row.hold.kind === "waitlist" ? "On the waitlist" : "On hold"} until ${words.day(row.hold.dueAt)}` };
  if (row.waitingOnReply) return { words: "Wrote to you" };
  if (row.stage === "offer_sent") return { words: "Has your offer" };
  if (row.stage === "accepted") return { words: "Said yes" };
  if (row.stage === "onboarding_handoff") return { words: "Getting ready" };
  const unmet = row.musts?.find((must) => must.state === "unmet");
  if (row.standing === "mismatch") return { words: unmet ? `Not met: ${unmet.label.charAt(0).toLowerCase()}${unmet.label.slice(1)}` : "Misses a requirement", bad: true };
  if (row.standing === "conflict" || row.pending?.includes("conflict")) return { words: "Two answers disagree" };
  if (row.standing === "needs_information") return { words: "Missing an answer" };
  if (row.standing === "person") return { words: "A person has to check" };
  if (row.standing === "ready") return { words: "Meets everything" };
  return { words: words.stage(row.stage) };
}
