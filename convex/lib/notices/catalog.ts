/**
 * What a company can tell its customers, its cleaners and its own office about a visit, a booking or a plan, and who owns
 * each one (docs/notifications/00-architecture.md). One list, read by the sender, Settings › Notifications, the previews
 * and the tests.
 *
 * Two kinds of row:
 *   rule     sent by convex/lib/notices, from the words here or the company's own published ones
 *   managed  already sent by another part of Selestial. Shown so the office can see it, with where it is changed. Nothing
 *            here sends it a second time.
 *
 * Pure: no database, safe to load in the browser.
 */
import { v } from "convex/values";

import type { Claim } from "../workflows/custom/claims";

export const NOTICE_AUDIENCES = ["customer", "cleaner", "office"] as const;
export type NoticeAudience = (typeof NOTICE_AUDIENCES)[number];
export type NoticeChannel = "sms" | "email";

export const RULE_KEYS = [
  "booking_confirmed",
  "visit_moved",
  "visit_cancelled",
  "plan_changed",
  "reminder_early",
  "reminder_day_before",
  "reminder_morning",
  "reminder_arrival",
  "on_the_way",
  "running_late",
  "arrived",
  "visit_summary",
  "booking_recovery",
  "hold_expiring",
  "hold_released",
  "assignment_email",
  "completion_missing",
  "report_approved",
  "pay_sent",
  "pay_problem",
  "office_request",
  "office_urgent_request",
  "office_booking_confirmed",
  "office_update_overdue",
] as const;
export type RuleKey = (typeof RULE_KEYS)[number];
export const ruleKeyValidator = v.union(...RULE_KEYS.map((key) => v.literal(key)));
export const isRuleKey = (value: string): value is RuleKey => (RULE_KEYS as readonly string[]).includes(value);

/** What a template may name. Each value is worked out from the record by the server; a template can't bring one of its own. */
export const VARIABLES = {
  first_name: "The person's first name, or \u201cthere\u201d when the record has none",
  company: "Your public business name",
  service: "The service on the visit",
  when: "The day and arrival window, on the visit's own clock",
  old_when: "The day and time before the change",
  day: "The day of the visit",
  window: "The arrival window, without the day",
  time: "The time it happened",
  eta: "The latest arrival estimate",
  who: "Who is on the way: \u201cYour cleaner is\u201d, or \u201cOne of your 3 cleaners is\u201d",
  arrival: "When they expect to arrive",
  change: "What changed in the plan, with its dates",
  paid: "What the record says was paid and what is left",
  deadline: "When the held time ends",
  link: "The person's own private link. It is made as the message goes",
} as const;
export type Variable = keyof typeof VARIABLES;

export type Words = {
  sms: string;
  subject: string;
  preheader: string;
  email: string;
  /** What the email's one button is called. Empty when there is nowhere to go. */
  action: string;
};

export type Timing = {
  /** "before" the visit starts, or "after" something happened. */
  when: "before" | "after";
  /** What the minutes are counted from, for the screen. */
  from: string;
  minutes: number;
  min: number;
  max: number;
};

export type RuleInfo = {
  audience: NoticeAudience;
  label: string;
  /** What makes it go, in one sentence. */
  trigger: string;
  channels: readonly NoticeChannel[];
  defaults: { enabled: boolean; sms: boolean; email: boolean; /** "first": the first channel that may go. "both": each on its own. */ mode: "first" | "both" };
  timing?: Timing;
  /** If it can't go, or nobody knows whether it went, a person in the office is asked to act. */
  critical: boolean;
  /** A workflow that has this work for a visit keeps it: this rule stands aside for that visit. */
  claim?: Claim;
  /** The agent permission that decides whether it waits for a person. Without one it simply goes. */
  permission?: string;
  /** Category for the sending policy. */
  marketing?: boolean;
  variables: readonly Variable[];
  /** A template without these would leave out the point of the message. */
  required: readonly Variable[];
  words?: Words;
  /** Who it never goes to, or when it is held back, for the detail panel. */
  notes: readonly string[];
};

const VISIT: readonly Variable[] = ["first_name", "company", "service", "when", "day", "window", "link"];
const HI = "Hi {first_name}, {company} here.";

export const RULES: Record<RuleKey, RuleInfo> = {
  // ── Customers ─────────────────────────────────────────────────────────────────────────────────
  booking_confirmed: {
    audience: "customer",
    label: "Booking confirmed, by text",
    trigger: "A booking is confirmed and anything due up front is paid. The email is sent as it always was; this adds a text.",
    channels: ["sms"],
    defaults: { enabled: false, sms: true, email: false, mode: "first" },
    critical: false,
    variables: [...VISIT, "paid"],
    required: ["company", "when"],
    words: { sms: "Hi {first_name}, your {service} with {company} is confirmed for {when}. Manage your visit: {link}", subject: "", preheader: "", email: "", action: "" },
    notes: ["Only to someone who agreed to texts about their booking.", "Never before the booking is confirmed on the record."],
  },
  visit_moved: {
    audience: "customer",
    label: "Visit moved",
    trigger: "A visit gets a new day or time. When a person moves it, they see the exact message first and choose.",
    channels: ["sms", "email"],
    defaults: { enabled: true, sms: true, email: true, mode: "first" },
    critical: true,
    variables: [...VISIT, "old_when"],
    required: ["company", "when"],
    words: {
      sms: `${HI} Your {service} has moved from {old_when} to {when}. If that doesn't work, tell us here: {link}`,
      subject: "Your {service} with {company} has moved to {day}",
      preheader: "New time: {when}.",
      email: "Hi {first_name},\n\nYour {service} with {company} has moved. It was {old_when}.\n\nThe new time is {when}.\n\nIf that doesn't work for you, open your visit and ask for another time.\n{link}",
      action: "Review updated time",
    },
    notes: ["A second move is a new message. Anything still waiting about the old time is dropped.", "When Care made the change at the client's own request, Care's reply is the notice and this one stands aside."],
  },
  visit_cancelled: {
    audience: "customer",
    label: "Visit cancelled",
    trigger: "A visit is cancelled by the office.",
    channels: ["sms", "email"],
    defaults: { enabled: true, sms: true, email: true, mode: "first" },
    critical: true,
    variables: ["first_name", "company", "service", "when", "day"],
    required: ["company", "when"],
    words: {
      sms: `${HI} Your {service} on {when} is cancelled, so nobody will come then. Reply here with any questions.`,
      subject: "Your {service} on {day} is cancelled",
      preheader: "{company} won't be coming on {day}.",
      email: "Hi {first_name},\n\nYour {service} with {company} on {when} is cancelled, so nobody will come then.\n\nReply to this email with any questions, or to book another time.",
      action: "",
    },
    notes: ["It never mentions a fee or a refund.", "A cancellation stands even when its notice can't go. The office gets a to-do instead."],
  },
  plan_changed: {
    audience: "customer",
    label: "Recurring service changed",
    trigger: "A plan is paused, skipped, resumed, ended or given a new time or schedule.",
    channels: ["sms", "email"],
    defaults: { enabled: true, sms: true, email: true, mode: "first" },
    critical: true,
    variables: ["first_name", "company", "service", "change"],
    required: ["company", "change"],
    words: {
      sms: `${HI} {change} Reply here with any questions.`,
      subject: "A change to your service with {company}",
      preheader: "{change}",
      email: "Hi {first_name},\n\n{change}\n\nReply to this email with any questions.",
      action: "",
    },
    notes: ["One message for the whole change, not one for each visit."],
  },
  reminder_early: {
    audience: "customer",
    label: "Early reminder for a one-time visit",
    trigger: "A few days before a one-time visit.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: true, mode: "first" },
    timing: { when: "before", from: "the visit starts", minutes: 72 * 60, min: 48 * 60, max: 96 * 60 },
    critical: false,
    claim: "visit.client_updates",
    variables: VISIT,
    required: ["company", "when"],
    words: {
      sms: `${HI} Your {service} is coming up on {when}. If you need a change, tell us here: {link}`,
      subject: "Coming up: your {service} on {day}",
      preheader: "{company} will be with you {when}.",
      email: "Hi {first_name},\n\nYour {service} with {company} is coming up on {when}.\n\nYou can tell us how to get in, or ask for another time, on your visit page.\n{link}",
      action: "Manage visit",
    },
    notes: ["Not for visits on a recurring plan, or booked too late for it.", "Skipped when a workflow of yours reminds this client."],
  },
  reminder_day_before: {
    audience: "customer",
    label: "Day-before reminder",
    trigger: "The day before a visit.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: true, mode: "first" },
    timing: { when: "before", from: "the visit starts", minutes: 24 * 60, min: 12 * 60, max: 48 * 60 },
    critical: false,
    claim: "visit.client_updates",
    variables: VISIT,
    required: ["company", "when"],
    words: {
      sms: "Hi {first_name}, a reminder from {company}: your {service} is {when}. How to get in, or ask for a change: {link}",
      subject: "Reminder: your {service} is {day}",
      preheader: "{company} will be with you {when}.",
      email: "Hi {first_name},\n\nA reminder that your {service} with {company} is {when}.\n\nYour visit page has what to do before we arrive and a place to tell us how to get in.\n{link}",
      action: "Manage visit",
    },
    notes: ["Skipped when a workflow of yours reminds this client.", "Skipped when the visit was booked or moved after this reminder was due."],
  },
  reminder_morning: {
    audience: "customer",
    label: "Morning check",
    trigger: "The morning of a visit, only when no earlier reminder is known to have reached them.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: true, mode: "first" },
    timing: { when: "before", from: "the visit starts", minutes: 4 * 60, min: 3 * 60, max: 8 * 60 },
    critical: false,
    claim: "visit.client_updates",
    variables: VISIT,
    required: ["company", "window"],
    words: {
      sms: "Good morning {first_name}. {company} is scheduled to be with you today, {window}. Your visit page: {link}",
      subject: "Today: your {service} with {company}",
      preheader: "Scheduled for today, {window}.",
      email: "Good morning {first_name},\n\n{company} is scheduled to be with you today, {window}.\n\nYour visit page has what to do before we arrive.\n{link}",
      action: "Manage visit",
    },
    notes: ["Never within quiet hours, and never in the same look as another reminder."],
  },
  reminder_arrival: {
    audience: "customer",
    label: "Arrival window reminder",
    trigger: "Shortly before the arrival window opens.",
    channels: ["sms"],
    defaults: { enabled: false, sms: true, email: false, mode: "first" },
    timing: { when: "before", from: "the visit starts", minutes: 60, min: 30, max: 170 },
    critical: false,
    claim: "visit.client_updates",
    variables: VISIT,
    required: ["company", "window"],
    words: { sms: "Hi {first_name}, {company} is scheduled to arrive {window} today. We'll text you if that changes.", subject: "", preheader: "", email: "", action: "" },
    notes: ["It says when the visit is scheduled. It never says anyone is on the way."],
  },
  on_the_way: {
    audience: "customer",
    label: "On the way",
    trigger: "A cleaner on this visit says they have left.",
    channels: ["sms"],
    defaults: { enabled: false, sms: true, email: false, mode: "first" },
    critical: false,
    variables: ["first_name", "company", "who", "arrival", "eta", "window"],
    required: ["company", "who"],
    words: { sms: `${HI} {who} on the way and should arrive {arrival}.`, subject: "", preheader: "", email: "", action: "" },
    notes: ["Only from a cleaner's own word that they left. A schedule is never read as a departure.", "While this is on, a cleaner's job page has an \u201cI'm on my way\u201d button from four hours before the visit.", "On a crew it says one of them is on the way, never all of them.", "Not sent once anyone has checked in, or when the cleaner was replaced."],
  },
  running_late: {
    audience: "customer",
    label: "Running late",
    trigger: "A cleaner expects to arrive after the promised window.",
    channels: ["sms", "email"],
    defaults: { enabled: true, sms: true, email: true, mode: "first" },
    timing: { when: "after", from: "the delay is reported", minutes: 5, min: 1, max: 30 },
    critical: true,
    permission: "dispatch.notify_running_late",
    variables: ["first_name", "company", "service", "eta", "window"],
    required: ["company", "eta"],
    words: {
      sms: `${HI} Our updated arrival estimate is {eta}. Does that still work for you? Reply here if you need another time.`,
      subject: "Updated arrival time: {eta}",
      preheader: "Your visit with {company} is running late.",
      email: "Hi {first_name},\n\nYour visit with {company} is running late. Our updated arrival estimate is {eta}.\n\nReply to this email if you need another time.",
      action: "",
    },
    notes: ["\u201cTell a customer a visit is running late\u201d in Dispatch's permissions decides whether it goes by itself or waits for you.", "Waiting for you, it is passed on before the promised window ends, to the backup person named under Office.", "It is dropped when the cleaner arrives, is replaced, or gives another time."],
  },
  arrived: {
    audience: "customer",
    label: "Arrived",
    trigger: "The first cleaner checks in at the visit.",
    channels: ["sms"],
    defaults: { enabled: false, sms: true, email: false, mode: "first" },
    critical: false,
    variables: ["first_name", "company", "time"],
    required: ["company", "time"],
    words: { sms: `${HI} Your cleaning started: we checked in at {time}.`, subject: "", preheader: "", email: "", action: "" },
    notes: ["Only from a recorded check-in, never from the schedule."],
  },
  visit_summary: {
    audience: "customer",
    label: "Visit finished",
    trigger: "A manager reviews and closes a visit.",
    channels: ["email", "sms"],
    defaults: { enabled: false, sms: false, email: true, mode: "first" },
    critical: false,
    variables: ["first_name", "company", "service", "day", "link"],
    required: ["company", "link"],
    words: {
      sms: `${HI} Your {service} on {day} is finished. What was done, and how it went: {link}`,
      subject: "Your {service} on {day} is finished",
      preheader: "See what was done, and tell {company} how it went.",
      email: "Hi {first_name},\n\nYour {service} on {day} is finished. Your visit page shows what was done, and you can tell us how it went there.\n{link}",
      action: "View your visit",
    },
    notes: ["Held back while the client has an open complaint.", "Not sent for a visit closed without a review.", "It never carries crew notes, photos, scores or pay."],
  },
  booking_recovery: {
    audience: "customer",
    label: "Unfinished booking",
    trigger: "Someone stopped part-way through an online booking.",
    channels: ["email"],
    defaults: { enabled: false, sms: false, email: true, mode: "first" },
    timing: { when: "after", from: "they last did something", minutes: 4 * 60, min: 60, max: 72 * 60 },
    critical: false,
    marketing: true,
    variables: ["first_name", "company", "link"],
    required: ["link"],
    notes: ["Marketing email: only to someone who agreed to it, with your mailing address and a way to stop.", "Once per booking. The words are set in Booking.", "Stops when they finish, or when the link ends."],
  },
  hold_expiring: {
    audience: "customer",
    label: "Held time about to end",
    trigger: "A time is held for a deposit that hasn't been paid, shortly before the hold ends.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: true, mode: "first" },
    timing: { when: "before", from: "the hold ends", minutes: 4 * 60, min: 60, max: 24 * 60 },
    critical: false,
    variables: ["first_name", "company", "when", "deadline", "link"],
    required: ["company", "deadline", "link"],
    words: {
      sms: `${HI} We're holding {when} for you until {deadline}. Pay the deposit to keep it: {link}`,
      subject: "{company} is holding your time until {deadline}",
      preheader: "Pay the deposit to keep {when}.",
      email: "Hi {first_name},\n\n{company} is holding {when} for you until {deadline}. Pay the deposit before then to keep it.\n{link}",
      action: "Pay the deposit",
    },
    notes: ["The deadline is the hold's own. This never extends or changes it.", "Once per hold. The payment reminders you approve in Revenue are separate.", "Not sent while an agreement still has to be signed first."],
  },
  hold_released: {
    audience: "customer",
    label: "Held time released",
    trigger: "A hold ends with the deposit still unpaid.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: true, mode: "first" },
    critical: false,
    variables: ["first_name", "company", "when"],
    required: ["company", "when"],
    words: {
      sms: `${HI} We're no longer holding {when}, because the deposit wasn't paid. Reply here if you'd like another time.`,
      subject: "We're no longer holding your time",
      preheader: "{when} is open again.",
      email: "Hi {first_name},\n\n{company} is no longer holding {when} for you, because the deposit wasn't paid. Reply to this email if you'd like another time.",
      action: "",
    },
    notes: ["Only from a hold that really ended. It promises no other time."],
  },

  // ── Cleaners ──────────────────────────────────────────────────────────────────────────────────
  assignment_email: {
    audience: "cleaner",
    label: "Assignment summary, by email",
    trigger: "A cleaner accepts a visit. The confirmation text is sent as it always was; this adds an email.",
    channels: ["email"],
    defaults: { enabled: false, sms: false, email: true, mode: "first" },
    critical: false,
    variables: ["first_name", "company", "service", "when", "link"],
    required: ["when", "link"],
    words: {
      sms: "",
      subject: "You're confirmed: {when}",
      preheader: "{service} for {company}.",
      email: "Hi {first_name},\n\nYou're confirmed with {company} for {when}.\n\nThe address, instructions, checklist and check-in are on your job page.\n{link}",
      action: "Open your job",
    },
    notes: ["It never makes a second assignment, and never carries pay or an access code."],
  },
  completion_missing: {
    audience: "cleaner",
    label: "Report missing",
    trigger: "A visit should be over and a cleaner who checked in has not reported it.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: false, mode: "first" },
    timing: { when: "after", from: "the visit was due to finish", minutes: 45, min: 15, max: 240 },
    critical: true,
    variables: ["first_name", "company", "when", "link"],
    required: ["company", "link"],
    words: {
      sms: `${HI} We don't have your report for {when} yet. When you've finished, submit it here: {link}`,
      subject: "Your report for {when}",
      preheader: "{company} doesn't have it yet.",
      email: "Hi {first_name},\n\n{company} doesn't have your report for {when} yet. When you've finished, submit it from your job page.\n{link}",
      action: "Submit your report",
    },
    notes: ["Counted from when they checked in, so a late start is not chased early.", "Only to the cleaners whose own report is missing.", "Still missing after as long again, a manager gets a to-do."],
  },
  report_approved: {
    audience: "cleaner",
    label: "Report approved",
    trigger: "A manager reviews a crew's report and closes the visit.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: false, mode: "first" },
    critical: false,
    variables: ["first_name", "company", "when", "day"],
    required: ["company"],
    words: {
      sms: "Hi {first_name}, {company} approved your report for {when}.",
      subject: "Your report for {day} is approved",
      preheader: "{company} reviewed it.",
      email: "Hi {first_name},\n\n{company} reviewed and approved your report for {when}.",
      action: "",
    },
    notes: ["Never for a visit closed without a review.", "It says nothing about pay."],
  },
  pay_sent: {
    audience: "cleaner",
    label: "Payment recorded",
    trigger: "The Owner confirms a payment to a cleaner as paid.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: false, mode: "first" },
    critical: false,
    variables: ["first_name", "company", "day"],
    required: ["company"],
    words: {
      sms: `${HI} We recorded your payment as paid on {day}. Ask us for your statement if you want the details.`,
      subject: "{company} recorded your payment",
      preheader: "Paid on {day}.",
      email: "Hi {first_name},\n\n{company} recorded your payment as paid on {day}. Reply to this email if you want a statement with the details.",
      action: "",
    },
    notes: ["Only from the Owner's own confirmation. A payment that was only started says nothing.", "No amount and no bank details, by text or by email."],
  },
  pay_problem: {
    audience: "cleaner",
    label: "Payment didn't arrive",
    trigger: "A payment to a cleaner is recorded as failed or returned.",
    channels: ["sms", "email"],
    defaults: { enabled: false, sms: true, email: false, mode: "first" },
    critical: true,
    variables: ["first_name", "company"],
    required: ["company"],
    words: {
      sms: `${HI} A payment to you didn't go through. We're looking into it and will be in touch.`,
      subject: "A payment to you didn't go through",
      preheader: "{company} is looking into it.",
      email: "Hi {first_name},\n\nA payment from {company} to you didn't go through. We're looking into it and will be in touch.",
      action: "",
    },
    notes: ["Only when the money had left. A payment stopped before that is owed again and the Owner sees it.", "No amount and no bank details."],
  },

  // ── Office. These go to members through their own notification settings, never around them. ────
  office_request: {
    audience: "office",
    label: "New booking request",
    trigger: "Someone sends a request from a booking page with \u201cTell the office about each request\u201d on.",
    channels: ["email"],
    defaults: { enabled: true, sms: false, email: true, mode: "first" },
    critical: false,
    variables: [],
    required: [],
    notes: ["The to-do in Sales is made either way.", "It never repeats what the person wrote: that is on the request, for people who may open it."],
  },
  office_urgent_request: {
    audience: "office",
    label: "Urgent request",
    trigger: "A request asks for today or tomorrow. If nobody has picked it up in time, it is raised again.",
    channels: ["email", "sms"],
    defaults: { enabled: true, sms: true, email: true, mode: "both" },
    timing: { when: "after", from: "the request arrives", minutes: 30, min: 5, max: 240 },
    critical: false,
    variables: [],
    required: [],
    notes: ["A text goes only to people who confirmed their own phone and turned texts on for urgent operations."],
  },
  office_booking_confirmed: {
    audience: "office",
    label: "Booking confirmed online",
    trigger: "A customer finishes a booking online.",
    channels: ["email"],
    defaults: { enabled: false, sms: false, email: true, mode: "first" },
    critical: false,
    variables: [],
    required: [],
    notes: ["Once per booking, however often a payment provider repeats itself."],
  },
  office_update_overdue: {
    audience: "office",
    label: "A customer still has to be told",
    trigger: "A message about a late cleaner waits too long for approval, or a customer's notice couldn't go.",
    channels: ["email", "sms"],
    defaults: { enabled: true, sms: true, email: true, mode: "both" },
    critical: false,
    variables: [],
    required: [],
    notes: ["Goes to the backup person you name, or to every Owner and Manager.", "Raised before the promised window ends whenever there is time to."],
  },
};

/** Notices another part of Selestial owns. Shown beside the rules, with where each is changed. */
export type ManagedInfo = { key: string; audience: NoticeAudience; label: string; trigger: string; channels: readonly NoticeChannel[]; owner: string; href: string };
export const MANAGED: readonly ManagedInfo[] = [
  { key: "managed.booking_request", audience: "customer", label: "Request received", trigger: "Someone sends a request from a booking page.", channels: ["email"], owner: "Booking forms", href: "/app/agents/sales/booking-forms" },
  { key: "managed.booking_email", audience: "customer", label: "Booking confirmed, by email", trigger: "A booking is confirmed.", channels: ["email"], owner: "Booking and Sales", href: "/app/agents/sales/booking-forms" },
  { key: "managed.invoices", audience: "customer", label: "Invoices and payment reminders", trigger: "An invoice is sent or falls due.", channels: ["email", "sms"], owner: "Revenue", href: "/app/finance" },
  { key: "managed.feedback", audience: "customer", label: "Feedback request", trigger: "A first visit is reviewed and closed.", channels: ["email", "sms"], owner: "Retention", href: "/app/agents/retention" },
  { key: "managed.offers", audience: "cleaner", label: "Job offers and answers", trigger: "A visit needs a cleaner, or an offer ends.", channels: ["sms"], owner: "Dispatch", href: "/app/agents/dispatch" },
  { key: "managed.removed", audience: "cleaner", label: "Taken off a visit", trigger: "A visit they accepted is cancelled, moved or given to someone else.", channels: ["sms"], owner: "Dispatch", href: "/app/agents/dispatch" },
  { key: "managed.day_of", audience: "cleaner", label: "Reminders, check-in and photos", trigger: "Before and during a visit.", channels: ["sms"], owner: "Dispatch", href: "/app/agents/dispatch" },
  { key: "managed.returned", audience: "cleaner", label: "Report sent back", trigger: "A manager returns a report with a note.", channels: ["sms"], owner: "Dispatch", href: "/app/agents/dispatch" },
  { key: "managed.statement", audience: "cleaner", label: "Earnings statement", trigger: "The Owner sends one.", channels: ["sms", "email"], owner: "Team Pay", href: "/app/finance" },
  { key: "managed.urgent", audience: "office", label: "No check-in, no-show and cover", trigger: "A visit is at risk.", channels: ["email", "sms"], owner: "Dispatch", href: "/app/settings/notifications" },
  { key: "managed.reports", audience: "office", label: "Visit reported, cases and approvals", trigger: "Work needs a person or was done.", channels: ["email", "sms"], owner: "Each person's own settings", href: "/app/settings/notifications" },
];

export const rulesFor = (audience: NoticeAudience): RuleKey[] => RULE_KEYS.filter((key) => RULES[key].audience === audience);

/** Reminders of a visit, latest first: at one look at most one goes, and a later one is never followed by an earlier one. */
export const REMINDERS = ["reminder_arrival", "reminder_morning", "reminder_day_before", "reminder_early"] as const satisfies readonly RuleKey[];
