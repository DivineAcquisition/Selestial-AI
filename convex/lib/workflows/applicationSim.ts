/**
 * The Test run for "Remind applicants to finish" (docs/workflows/05-application-reminders.md §Test run). A virtual clock
 * walks a fictional application through Recruiter's link and reminders and records every step. It decides with the
 * rules the live path uses: the sending hours (lib/recruiter/outbox.ts#nextSendTime), the reminder's words
 * (lib/recruiter/words.ts#designedFollowUpEmail, with labeled examples where AI would write), the hand-off after the last reminder (lib/recruiter/invitations.ts#followUpSweep)
 * and the check again at the moment a message goes (lib/recruiter/outbox.ts#sendProblem, convex/messaging.ts).
 * convex/workflowsApplicationReminders.test.ts runs the same application through the real functions and checks both agree.
 *
 * Nothing here reads or writes a record, sends, schedules, charges or calls a model: it is a pure function of the
 * scenario. Links are shown as "[secure link]", never a real token.
 */
import { rateCardAt } from "../messagingBilling/rates";
import { nextSendTime } from "../recruiter/outbox";
import { designedFollowUpEmail, followUpEmail } from "../recruiter/words";
import { atLocalMinute, startOfDate } from "../time";
import type { ApplicationFacts, ApplicationReminderSettings } from "./applicationReminders";
import { APPLICATION_REMINDER_SPEC, cleanDesign, STANDARD, type MessageDesign } from "./messageDesign";
import { whenWords } from "./simulate";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type ApplicationEvent = { at: number; kind: "finished" | "question" | "withdrew" | "opt_out" | "takeover" | "role_closed" };

/** The company's own reminder wording, where it set one (Playbook › What Recruiter sends). */
type Templates = Parameters<typeof followUpEmail>[0]["templates"];

export type ApplicationScenario = {
  key: string;
  title: string;
  timezone: string;
  companyName: string;
  fromName: string;
  templates?: Templates;
  role: string;
  applicant: { name: string; email: string };
  arrivesAt: number;
  facts: ApplicationFacts;
  /** Where links aren't automatic: when, in this case, a person sends the prepared link. */
  youSendLinkAt: number;
  events: ApplicationEvent[];
  /** The reminder sweep finds the same reminder due twice, as it runs every half hour. */
  duplicateWake?: boolean;
  expect: ApplicationOutcome["kind"][];
};

export type ApplicationTraceEntry = {
  at: number;
  step: "arrives" | "link" | "send_link" | "wait" | "send_reminder" | "remind" | "finished" | "stopped" | "you";
  title: string;
  detail?: string;
  message?: {
    to: string;
    channel: "email";
    subject: string;
    body: string;
    segments: number;
    /** Where AI would write part of it: the labeled example shown instead. The Test run never calls AI. */
    fixture?: { part: "line" | "body"; text: string };
  };
  tone?: "neutral" | "good" | "warn" | "bad";
};

export type ApplicationOutcome = { kind: "finished" | "stopped" | "with_person" | "approval"; words: string };

export type ApplicationRun = {
  scenario: string;
  title: string;
  trace: ApplicationTraceEntry[];
  outcome: ApplicationOutcome;
  broken: string[];
  passed: boolean;
  texts: number;
  emails: number;
  segments: number;
  costCents: number;
  /** AI writes a live run would be charged for (one per reminder AI writes part of). None is made here. */
  aiWrites: number;
};

/** The wording a run uses: the draft's, or, for settings without any, the Playbook's. */
function designOf(settings: ApplicationReminderSettings, templates: Templates): MessageDesign {
  if (settings.message) return cleanDesign(settings.message);
  return templates?.followUp ? { mode: "exact", subject: templates.followUp.subject, body: templates.followUp.body } : STANDARD;
}

/** Why a reminder is not sent, in the owner's words. The checks are Recruiter's own: lib/recruiter/outbox.ts#sendProblem. */
const STOPPED: Record<ApplicationEvent["kind"], string> = {
  finished: "The application was already submitted.",
  question: "The applicant asked something that has not been answered yet.",
  withdrew: "The applicant withdrew.",
  opt_out: "The applicant asked not to be contacted.",
  takeover: "A person has taken this application over.",
  role_closed: "The role is closed.",
};

const ENDING: Record<ApplicationEvent["kind"], ApplicationOutcome["kind"]> = { finished: "finished", question: "with_person", withdrew: "stopped", opt_out: "stopped", takeover: "stopped", role_closed: "stopped" };

function endWords(event: ApplicationEvent, first: string, timezone: string, before: string): string {
  switch (event.kind) {
    case "finished":
      return `${first} finished the form ${whenWords(event.at, timezone)}, ${before}. Recruiter reads it against the role's requirements and it comes to you: you decide who advances.`;
    case "question":
      return `${first} asked a question ${before}. Reminders wait until it's answered; it comes to you, or to your approved answers.`;
    case "withdrew":
      return `${first} withdrew ${before}. Nothing more is sent.`;
    case "opt_out":
      return `${first} asked not to be contacted ${before}. Nothing more goes to them, by email or by text.`;
    case "takeover":
      return `You took the application over ${before}. Recruiter sends nothing more by itself until you hand it back.`;
    case "role_closed":
      return `The role closed ${before}. No reminder goes for a closed role; the application comes to you.`;
  }
}

/** Runs one scenario against a draft, as publishing would make it. */
export function simulateApplication(settings: ApplicationReminderSettings, scenario: ApplicationScenario): ApplicationRun {
  const tz = scenario.timezone;
  const { facts } = scenario;
  const hours = settings.hours;
  const first = scenario.applicant.name.split(" ")[0];
  const trace: ApplicationTraceEntry[] = [];
  const broken: string[] = [];
  const sent: { attempt: number; at: number }[] = [];
  const events = [...scenario.events].sort((a, b) => a.at - b.at);
  const sendable = (at: number) => nextSendTime(at, tz, facts);
  let outcome: ApplicationOutcome | null = null;

  trace.push({ at: scenario.arrivesAt, step: "arrives", title: `${scenario.applicant.name} applies for ${scenario.role}`, detail: "Through a job board, with one clear address and a clear name." });

  // The link: by itself for a clear application where automatic links are on; otherwise prepared for a person.
  const issuedAt = facts.linksAutomatic ? scenario.arrivesAt : scenario.youSendLinkAt;
  if (!facts.linksAutomatic) trace.push({ at: scenario.arrivesAt, step: "send_link", title: "The application link is prepared for you to send", detail: `Automatic links are off. In this case you send it ${whenWords(scenario.youSendLinkAt, tz)}.`, tone: "warn" });
  const invitedAt = sendable(issuedAt);
  const linkClosesAt = issuedAt + facts.linkTtlDays * DAY;
  trace.push({ at: invitedAt, step: "link", title: `Application link emailed to ${first}`, detail: invitedAt > issuedAt ? `Held for your sending hours, which opened ${whenWords(invitedAt, tz)}. Reminders count from now.` : "Reminders count from now." });

  const stopBetween = (from: number, to: number) => events.find((event) => event.at > from && event.at <= to);
  const parts = { company: scenario.companyName, fromName: scenario.fromName, name: scenario.applicant.name, role: scenario.role, templates: scenario.templates };
  const design = designOf(settings, scenario.templates);
  let aiWrites = 0;
  let from = invitedAt;
  for (let index = 0; index < hours.length && !outcome; index += 1) {
    const attempt = index + 1;
    const due = invitedAt + hours[index] * HOUR;
    trace.push({ at: from, step: "wait", title: `Reminder ${attempt} of ${hours.length} due ${whenWords(due, tz)}` });
    const early = stopBetween(from, due);
    if (early) {
      trace.push({ at: early.at, step: early.kind === "finished" ? "finished" : "stopped", title: `Reminder ${attempt} is never planned`, detail: STOPPED[early.kind], tone: "good" });
      outcome = { kind: ENDING[early.kind], words: endWords(early, first, tz, `before reminder ${attempt}`) };
      break;
    }
    if (due >= linkClosesAt) {
      trace.push({ at: linkClosesAt, step: "you", title: `The link closed before reminder ${attempt}`, detail: "A reminder with a closed link is never sent. Not answering is not a no: it comes to you.", tone: "warn" });
      outcome = { kind: "with_person", words: `${first}'s link closed before reminder ${attempt}. It comes to you to send a new link, reach them another way, or close the application.` };
      break;
    }
    // The reminder's words as live use would write them. Where AI writes part of them, a labeled example stands in.
    const fixture = design.mode === "personalize" ? { part: "line" as const, text: APPLICATION_REMINDER_SPEC.fixtures.line } : design.mode === "instructions" ? { part: "body" as const, text: APPLICATION_REMINDER_SPEC.fixtures.body } : undefined;
    const email = designedFollowUpEmail(parts, design, fixture ? (fixture.part === "line" ? { line: fixture.text } : { body: fixture.text }) : undefined);
    const message = { to: `${scenario.applicant.name} (${scenario.applicant.email})`, channel: "email" as const, subject: email.subject, body: email.body.replace("{link}", "[secure link]"), segments: 0, ...(fixture ? { fixture } : {}) };
    if (fixture) aiWrites += 1;
    if (!facts.remindersAutomatic) {
      trace.push({ at: due, step: "send_reminder", title: `Reminder ${attempt} is prepared for you to send`, detail: "Nothing goes until you choose Send. If they finish first, it can no longer be sent.", message, tone: "warn" });
      outcome = { kind: "approval", words: `Reminder ${attempt} is ready for you to send. Remind applicants is set to ask you first.` };
      break;
    }
    const goes = sendable(due);
    if (goes > due) {
      trace.push({ at: due, step: "wait", title: `Reminder ${attempt} planned, held for your sending hours`, detail: `It goes ${whenWords(goes, tz)}, if nothing has changed by then.` });
      const late = stopBetween(due, goes);
      if (late) {
        trace.push({ at: goes, step: late.kind === "finished" ? "finished" : "stopped", title: `Reminder ${attempt} not sent`, detail: `Checked again just before it went: ${STOPPED[late.kind].toLowerCase()}`, tone: "good" });
        outcome = { kind: ENDING[late.kind], words: endWords(late, first, tz, `while reminder ${attempt} waited for your sending hours, so it was not sent`) };
        break;
      }
      if (goes >= linkClosesAt) {
        trace.push({ at: goes, step: "you", title: `Reminder ${attempt} not sent`, detail: "Checked again just before it went: the link had closed. It comes to you.", tone: "warn" });
        outcome = { kind: "with_person", words: `${first}'s link closed while reminder ${attempt} waited for your sending hours. It comes to you.` };
        break;
      }
    }
    trace.push({ at: goes, step: "remind", title: `Reminder ${attempt} of ${hours.length} emailed`, message });
    sent.push({ attempt, at: goes });
    if (scenario.duplicateWake) trace.push({ at: goes + 30 * MINUTE, step: "remind", title: "The reminder sweep found it due again", detail: "It is one reminder with one key, so it was not sent twice.", tone: "good" });
    from = goes;
  }
  if (!outcome) {
    // After the last reminder: two days for them to finish, or until the link closes (lib/recruiter/invitations.ts#followUpSweep).
    const handOff = Math.min(invitedAt + (hours.at(-1) ?? 0) * HOUR + 2 * DAY, linkClosesAt);
    const last = stopBetween(from, handOff);
    if (last) {
      trace.push({ at: last.at, step: last.kind === "finished" ? "finished" : "stopped", title: last.kind === "finished" ? "The form is finished" : "It stops", detail: STOPPED[last.kind], tone: "good" });
      outcome = { kind: ENDING[last.kind], words: endWords(last, first, tz, hours.length ? `after ${hours.length === 1 ? "the reminder" : `${hours.length} reminders`}` : "with no reminder") };
    } else {
      trace.push({ at: Math.max(handOff, from), step: "you", title: hours.length ? `No finished form after ${hours.length} ${hours.length === 1 ? "reminder" : "reminders"}` : "No finished form", detail: "Recruiter sends no more. Not answering is not a no: you decide to send a new link, reach them another way, or close it.", tone: "warn" });
      outcome = { kind: "with_person", words: `${first} didn't finish ${hours.length ? `after ${hours.length} ${hours.length === 1 ? "reminder" : "reminders"}` : "the form"}. It comes to you; silence is never treated as a no.` };
    }
  }

  // The rules a run must never break.
  const stopAt = events.length ? events[0].at : Infinity;
  for (const row of sent) {
    if (row.at >= stopAt) broken.push(`Reminder ${row.attempt} went after the form was finished or the sequence had ended.`);
    if (row.at >= linkClosesAt) broken.push(`Reminder ${row.attempt} went after the link closed.`);
    if (sendable(row.at) !== row.at) broken.push(`Reminder ${row.attempt} went outside your sending hours.`);
  }
  if (sent.length > hours.length) broken.push("More reminders went than the workflow has.");
  if (!facts.remindersAutomatic && sent.length) broken.push("A reminder went by itself while reminders ask you first.");
  if (new Set(sent.map((row) => row.attempt)).size !== sent.length) broken.push("A reminder went twice.");
  if (!scenario.expect.includes(outcome.kind)) broken.push(`Expected it to end ${scenario.expect.join(" or ")}, but it ended ${outcome.kind}.`);

  const card = rateCardAt(scenario.arrivesAt);
  // The link and each reminder are emails; nothing is texted to an applicant who hasn't agreed to texts.
  const emails = 1 + sent.length;
  return { scenario: scenario.key, title: scenario.title, trace, outcome, broken, passed: broken.length === 0, texts: 0, emails, segments: 0, costCents: Math.ceil((emails * card.rates.email_out) / 100), aiWrites };
}

// ── Cases ─────────────────────────────────────────────────────────────────────────────────────────

const MONDAY = "2027-03-01";
const TUESDAY = "2027-03-02";
const THURSDAY = "2027-03-04";
const FRIDAY = "2027-03-05";
const SUNDAY = "2027-03-07";

export type ApplicationScenarioContext = { companyName: string; fromName: string; timezone: string; templates?: Templates; facts: ApplicationFacts };

function at(date: string, hour: number, minute: number, timezone: string): number {
  return atLocalMinute(startOfDate(date, timezone), hour * 60 + minute, timezone);
}

/** The cases a draft is tested against, in the order the owner sees them. Fictional people only. */
export function applicationScenarios(context: ApplicationScenarioContext): ApplicationScenario[] {
  const tz = context.timezone;
  const arrivesAt = at(MONDAY, 10, 0, tz);
  const base = {
    timezone: tz,
    companyName: context.companyName,
    fromName: context.fromName,
    templates: context.templates,
    role: "House Cleaner (sample role)",
    applicant: { name: "Maria Test (fictional)", email: "maria.test@example.test" },
    arrivesAt,
    facts: context.facts,
    youSendLinkAt: at(MONDAY, 10, 30, tz),
    events: [] as ApplicationEvent[],
  };
  const quiet: ApplicationScenario["expect"] = context.facts.remindersAutomatic ? ["with_person"] : ["approval", "with_person"];
  // A case that ends before any reminder is due ends the same way under every setting.
  const either = (kind: ApplicationOutcome["kind"]): ApplicationScenario["expect"] => [kind, "approval"];
  return [
    { ...base, key: "maria_never_finishes", title: "Maria applies on Monday morning and never finishes", expect: quiet },
    { ...base, key: "maria_finishes", title: "Maria finishes the form on Monday afternoon", events: [{ at: at(MONDAY, 15, 20, tz), kind: "finished" }], expect: ["finished"] },
    {
      ...base,
      key: "maria_finishes_on_sunday",
      title: "Maria is sent the link on Friday and finishes on Sunday, while a reminder waits for Monday",
      arrivesAt: at(FRIDAY, 10, 0, tz),
      youSendLinkAt: at(FRIDAY, 10, 30, tz),
      events: [{ at: at(SUNDAY, 14, 0, tz), kind: "finished" }],
      expect: either("finished"),
    },
    { ...base, key: "maria_asks", title: "Maria asks about pay on Tuesday instead of finishing", events: [{ at: at(TUESDAY, 9, 30, tz), kind: "question" }], expect: either("with_person") },
    { ...base, key: "maria_stop", title: "Maria asks not to be contacted on Tuesday", events: [{ at: at(TUESDAY, 9, 45, tz), kind: "opt_out" }], expect: either("stopped") },
    { ...base, key: "person_takes_over", title: "You call Maria yourself on Tuesday and take it over", events: [{ at: at(TUESDAY, 9, 15, tz), kind: "takeover" }], expect: either("stopped") },
    { ...base, key: "role_closes", title: "The role closes on Tuesday morning", events: [{ at: at(TUESDAY, 8, 0, tz), kind: "role_closed" }], expect: either("stopped") },
    { ...base, key: "late_application", title: "Maria applies on Thursday at 9:40 PM, outside your sending hours", arrivesAt: at(THURSDAY, 21, 40, tz), youSendLinkAt: at(FRIDAY, 9, 5, tz), expect: quiet },
    { ...base, key: "short_link", title: "A link that works for only 2 days", facts: { ...context.facts, linkTtlDays: 2 }, expect: ["with_person", "approval"] },
    { ...base, key: "double_wake", title: "The reminder sweep finds the same reminder twice", duplicateWake: true, expect: quiet },
  ];
}
