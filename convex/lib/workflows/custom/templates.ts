/**
 * Starting points for a cleaning company. Copying one makes a draft that belongs to the company and nothing
 * more: it is tested and published like any other.
 *
 * `ready`: every step is something Selestial does today, and templates.test.ts runs the whole test on it. `future`:
 * something it needs isn't there yet, and `needs` says what happens for that work today. A future one can't be copied.
 */
import { CALLOUT_COVER, COMMERCIAL_FOLLOW_UP, RECRUITER_REMINDER } from "./fixtures";
import type { Condition, Definition, Step } from "./types";

export const TEMPLATE_GROUPS = ["Sales", "Operations", "Recruiting", "Retention and care"] as const;
export type Template = { key: string; group: (typeof TEMPLATE_GROUPS)[number]; name: string; description: string } & ({ status: "ready"; definition: Definition } | { status: "future"; needs: string });

const OFFICE = { fromMinute: 540, untilMinute: 1020, days: [1, 2, 3, 4, 5] };
const is = (fact: string, value: string | boolean): Condition => ({ fact, op: "is", value });
const all = (...conditions: Condition[]) => ({ match: "all" as const, conditions });
const wait = (id: string, amount: number, unit: "minutes" | "hours" | "days" | "business_days", next: string): Step => ({ id, kind: "wait", wait: { amount, unit }, next });
const act = (id: string, action: string, next: string, more: Partial<Extract<Step, { kind: "action" }>> = {}): Step => ({ id, kind: "action", action, control: "automatic", next, onFailure: "person", ...more });
const task = (id: string, title: string, note: string, due_hours: number, next = "done"): Step => act(id, "team.open_task", next, { title, inputs: { title, note, due_hours } });
const askAgent = (id: string, agent: string, title: string, note: string, next = "done"): Step => act(id, "team.ask_agent", next, { title, inputs: { agent, note, then: "go_on" } });
const done = (note?: string): Step => ({ id: "done", kind: "end", outcome: "done", ...(note ? { note } : {}) });
const person = (note: string): Step => ({ id: "person", kind: "end", outcome: "person", note });
const flow = (key: string, stopWhen: string[], steps: Step[], settings: Partial<Definition["settings"]> = {}, only?: ReturnType<typeof all>): Definition => ({
  trigger: { key, ...(only ? { only } : {}) },
  start: steps[0].id,
  steps,
  settings: { stopWhen, maxMessages: 0, endAfterDays: 30, again: false, ...settings },
});

/** When a client may hear about a visit: never early in the morning or late at night. */
const VISIT_WINDOW = { fromMinute: 450, untilMinute: 1230, days: [0, 1, 2, 3, 4, 5, 6] };
const visitText = (id: string, next: string, title: string, subject: string, body: string): Step => act(id, "care.message_client", next, { title, inputs: { channel: "best" }, message: { mode: "exact", subject, body } });
/**
 * The day before, usually that evening: is the visit still good, and how does the crew get in? A locked door is a lost
 * visit. A building's contact is asked who lets the crew in, a regular client whether the plan is the same as last time.
 */
const dayBefore = (next: string): Step[] => [
  { id: "soon", kind: "wait_for", title: "Wait until the day before", until: all({ fact: "hours_until", op: "at_most", value: 18 }), within: { amount: 90, unit: "days" }, happened: "time", timedOut: "done" },
  { id: "time", kind: "check", title: "Is there still time to remind them?", when: all({ fact: "hours_until", op: "at_least", value: 3 }), yes: "building", no: "done", unknown: "person" },
  { id: "building", kind: "check", title: "Is it a business?", when: all(is("work_kind", "commercial")), yes: "remind_site", no: "regular", unknown: "remind" },
  { id: "regular", kind: "check", title: "Is it part of a plan?", when: all(is("recurring", true)), yes: "remind_regular", no: "remind", unknown: "remind" },
  visitText("remind", next, "Remind the client", "Your visit with {company}", "Hi {first_name}, it's {sender}. Still good for your {service} visit {visit_day}, arriving {arrival}? Will someone be home, or is there another way for us to get in?"),
  visitText("remind_regular", next, "Remind a regular client", "Your visit with {company}", "Hi {first_name}, it's {sender}. Still good for {visit_day}, arriving {arrival}? Same plan for getting in as last time?"),
  visitText("remind_site", next, "Remind the site contact", "Your visit with {company}", "Hi {first_name}, it's {sender}. Confirming your {service} visit {visit_day}, arriving {arrival}. Will someone let the crew in, or is there an after-hours entry process?"),
];

export const TEMPLATES: readonly Template[] = [
  // ── Sales ──
  {
    key: "respond_to_inquiry",
    group: "Sales",
    name: "Respond to a new inquiry",
    description: "Sales works on it at once. If nobody has answered within an hour, a person is told.",
    status: "ready",
    definition: flow("inquiry_received", ["quoted"], [
      askAgent("answer", "sales", "Ask Sales to answer", "Answer this inquiry, ask only for what a quote still needs, and send the quote when the rules allow it.", "answered"),
      { id: "answered", kind: "wait_for", title: "Wait for an answer to go out", until: all(is("answered", true)), within: { amount: 1, unit: "hours" }, happened: "done", timedOut: "late" },
      task("late", "Nobody has answered this inquiry", "It has been an hour. Call or write to them yourself.", 1),
      done(),
    ]),
  },
  {
    key: "follow_up_open_quote",
    group: "Sales",
    name: "Follow up on an open quote",
    description: "Two reminders, a day and then three working days later. Stops when they reply, book or say no.",
    status: "ready",
    definition: flow(
      "quote_sent",
      ["replied"],
      [
        wait("wait1", 24, "hours", "first"),
        act("first", "sales.send_quote_follow_up", "wait2", { title: "First follow-up" }),
        wait("wait2", 3, "business_days", "second"),
        act("second", "sales.send_quote_follow_up", "wait3", { title: "Second follow-up" }),
        wait("wait3", 3, "business_days", "call"),
        task("call", "Decide what to do with this quote", "Two follow-ups went without an answer. Call them, or close it.", 48),
        done(),
      ],
      { maxMessages: 2, window: OFFICE },
    ),
  },
  {
    key: "commercial_proposal_follow_up",
    group: "Sales",
    name: "Follow up on a commercial proposal",
    description: "At most two emails, 9 am to 5 pm. Anything above $2,000 waits for your approval.",
    status: "ready",
    definition: COMMERCIAL_FOLLOW_UP,
  },
  {
    key: "schedule_walkthrough",
    group: "Sales",
    name: "Schedule a commercial walkthrough",
    description: "Sales offers times for new commercial inquiries. A person steps in if none is agreed in two working days.",
    status: "ready",
    definition: flow(
      "inquiry_received",
      ["quoted"],
      [
        askAgent("offer", "sales", "Ask Sales to offer times", "This is a commercial inquiry. Offer a walkthrough at times the calendar really has open, and book the one they choose.", "wait"),
        wait("wait", 2, "business_days", "check"),
        task("check", "Is the walkthrough booked?", "Check the conversation. If no time is agreed, call them.", 8),
        done(),
      ],
      {},
      all(is("work_kind", "commercial")),
    ),
  },
  { key: "recover_booking", group: "Sales", name: "Recover an incomplete booking", description: "Remind someone who started booking online and stopped.", status: "future", needs: "Workflows can't start from an unfinished booking yet. Your booking page already sends its own recovery message when you turn it on in Booking forms." },
  {
    key: "offer_recurring",
    group: "Sales",
    name: "Offer recurring service",
    description: "Two days after a good one-time visit, Retention offers a plan at your standard price.",
    status: "ready",
    definition: flow(
      "visit_reported_done",
      ["open_complaint", "replied"],
      [wait("wait", 2, "days", "offer"), askAgent("offer", "retention", "Ask Retention to offer a plan", "If this client was happy with the visit and has no plan, offer a recurring plan at the standard price. No discount."), done()],
      {},
      all(is("recurring", false), is("work_kind", "home")),
    ),
  },

  // ── Operations ──
  { key: "find_replacement", group: "Operations", name: "Find replacement coverage", description: "When a cleaner calls out, Dispatch asks the next eligible one, ten minutes each. You approve the client's update.", status: "ready", definition: CALLOUT_COVER },
  {
    key: "request_acceptance",
    group: "Operations",
    name: "Request job acceptance",
    description: "Dispatch asks cleaners about a new visit. You hear if it is still open a day before.",
    status: "ready",
    definition: flow("visit_booked", [], [
      { id: "filled", kind: "wait_for", title: "Wait for a cleaner to accept", until: { match: "any", conditions: [is("staffed", true), { fact: "hours_until", op: "at_most", value: 24 }] }, within: { amount: 60, unit: "days" }, happened: "ok", timedOut: "open" },
      { id: "ok", kind: "check", title: "Did someone accept?", when: all(is("staffed", true)), yes: "done", no: "open", unknown: "person" },
      task("open", "This visit still has no cleaner", "It is a day away or less. Offer it to someone yourself, or call the client.", 2),
      done(),
      person("Check who is on this visit."),
    ], { endAfterDays: 90 }),
  },
  {
    key: "remind_visit",
    group: "Operations",
    name: "Remind a customer of a visit",
    description: "One text or email the day before: is the visit still good, and how does the crew get in?",
    status: "ready",
    definition: flow("visit_booked", [], [...dayBefore("done"), done(), person("The visit's time couldn't be read.")], { maxMessages: 1, endAfterDays: 120, window: VISIT_WINDOW }),
  },
  {
    key: "visit_reminders",
    group: "Operations",
    name: "Remind a customer at each step",
    description: "A heads-up three days before a one-time visit, the day-before check, and one short text that morning if they haven't answered. Use this or the single reminder, not both.",
    status: "ready",
    definition: flow(
      "visit_booked",
      [],
      [
        { id: "early", kind: "wait_for", title: "Wait until three days before", until: all({ fact: "hours_until", op: "at_most", value: 72 }), within: { amount: 90, unit: "days" }, happened: "once", timedOut: "done" },
        { id: "once", kind: "check", title: "Is it a one-time visit with time to change plans?", when: all(is("recurring", false), { fact: "hours_until", op: "at_least", value: 48 }), yes: "headsup", no: "soon", unknown: "soon" },
        visitText("headsup", "soon", "Give them a heads-up", "Your visit with {company} is coming up", "Hi {first_name}, it's {sender}. A heads up that your {service} visit is {visit_day}, arriving {arrival}. If your plans have changed, just reply and we'll find another day."),
        ...dayBefore("answer"),
        { id: "answer", kind: "wait_for", title: "Wait for their answer", until: { match: "any", conditions: [is("replied", true), { fact: "hours_until", op: "at_most", value: 3 }] }, within: { amount: 2, unit: "days" }, happened: "heard", timedOut: "done" },
        { id: "heard", kind: "check", title: "Did they answer?", when: all(is("replied", true)), yes: "done", no: "morning", unknown: "done" },
        visitText("morning", "done", "Check once that morning", "Your visit today with {company}", "Morning {first_name}! It's {sender}, making sure today still works. We'll arrive {arrival}. If you have pets, a back room or the yard is perfect."),
        done(),
        person("The visit's time couldn't be read."),
      ],
      { maxMessages: 3, endAfterDays: 120, window: VISIT_WINDOW },
    ),
  },
  {
    key: "check_arrival",
    group: "Operations",
    name: "Check cleaner arrival",
    description: "If nobody has checked in 20 minutes after the start, a person is told.",
    status: "ready",
    definition: flow("visit_booked", [], [
      { id: "start", kind: "wait_for", title: "Wait for the visit to start", until: { match: "any", conditions: [is("arrived", true), { fact: "hours_until", op: "at_most", value: 0 }] }, within: { amount: 90, unit: "days" }, happened: "grace", timedOut: "done" },
      { id: "grace", kind: "wait_for", title: "Give them 20 minutes", until: all(is("arrived", true)), within: { amount: 20, unit: "minutes" }, happened: "done", timedOut: "late" },
      task("late", "Nobody has checked in", "The visit started 20 minutes ago. Call the cleaner, then the client.", 1),
      done(),
    ], { endAfterDays: 120 }),
  },
  {
    key: "review_work",
    group: "Operations",
    name: "Review completed work",
    description: "Quality looks at each visit reported done. An open complaint goes to a person instead.",
    status: "ready",
    definition: flow("visit_reported_done", [], [
      { id: "complaint", kind: "check", title: "Is there an open complaint?", when: all(is("open_complaint", true)), yes: "look", no: "review", unknown: "look" },
      askAgent("review", "quality", "Ask Quality to review it", "Review this visit against the standard that applied. Ask only for evidence that is missing."),
      task("look", "Look at this visit yourself", "The client has an open complaint. Read it before anyone approves the work.", 8),
      done(),
    ]),
  },

  // ── Recruiting ──
  { key: "remind_applicants", group: "Recruiting", name: "Remind unfinished applicants", description: "One email, a day after the link went, if they can still finish. Never decides anything about hiring.", status: "ready", definition: RECRUITER_REMINDER },
  { key: "invite_applicant", group: "Recruiting", name: "Invite a reviewed applicant", description: "Send interview times to someone you decided to interview.", status: "future", needs: "Workflows can't start from your hiring decision yet. Recruiter sends the invitation when you choose “Invite to interview” on the applicant." },
  { key: "remind_interview", group: "Recruiting", name: "Remind about an interview", description: "A reminder before the interview they booked.", status: "future", needs: "Workflows can't start from an interview time yet. Recruiter already sends a reminder for every interview it books." },
  { key: "start_onboarding", group: "Recruiting", name: "Start cleaner onboarding", description: "Begin the checklist when a hire accepts.", status: "future", needs: "Workflows can't start from an accepted offer yet. Recruiter opens onboarding when an offer is accepted." },
  { key: "missing_documents", group: "Recruiting", name: "Request missing documents", description: "Ask a new cleaner for what is still missing.", status: "future", needs: "Workflows can't read onboarding documents yet. Recruiter's onboarding reminders already ask for them." },

  // ── Retention and care ──
  {
    key: "reengage",
    group: "Retention and care",
    name: "Re-engage inactive customers",
    description: "A friendly check-in when a client shows signs of leaving. No offer goes without a person.",
    status: "ready",
    definition: flow(
      "client_at_risk",
      ["visit_ahead", "open_complaint", "replied"],
      [
        act("write", "retention.check_in", "wait", { title: "Check in", inputs: { channel: "best" }, message: { mode: "exact", subject: "Checking in from {company}", body: "Hi {first_name}, it's {company}. We haven't cleaned for you in a little while and wanted to check in. Is there anything we could do better? Just reply here." } }),
        wait("wait", 5, "business_days", "call"),
        task("call", "Call this client", "They haven't answered the check-in. A short call often finds out why.", 48),
        done(),
      ],
      { maxMessages: 1, window: OFFICE },
    ),
  },
  {
    key: "recover_experience",
    group: "Retention and care",
    name: "Recover a negative experience",
    description: "A complaint goes to Quality to find out what happened, and a person hears if it is still open in a day.",
    status: "ready",
    definition: flow(
      "client_request_opened",
      [],
      [
        act("quality", "team.hand_off", "wait", { title: "Quality looks into it", inputs: { queue: "quality", note: "A client complained. Find out what happened on the visit and what would put it right.", due_hours: 8 } }),
        { id: "wait", kind: "wait_for", title: "Wait for it to be resolved", until: all(is("resolved", true)), within: { amount: 24, unit: "hours" }, happened: "done", timedOut: "call" },
        task("call", "This complaint is still open", "It has been a day. Call the client yourself. Only you decide on a refund or a credit.", 4),
        done(),
      ],
      {},
      all(is("category", "complaint")),
    ),
  },
  {
    key: "check_in_recurring",
    group: "Retention and care",
    name: "Check on a recurring client",
    description: "A short message the day after a visit on a plan, at most one for each visit.",
    status: "ready",
    definition: flow(
      "visit_reported_done",
      ["open_complaint", "replied"],
      [
        wait("wait", 1, "days", "write"),
        act("write", "retention.check_in", "done", { title: "Check in", inputs: { channel: "best" }, message: { mode: "exact", subject: "How was your visit?", body: "Hi {first_name}, it's {company}. How was your last visit? If anything wasn't right, reply here and we'll look into it." } }),
        done(),
      ],
      { maxMessages: 1, window: OFFICE },
      all(is("recurring", true)),
    ),
  },
  {
    key: "ask_referral",
    group: "Retention and care",
    name: "Request a referral",
    description: "A week after feedback, a client with no open complaint gets a referral request you approve.",
    status: "ready",
    definition: flow(
      "client_feedback_received",
      ["open_complaint", "replied"],
      [
        wait("wait", 7, "days", "happy"),
        { id: "happy", kind: "ask", title: "Was the feedback good?", question: "This client left feedback last week. Was it good enough to ask them for a referral?", within: { amount: 3, unit: "days" }, approved: "write", declined: "done", timedOut: "done" },
        act("write", "retention.check_in", "done", { title: "Ask for a referral", inputs: { channel: "best" }, message: { mode: "exact", subject: "A small favor", body: "Hi {first_name}, thank you for choosing {company}. If you know someone who could use a cleaner, we'd be glad to help them too. Just reply with their name." }, control: "approval" }),
        done(),
      ],
      { maxMessages: 1, window: OFFICE },
    ),
  },
  { key: "anniversary", group: "Retention and care", name: "Recognize a customer anniversary", description: "Thank a client on the day they started with you.", status: "future", needs: "Workflows can't start on a date yet. Ask Retention in chat which clients have been with you a year." },
];

export const templateOf = (key: string): Template | undefined => TEMPLATES.find((row) => row.key === key);
