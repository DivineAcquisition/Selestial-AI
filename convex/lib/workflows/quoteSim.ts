/**
 * The Test run for "Follow up a sent quote" (docs/workflows/04-quote-follow-up.md §Test run). A virtual clock walks a
 * fictional quote through Sales' reminder sequence and records every step. It decides with the functions the live
 * sequence uses: the owner's waits (lib/sales/quoteRule.ts#stepDueAt), the quiet-hours clock, the reminder's words
 * (lib/sales/words.ts#designedQuoteReminder) and the reasons a due reminder is stopped (lib/sales/agentFollowUps.ts#dueProblem).
 * Where AI would write part of a reminder, a labeled fixture stands in: no model is called and nothing is charged.
 * convex/workflowsQuoteFollowUp.test.ts runs the same quote through the real functions and checks both agree.
 *
 * Nothing here reads or writes a record, sends, schedules, charges or calls a model: it is a pure function of the
 * scenario. Links are shown as "[secure link]", never a real token.
 */
import type { WeeklyWindow } from "../availability";
import { quietUntil } from "../messaging/policy";
import { countSegments } from "../messagingBilling/segments";
import { rateCardAt } from "../messagingBilling/rates";
import type { ServiceKind } from "../sales/agentSchema";
import { isBusinessDay, stepDueAt } from "../sales/quoteRule";
import type { QuoteStep } from "../sales/quoteSteps";
import { designedQuoteReminder, type Voice } from "../sales/words";
import { atLocalMinute, startOfDate, startOfLocalDay } from "../time";
import { cleanDesign, QUOTE_REMINDER_SPEC, STANDARD } from "./messageDesign";
import { KIND_WORDS, type QuoteFollowUpSettings } from "./quoteWords";
import { whenWords, type Level } from "./simulate";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SAMPLE_LINK = `https://selestial.io/c/quote/${"x".repeat(43)}`;
/** As the reminder names the quote's last day (lib/sales/agent.ts). */
const shortDate = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(at));

export type QuoteEvent = { at: number; kind: "reply" | "booked" | "declined" | "opt_out" | "takeover" };

export type QuoteScenario = {
  key: string;
  title: string;
  timezone: string;
  voice: Voice;
  customer: { name: string; phone: string };
  kind: ServiceKind;
  service: string;
  totalCents: number;
  sentAt: number;
  validDays: number;
  /** The company's permission for Sales' follow-ups (sales.follow_up). */
  level: Level;
  quietHours?: { start: string; end: string };
  hours: WeeklyWindow[];
  /** The Playbook's quote timing, for quotes this workflow doesn't cover. */
  playbookSteps: QuoteStep[];
  events: QuoteEvent[];
  /** The reminder's wake-up fires twice, as a retried job would. */
  duplicateWake?: boolean;
  expect: QuoteOutcome["kind"][];
};

export type QuoteTraceEntry = {
  at: number;
  step: "quote" | "playbook" | "wait" | "remind" | "approve" | "stopped" | "you";
  title: string;
  detail?: string;
  message?: { to: string; channel: "sms"; body: string; segments: number; fixture?: { part: "line" | "body"; text: string } };
  tone?: "neutral" | "good" | "warn" | "bad";
};

export type QuoteOutcome = { kind: "stopped" | "with_person" | "approval"; words: string };

export type QuoteRun = {
  scenario: string;
  title: string;
  trace: QuoteTraceEntry[];
  outcome: QuoteOutcome;
  broken: string[];
  passed: boolean;
  texts: number;
  segments: number;
  costCents: number;
  /** How many times AI would write part of a reminder: each is a credit when AI's words are used. */
  aiWrites: number;
};

/** Why a planned reminder is not sent, in the owner's words. The checks are Sales' own: lib/sales/agentFollowUps.ts#dueProblem and stopFollowUps. */
const STOPPED: Record<QuoteEvent["kind"], string> = {
  reply: "The customer replied after this reminder was planned.",
  booked: "The booking was confirmed.",
  declined: "The opportunity was closed.",
  opt_out: "The customer opted out.",
  takeover: "A person took over the conversation.",
};

const AFTER: Record<QuoteEvent["kind"], string> = {
  reply: "Sales answers the reply instead, as a conversation.",
  booked: "The booking takes over from here.",
  declined: "The opportunity is closed and nothing more is sent.",
  opt_out: "Nothing more goes to them, by text or by email.",
  takeover: "The conversation is the person's now.",
};

/** Runs one scenario against a draft, as publishing would make it. */
export function simulateQuote(settings: QuoteFollowUpSettings, scenario: QuoteScenario): QuoteRun {
  const tz = scenario.timezone;
  const covered = settings.kinds.includes(scenario.kind);
  const steps = covered ? settings.steps : scenario.playbookSteps;
  // Quotes this workflow doesn't cover keep Sales' own words, as they keep the Playbook's timing.
  const design = covered ? cleanDesign(settings.message) : STANDARD;
  const fixture = design.mode === "personalize" ? { part: "line" as const, text: QUOTE_REMINDER_SPEC.fixtures.line } : design.mode === "instructions" ? { part: "body" as const, text: QUOTE_REMINDER_SPEC.fixtures.body } : undefined;
  let aiWrites = 0;
  const first = scenario.customer.name.split(" ")[0];
  const trace: QuoteTraceEntry[] = [];
  const broken: string[] = [];
  const sent: { attempt: number; at: number; step: QuoteStep }[] = [];
  const expiresAt = scenario.sentAt + scenario.validDays * DAY;
  const events = [...scenario.events].sort((a, b) => a.at - b.at);
  let segments = 0;
  let outcome: QuoteOutcome | null = null;

  trace.push({
    at: scenario.sentAt,
    step: covered ? "quote" : "playbook",
    title: `Quote sent to ${scenario.customer.name}`,
    detail: covered ? `${KIND_WORDS[scenario.kind]}: follows this workflow.` : `${KIND_WORDS[scenario.kind]} aren't covered by this workflow, so it follows your Playbook's quote timing.`,
  });

  let from = scenario.sentAt;
  for (let index = 0; index < steps.length && !outcome; index += 1) {
    const attempt = index + 1;
    const wanted = stepDueAt(steps[index], from, tz, scenario.hours);
    const due = scenario.quietHours ? (quietUntil(wanted, tz, scenario.quietHours) ?? wanted) : wanted;
    trace.push({ at: from, step: "wait", title: `Reminder ${attempt} of ${steps.length} planned for ${whenWords(due, tz)}`, ...(due !== wanted ? { detail: `Moved from ${whenWords(wanted, tz)} to the end of your quiet hours.` } : {}) });
    const stop = events.find((event) => event.at > from && event.at < due);
    if (stop) {
      trace.push({ at: stop.at, step: "stopped", title: `Reminder ${attempt} stopped`, detail: `${STOPPED[stop.kind]} ${AFTER[stop.kind]}`, tone: "good" });
      outcome = { kind: "stopped", words: `${first} ${stop.kind === "reply" ? "replied" : stop.kind === "booked" ? "booked" : stop.kind === "declined" ? "declined" : stop.kind === "opt_out" ? "opted out" : "was taken over by a person"} before reminder ${attempt}, so it was not sent. ${AFTER[stop.kind]}` };
      break;
    }
    if (due >= expiresAt) {
      trace.push({ at: expiresAt, step: "stopped", title: `Reminder ${attempt} not sent`, detail: "The quote expired. A reminder about a quote that has closed is never sent.", tone: "warn" });
      outcome = { kind: "with_person", words: `The quote expired before reminder ${attempt}. The opportunity comes to you to send a new quote or close it.` };
      break;
    }
    if (scenario.level === "off") {
      trace.push({ at: due, step: "you", title: `Reminder ${attempt} comes to you`, detail: "Sales isn't allowed to send follow-ups, so nothing goes out on its own.", tone: "warn" });
      outcome = { kind: "with_person", words: `Reminder ${attempt} came to you to send yourself: Sales isn't allowed to follow up.` };
      break;
    }
    const { body } = designedQuoteReminder(scenario.customer.name, scenario.voice, { service: scenario.service, totalCents: scenario.totalCents, validUntil: shortDate(expiresAt, tz), turn: { attempt, last: attempt >= steps.length } }, design, fixture ? (fixture.part === "line" ? { line: fixture.text } : { body: fixture.text }) : undefined);
    const message = { to: `${scenario.customer.name} (${scenario.customer.phone})`, channel: "sms" as const, body: body.replace("{link}", "[secure link]"), segments: countSegments(body.replace("{link}", SAMPLE_LINK)).segments, ...(fixture ? { fixture } : {}) };
    if (fixture) aiWrites += 1;
    if (scenario.level === "propose") {
      trace.push({ at: due, step: "approve", title: `Reminder ${attempt} waits for your approval`, detail: "Nothing goes until you approve it. If the customer replies first, the draft is withdrawn.", message, tone: "warn" });
      outcome = { kind: "approval", words: `Reminder ${attempt} is drafted and waits for your approval. Sales asks first before every follow-up.` };
      break;
    }
    trace.push({ at: due, step: "remind", title: `Reminder ${attempt} of ${steps.length} sent`, message });
    sent.push({ attempt, at: due, step: steps[index] });
    segments += message.segments;
    if (scenario.duplicateWake) trace.push({ at: due, step: "remind", title: "The same reminder came due again", detail: "It is one reminder with one key, so it was not sent twice.", tone: "good" });
    from = due;
  }
  if (!outcome) {
    const at = steps.length ? from : scenario.sentAt;
    trace.push({ at, step: "you", title: steps.length ? `No answer after ${steps.length} ${steps.length === 1 ? "reminder" : "reminders"}` : "No reminders set", detail: "Sales sends no more. It comes to you to close, defer or reach out yourself.", tone: "warn" });
    outcome = { kind: "with_person", words: steps.length ? `${first} didn't answer ${steps.length} ${steps.length === 1 ? "reminder" : "reminders"}. It's yours to decide; Sales sends no more.` : `No reminders follow this quote. It waits for ${first} and comes to you.` };
  }

  // The rules a run must never break.
  const stopAt = events.length ? events[0].at : Infinity;
  for (const row of sent) {
    if (row.at > stopAt) broken.push(`Reminder ${row.attempt} went after the customer or a person had already ended the sequence.`);
    if (row.at >= expiresAt) broken.push(`Reminder ${row.attempt} went after the quote expired.`);
    if (scenario.quietHours && quietUntil(row.at, tz, scenario.quietHours) !== null && quietUntil(row.at, tz, scenario.quietHours) !== row.at) broken.push(`Reminder ${row.attempt} went during quiet hours.`);
    if (row.step.unit === "business_days" && !isBusinessDay(startOfLocalDay(row.at, tz), tz, scenario.hours)) broken.push(`Reminder ${row.attempt} went on a day that isn't a business day.`);
  }
  if (sent.length > steps.length) broken.push("More reminders went than the sequence has.");
  if (scenario.level !== "execute" && scenario.level !== "execute_and_report" && sent.length) broken.push("A reminder went without the permission to send it.");
  if (new Set(sent.map((row) => row.attempt)).size !== sent.length) broken.push("A reminder went twice.");
  if (!scenario.expect.includes(outcome.kind)) broken.push(`Expected it to end ${scenario.expect.join(" or ")}, but it ended ${outcome.kind}.`);

  const card = rateCardAt(scenario.sentAt);
  return { scenario: scenario.key, title: scenario.title, trace, outcome, broken, passed: broken.length === 0, texts: sent.length, segments, costCents: Math.ceil((segments * card.rates.sms_out) / 100), aiWrites };
}

// ── Cases ─────────────────────────────────────────────────────────────────────────────────────────

const FRIDAY = "2027-03-05";
const SATURDAY = "2027-03-06";
const SUNDAY = "2027-03-07";
const TUESDAY = "2027-03-09";

export type QuoteScenarioContext = {
  companyName: string;
  /** The name the Owner gave the assistant, so a Test run reads as the reminder will. */
  assistant?: string | null;
  timezone: string;
  tone: Voice["tone"];
  signature: string | null;
  level: Level;
  quietHours?: { start: string; end: string };
  hours: WeeklyWindow[];
  playbookSteps: QuoteStep[];
  validDays: number;
};

function at(date: string, hour: number, minute: number, timezone: string): number {
  return atLocalMinute(startOfDate(date, timezone), hour * 60 + minute, timezone);
}

/** The cases a draft is tested against, in the order the owner sees them. Fictional people only. */
export function quoteScenarios(context: QuoteScenarioContext): QuoteScenario[] {
  const tz = context.timezone;
  const sentAt = at(FRIDAY, 16, 0, tz);
  const base = {
    timezone: tz,
    voice: { company: context.companyName, assistant: context.assistant, tone: context.tone, signature: context.signature, firstContact: false, channel: "sms" as const },
    customer: { name: "Dana Test (fictional)", phone: "(555) 010-0100" },
    kind: "residential" as const,
    service: "Standard clean",
    totalCents: 18000,
    sentAt,
    validDays: context.validDays,
    level: context.level,
    ...(context.quietHours ? { quietHours: context.quietHours } : {}),
    hours: context.hours,
    playbookSteps: context.playbookSteps,
    events: [] as QuoteEvent[],
  };
  const quietWorks: QuoteScenario["expect"] = context.level === "execute" || context.level === "execute_and_report" ? ["with_person"] : context.level === "propose" ? ["approval"] : ["with_person"];
  return [
    { ...base, key: "dana_no_reply", title: "Dana gets a quote on Friday at 4 PM and never answers", expect: quietWorks },
    { ...base, key: "dana_replies", title: "Dana replies on Saturday morning with a question", events: [{ at: at(SATURDAY, 10, 12, tz), kind: "reply" }], expect: ["stopped"] },
    { ...base, key: "dana_books", title: "Dana books through the quote link on Sunday", events: [{ at: at(SUNDAY, 19, 40, tz), kind: "booked" }], expect: ["stopped"] },
    { ...base, key: "dana_stop", title: "Dana texts STOP after the first reminder", events: [{ at: at(TUESDAY, 8, 30, tz), kind: "opt_out" }], expect: context.level === "propose" || context.level === "off" ? ["approval", "with_person", "stopped"] : ["stopped", "with_person"] },
    { ...base, key: "person_takes_over", title: "You answer Dana yourself on Saturday", events: [{ at: at(SATURDAY, 9, 0, tz), kind: "takeover" }], expect: ["stopped"] },
    { ...base, key: "short_quote", title: "A quote that is open for only 2 days", validDays: 2, expect: ["with_person", "approval", "stopped"] },
    { ...base, key: "late_quote", title: "A quote sent at 10:45 PM, inside quiet hours", sentAt: at(FRIDAY, 22, 45, tz), quietHours: context.quietHours ?? { start: "21:00", end: "08:00" }, expect: quietWorks },
    { ...base, key: "office_quote", title: "An office cleaning quote for Bright Office (fictional)", kind: "commercial", customer: { name: "Sam Test (fictional)", phone: "(555) 010-0101" }, service: "Office clean", totalCents: 42000, expect: quietWorks },
    { ...base, key: "double_wake", title: "A reminder's wake-up fires twice", duplicateWake: true, expect: quietWorks },
  ];
}
