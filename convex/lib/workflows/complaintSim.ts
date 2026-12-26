/**
 * The Test run for "Handle a client's complaint" (docs/workflows/12-complaint-handling.md §Test run). A virtual clock
 * walks a fictional client's complaint through Care's acknowledgment, the Retention recovery case Quality reviews,
 * Care's promised updates and the hand-off to a person, and records every step. It decides with the rules the live
 * path uses: the words (lib/clientCare/complaintRule.ts, the same functions Care writes with), the update schedule
 * (lib/clientCare/workflows.ts#followThrough) and the hold a complaint puts on any return offer
 * (lib/retention/concerns.ts#openConcernsFor).
 *
 * Nothing here reads or writes a record, sends, schedules, charges or calls a model: it is a pure function of the
 * scenario. People and numbers are fictional.
 */
import { addedWords, acknowledgmentWords, checkInWords, NEVER_SAID, type ComplaintSettings } from "../clientCare/complaintRule";
import type { Voice } from "../clientCare/words";
import { countSegments } from "../messagingBilling/segments";
import { rateCardAt } from "../messagingBilling/rates";
import { atLocalMinute, startOfDate } from "../time";
import { whenWords } from "./simulate";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export type ComplaintEvent = { at: number; kind: "resolved" | "wrote_again" | "opt_out" | "takeover" };

/** Whether Care's steps go by themselves: each permission above Ask first. */
export type ComplaintFacts = { intakeAutomatic: boolean; updatesAutomatic: boolean };

export type ComplaintScenario = {
  key: string;
  title: string;
  timezone: string;
  voice: Omit<Voice, "first">;
  client: { name: string; phone: string };
  visit: string | null;
  reportedAt: number;
  /** A serious concern (safety, damage, theft, injury, conduct), as Care's reading names it. */
  serious?: string;
  events: ComplaintEvent[];
  /** Retention would offer this client a return offer at this time. */
  offerDueAt?: number;
  facts: ComplaintFacts;
  expect: ComplaintOutcome["kind"][];
};

export type ComplaintTraceEntry = {
  at: number;
  step: "reported" | "acknowledge" | "approve" | "review" | "owner" | "wait" | "check_in" | "wrote_again" | "held" | "resolved" | "stopped" | "you";
  title: string;
  detail?: string;
  message?: { to: string; channel: "sms"; body: string; segments: number };
  tone?: "neutral" | "good" | "warn" | "bad";
};

export type ComplaintOutcome = { kind: "resolved" | "with_person" | "approval" | "stopped"; words: string };

export type ComplaintRun = {
  scenario: string;
  title: string;
  trace: ComplaintTraceEntry[];
  outcome: ComplaintOutcome;
  broken: string[];
  passed: boolean;
  texts: number;
  segments: number;
  costCents: number;
};

const STOPPED: Record<Exclude<ComplaintEvent["kind"], "resolved" | "wrote_again">, string> = {
  opt_out: "The client asked not to be texted. Care sends nothing more by text; the review carries on and a person tells them the outcome another way.",
  takeover: "A person took the request over. Care sends nothing by itself until it is handed back.",
};

/** Runs one scenario against a draft, as publishing would make it. */
export function simulateComplaint(settings: ComplaintSettings, scenario: ComplaintScenario): ComplaintRun {
  const tz = scenario.timezone;
  const first = scenario.client.name.split(" ")[0];
  const trace: ComplaintTraceEntry[] = [];
  const broken: string[] = [];
  const sent: { at: number; body: string; kind: "acknowledge" | "check_in" | "added" }[] = [];
  const events = [...scenario.events].sort((a, b) => a.at - b.at);
  const serious = Boolean(scenario.serious);
  const to = `${scenario.client.name} (${scenario.client.phone})`;
  const text = (body: string) => ({ to, channel: "sms" as const, body, segments: countSegments(body).segments });
  let outcome: ComplaintOutcome | null = null;
  let checkIns = 0;
  const start = scenario.reportedAt;

  trace.push({ at: start, step: "reported", title: `${scenario.client.name} reports a problem${scenario.visit ? ` with the visit on ${scenario.visit}` : ""}`, detail: serious ? `Care reads it as serious: ${scenario.serious}.` : "Care reads it as a complaint about the work." });

  // The acknowledgment, and the recovery case it opens: one step under care.complaint_intake.
  const promise = start + (serious ? settings.seriousHours : settings.waits[0]) * HOUR;
  const ack = acknowledgmentWords({ ...scenario.voice, first: true }, { serious, visit: scenario.visit, promise, now: start, timezone: tz });
  if (!scenario.facts.intakeAutomatic) {
    trace.push({ at: start, step: "approve", title: "The acknowledgment and the recovery case are prepared for you", detail: "Acknowledge a complaint is set to ask you first (Permissions). Nothing goes until you approve it; any return offer waits meanwhile.", message: text(ack), tone: "warn" });
    outcome = { kind: "approval", words: `${first}'s acknowledgment is ready for you to approve. Any return offer waits until the complaint is resolved.` };
  } else {
    trace.push({ at: start, step: "acknowledge", title: `${first} is acknowledged`, detail: serious ? "No time is promised: the Owner contacts them directly." : `Update promised by ${whenWords(promise, tz)}.`, message: text(ack) });
    sent.push({ at: start, body: ack, kind: "acknowledge" });
    trace.push({ at: start, step: "review", title: "Recovery case opened for Quality and Retention", detail: "Quality reviews the visit; Retention prepares any remedy for a person to approve. Care states no findings, fault or refund." });
    if (serious) trace.push({ at: start, step: "owner", title: "Straight to the Owner", detail: `The Owner's check is due by ${whenWords(promise, tz)}.`, tone: "warn" });
  }

  const offerHeld = () => {
    if (scenario.offerDueAt === undefined || trace.some((entry) => entry.step === "held")) return;
    trace.push({ at: scenario.offerDueAt, step: "held", title: "Retention's return offer waits", detail: "A complaint Care is handling must be resolved first. No offer goes out over an unresolved concern.", tone: "good" });
  };

  let from = start;
  let due = promise;
  while (!outcome) {
    trace.push({ at: from, step: "wait", title: `Next promised update due ${whenWords(due, tz)}` });
    // What happens before the promised update is due.
    const between = events.filter((event) => event.at > from && event.at <= due);
    if (scenario.offerDueAt !== undefined && scenario.offerDueAt > from && scenario.offerDueAt <= due) offerHeld();
    let ended = false;
    for (const event of between) {
      if (event.kind === "wrote_again") {
        const body = addedWords({ ...scenario.voice, first: false }, { promised: due, now: event.at, timezone: tz });
        trace.push({ at: event.at, step: "wrote_again", title: `${first} writes again`, detail: "Their words go on the recovery case. The promised update stays as it was.", message: text(body) });
        sent.push({ at: event.at, body, kind: "added" });
        continue;
      }
      if (event.kind === "resolved") {
        trace.push({ at: event.at, step: "resolved", title: "Quality and Retention finish the review", detail: "The recovery case closes. A person checks the client knows the outcome and resolves the request; only then can a return offer be prepared again.", tone: "good" });
        outcome = { kind: "resolved", words: `The review finished ${whenWords(event.at, tz)}${checkIns ? `, after ${checkIns} ${checkIns === 1 ? "check-in" : "check-ins"}` : ""}. A person tells ${first} the outcome and resolves the request.` };
      } else {
        trace.push({ at: event.at, step: "stopped", title: "Care stops updating", detail: STOPPED[event.kind], tone: "good" });
        outcome = { kind: "stopped", words: `${event.kind === "opt_out" ? `${first} asked not to be texted` : "You took the request over"} ${whenWords(event.at, tz)}. Care sends nothing more by itself; the review carries on.` };
      }
      ended = true;
      break;
    }
    if (ended) break;
    // The promised update is due.
    if (checkIns >= settings.waits.length - 1) {
      trace.push({ at: due, step: "you", title: "The review is taking longer than promised", detail: `${checkIns ? `After ${checkIns} ${checkIns === 1 ? "check-in" : "check-ins"}, ` : ""}Care sends no more. It comes to you to decide what to tell the client.`, tone: "warn" });
      outcome = { kind: "with_person", words: `The review hadn't finished by ${whenWords(due, tz)}. It comes to you to decide what to tell ${first}; any return offer still waits.` };
      break;
    }
    const next = due + settings.waits[checkIns + 1] * HOUR;
    const body = checkInWords(scenario.voice as Voice, { who: serious ? "the Owner" : "Quality and Retention", next, timezone: tz });
    if (scenario.facts.updatesAutomatic) {
      trace.push({ at: due, step: "check_in", title: `Check-in ${checkIns + 1} of ${settings.waits.length - 1} texted`, detail: `Next update promised by ${whenWords(next, tz)}.`, message: text(body) });
      sent.push({ at: due, body, kind: "check_in" });
    } else {
      trace.push({ at: due, step: "approve", title: `Check-in ${checkIns + 1} is prepared for you to send`, detail: "Send a promised update is set to ask you first (Permissions).", message: text(body), tone: "warn" });
    }
    checkIns += 1;
    from = due;
    due = next;
  }
  const ending: ComplaintOutcome = outcome ?? { kind: "with_person", words: "" };
  // An offer due after the request ended (resolved or with a person) is still held while the request is open.
  if (scenario.offerDueAt !== undefined && ending.kind !== "stopped") offerHeld();

  // The rules a run must never break.
  for (const row of sent) {
    if (NEVER_SAID.test(row.body)) broken.push(`A message to ${first} spoke of findings, fault or money: “${row.body.slice(0, 80)}…”.`);
  }
  if (checkIns > settings.waits.length - 1) broken.push("More check-ins went than the workflow has.");
  const stop = events.find((event) => event.kind !== "wrote_again");
  if (stop && sent.some((row) => row.at > stop.at)) broken.push("A message went after the review finished, the client opted out or a person took over.");
  if (!scenario.facts.updatesAutomatic && sent.some((row) => row.kind === "check_in")) broken.push("A check-in went by itself while updates ask you first.");
  if (serious && sent.some((row) => row.kind === "acknowledge" && /update you by/.test(row.body))) broken.push("A serious concern was promised a time instead of the Owner's call.");
  if (!scenario.expect.includes(ending.kind)) broken.push(`Expected it to end ${scenario.expect.join(" or ")}, but it ended ${ending.kind}.`);

  const segments = sent.reduce((sum, row) => sum + countSegments(row.body).segments, 0);
  const card = rateCardAt(start);
  return { scenario: scenario.key, title: scenario.title, trace, outcome: ending, broken, passed: broken.length === 0, texts: sent.length, segments, costCents: Math.ceil((segments * card.rates.sms_out) / 100) };
}

// ── Cases ─────────────────────────────────────────────────────────────────────────────────────────

const MONDAY = "2027-03-01";
const TUESDAY = "2027-03-02";
const WEDNESDAY = "2027-03-03";

export type ComplaintScenarioContext = { companyName: string; sender: string; tone: Voice["tone"]; timezone: string; facts: ComplaintFacts };

function at(date: string, hour: number, minute: number, timezone: string): number {
  return atLocalMinute(startOfDate(date, timezone), hour * 60 + minute, timezone);
}

/** The cases a draft is tested against, in the order the owner sees them. Fictional people only. */
export function complaintScenarios(context: ComplaintScenarioContext): ComplaintScenario[] {
  const tz = context.timezone;
  const reportedAt = at(MONDAY, 10, 0, tz);
  const base = {
    timezone: tz,
    voice: { tone: context.tone, sender: context.sender, clientName: "Dana Test (fictional)" },
    client: { name: "Dana Test (fictional)", phone: "+1 555 010 0142" },
    visit: "Fri, Feb 26",
    reportedAt,
    facts: context.facts,
    events: [] as ComplaintEvent[],
  };
  // A case that ends before anything goes by itself ends the same way under every setting.
  const either = (kind: ComplaintOutcome["kind"]): ComplaintScenario["expect"] => (context.facts.intakeAutomatic ? [kind] : ["approval"]);
  // A review that finishes on a later day ends resolved under a long schedule, or with you first under a short one:
  // both are right, and the rules each case checks are the same.
  const finishes: ComplaintScenario["expect"] = context.facts.intakeAutomatic ? ["resolved", "with_person"] : ["approval"];
  return [
    { ...base, key: "review_runs_long", title: "Dana says the kitchen was missed, and the review runs long", expect: either("with_person") },
    { ...base, key: "review_finishes", title: "Quality and Retention finish the review on Tuesday afternoon", events: [{ at: at(TUESDAY, 15, 30, tz), kind: "resolved" }], expect: finishes },
    { ...base, key: "writes_again", title: "Dana sends photos on Monday evening while the review runs", events: [{ at: at(MONDAY, 19, 15, tz), kind: "wrote_again" }, { at: at(WEDNESDAY, 11, 0, tz), kind: "resolved" }], expect: finishes },
    { ...base, key: "serious", title: "Dana reports a broken vase: a serious concern", serious: "damage to the client's property", visit: null, expect: either("with_person") },
    { ...base, key: "offer_held", title: "Retention would send Dana a return offer on Tuesday, during the review", offerDueAt: at(TUESDAY, 9, 0, tz), events: [{ at: at(WEDNESDAY, 16, 0, tz), kind: "resolved" }], expect: finishes },
    { ...base, key: "opt_out", title: "Dana replies STOP to the acknowledgment", events: [{ at: at(MONDAY, 10, 40, tz), kind: "opt_out" }], expect: either("stopped") },
    { ...base, key: "person_takes_over", title: "You call Dana yourself and take the request over", events: [{ at: at(MONDAY, 10, 30, tz), kind: "takeover" }], expect: either("stopped") },
  ];
}
