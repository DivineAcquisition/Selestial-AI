/**
 * The three repeat-business sequences: who each is for, what it says and when it stops. Pure. Each becomes one workflow
 * in Workflow Builder with exactly these words, so editing a message here and publishing changes what is sent, and nothing
 * else sends it. None of them names a price or a discount.
 */
import { NEVER_OFFERED } from "../retention/returnOfferRule";
import type { Condition, Definition, Step } from "../workflows/custom/types";
import type { ProgramKey } from "./plan";

/** The win-back sequence's workflow. Its messages are marketing (lib/workflows/custom/effects.ts). */
export const WIN_BACK = "launch_win_back";

export type ProgramMessage = { step: string; subject: string; body: string };
export type Program = { key: ProgramKey; messages: ProgramMessage[]; timing: Record<string, number> };

const EVERY: Record<string, string> = { weekly: "every week", biweekly: "every two weeks", monthly: "every month" };

export function startingProgram(key: ProgramKey, input: { cadence: string | null; lapseDays: number | null }): Program {
  const again = input.cadence ? ` We can come back ${EVERY[input.cadence]}, or whatever suits you.` : "";
  switch (key) {
    case "first_clean":
      return { key, timing: { waitDays: 1, offerDays: 2 }, messages: [{ step: "check", subject: "How was your clean?", body: "Hi {first_name}, it's {company}. Thank you for having us. Is there anything we should have done differently? Reply here and it comes straight to us." }] };
    case "protect_recurring":
      return { key, timing: { dueHours: 24, seenWithinDays: 45 }, messages: [] };
    case "win_back":
      return { key, timing: { lapseDays: Math.max(46, input.lapseDays ?? 60), followUpDays: 7 }, messages: [
        { step: "write", subject: "Would you like us back?", body: `Hi {first_name}, it's {company}. It's been a while since we last cleaned for you.${again} If you'd like us back, reply here and we'll find a time.` },
        { step: "again", subject: "Still happy to help", body: "Hi {first_name}, it's {company} again. If you'd like a clean, reply here and we'll find a time. If not, no need to do anything." },
      ] };
  }
}

export const LIMITS = { waitDays: [1, 14], offerDays: [1, 14], dueHours: [1, 72], seenWithinDays: [15, 45], lapseDays: [46, 365], followUpDays: [3, 30] } as const;

/** What is wrong with an edited sequence, in words, or null. */
export function programProblem(program: Program): string | null {
  for (const [key, value] of Object.entries(program.timing)) {
    const limit = LIMITS[key as keyof typeof LIMITS];
    if (!limit) return "That timing isn't part of this sequence.";
    if (!Number.isInteger(value) || value < limit[0] || value > limit[1]) return `Choose a whole number from ${limit[0]} to ${limit[1]}.`;
  }
  for (const message of program.messages) {
    if (message.body.trim().length < 20) return "Write the message you'd want a customer to read.";
    if (message.body.length > 600 || message.subject.length > 80) return "Keep the message under 600 characters and the subject under 80.";
    if (NEVER_OFFERED.test(`${message.subject} ${message.body}`)) return "Leave out prices, discounts and anything free. Those follow the prices you approve.";
    const unknown = [...message.body.matchAll(/\{(\w+)\}/g)].map((row) => row[1]).find((row) => row !== "first_name" && row !== "company");
    if (unknown) return `{${unknown}} isn't something Selestial can fill in here.`;
  }
  return null;
}

const OFFICE = { fromMinute: 540, untilMinute: 1020, days: [1, 2, 3, 4, 5] };
const is = (fact: string, value: string | boolean): Condition => ({ fact, op: "is", value });
const all = (...conditions: Condition[]) => ({ match: "all" as const, conditions });
const done: Step = { id: "done", kind: "end", outcome: "done" };
const act = (id: string, action: string, next: string, title: string, inputs: Record<string, string | number>, message?: ProgramMessage): Step => ({ id, kind: "action", action, control: "automatic", next, onFailure: "person", title, inputs, ...(message ? { message: { mode: "exact", subject: message.subject, body: message.body } } : {}) }) as Step;

export function programWorkflow(program: Program): { template: string; name: string; about: string; definition: Definition } {
  const say = (step: string) => program.messages.find((row) => row.step === step)!;
  const t = program.timing;
  switch (program.key) {
    case "first_clean":
      return { template: "launch_first_clean", name: "First clean to repeat booking", about: "Each finished one-time visit from now on.", definition: {
        trigger: { key: "visit_reported_done", only: all(is("recurring", false)) }, start: "wait",
        steps: [
          { id: "wait", kind: "wait", wait: { amount: t.waitDays, unit: "days" }, next: "check" },
          act("check", "retention.check_in", "pause", "Ask how it went", { channel: "best" }, say("check")),
          { id: "pause", kind: "wait", wait: { amount: t.offerDays, unit: "days" }, next: "kind" },
          { id: "kind", kind: "check", title: "Is this a home?", when: all(is("work_kind", "home")), yes: "offer", no: "review", unknown: "review" },
          act("offer", "team.ask_agent", "done", "Ask Retention to offer a plan", { agent: "retention", note: "If this client was happy and has no plan, offer a regular schedule at the standard price. No discount." }),
          act("review", "team.open_task", "done", "Set up a service review", { title: "Set up a service review with this client", note: "Call the person who decides on their cleaning. Ask how the visit went and what they need next.", due_hours: 48 }),
          done,
        ],
        settings: { stopWhen: ["open_complaint", "replied"], maxMessages: 1, endAfterDays: 30, again: false, window: OFFICE },
      } };
    case "protect_recurring":
      return { template: "launch_protect_recurring", name: "Protect recurring customers", about: "Each current client who shows signs of leaving, from now on.", definition: {
        trigger: { key: "client_at_risk", only: all({ fact: "days_since_visit", op: "at_most", value: t.seenWithinDays }) }, start: "complaint",
        steps: [
          { id: "complaint", kind: "check", title: "Do they have an open complaint?", when: all(is("open_complaint", true)), yes: "care", no: "call", unknown: "care" },
          act("care", "team.hand_off", "done", "Care sorts out the concern first", { queue: "customer_care", note: "This client may be leaving and has a concern open. Put that right before anyone offers them anything.", due_hours: Math.min(24, t.dueHours) }),
          act("call", "team.open_task", "done", "Call them", { title: "This client may be leaving", note: "Open the client to see what Retention noticed. Call them, ask how things are going, and fix what you can.", due_hours: t.dueHours }),
          done,
        ],
        settings: { stopWhen: [], maxMessages: 0, endAfterDays: 14, again: false },
      } };
    case "win_back":
      return { template: WIN_BACK, name: "Win back past customers", about: "Each client who has been away that long, when Retention notices them from now on.", definition: {
        trigger: { key: "client_at_risk", only: all({ fact: "days_since_visit", op: "at_least", value: t.lapseDays }) }, start: "write",
        steps: [
          act("write", "retention.check_in", "wait", "Write to them", { channel: "best" }, say("write")),
          { id: "wait", kind: "wait", wait: { amount: t.followUpDays, unit: "days" }, next: "again" },
          act("again", "retention.check_in", "done", "One follow-up", { channel: "best" }, say("again")),
          done,
        ],
        settings: { stopWhen: ["visit_ahead", "open_complaint", "replied"], maxMessages: 2, endAfterDays: 45, again: false, window: OFFICE },
      } };
  }
}
