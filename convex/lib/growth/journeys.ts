/**
 * Growth journeys (docs/growth/00-architecture.md, "Journeys"). Pure: templates, validation, merge fields and the
 * conditions a step checks when it runs.
 *
 * A journey has a trigger and ordered steps. Each step waits `delayMinutes` after the previous one finished, then
 * sends a message, opens a task for a person, or ends the journey. Every step is checked again when it runs
 * (convex/lib/growth/policy.ts plus the step's own stages and conditions), never only when it was planned.
 *
 * Cal.com sends scheduling confirmations and appointment reminders; no template here sends either.
 */
export type TriggerKind = "captured" | "booked" | "cancelled" | "no_show" | "call_completed" | "checkout_sent" | "paid" | "activation_stalled" | "retention_check" | "expansion_signal";
export type Step = {
  id: string;
  kind: "message" | "wait" | "task" | "end";
  title: string;
  delayMinutes: number;
  channel?: "sms" | "email";
  subject?: string;
  body?: string;
  compose?: "template" | "ai";
  stages: string[];
  conditions: string[];
};
export type JourneyTemplate = { key: string; name: string; description: string; trigger: TriggerKind; steps: Step[] };

export const TRIGGER_WORDS: Record<TriggerKind, string> = {
  captured: "A new prospect is captured",
  booked: "A call is booked (the calendar confirms it)",
  cancelled: "The call is cancelled without a replacement",
  no_show: "The host records a no-show",
  call_completed: "The call is recorded as held",
  checkout_sent: "An approved checkout is shared",
  paid: "Billing verifies the first payment",
  activation_stalled: "A paid account has no useful result after 7 days",
  retention_check: "30 days after the first useful result",
  expansion_signal: "An active account could use another agent",
};

/** Customer journeys run after purchase: the commercial stage doesn't stop them; the account's state does. */
export const CUSTOMER_TRIGGERS: ReadonlySet<TriggerKind> = new Set(["paid", "activation_stalled", "retention_check", "expansion_signal"]);

export const CONDITIONS: Record<string, string> = {
  no_upcoming_call: "No call is booked",
  has_upcoming_call: "A call is still booked",
  has_checkout: "An approved checkout link is on record",
  has_booking_link: "A booking link is set in Growth settings",
  no_reply_since_enrolled: "They haven't replied since this started",
  not_activated: "No useful result yet in their account",
};

export const MERGE_FIELDS: Record<string, string> = {
  first_name: "First name",
  company: "Company",
  booking_link: "Booking link (Growth settings)",
  checkout_link: "Approved checkout link",
  agreed_next_step: "Agreed next step",
  focus: "Recommended first focus",
  call_time: "Booked call time",
  sender_name: "Sender name",
  app_link: "Selestial app link",
};

const DAY = 24 * 60;
const SALES = ["new_inquiry", "booking_incomplete"];
const msg = (id: string, title: string, delayMinutes: number, channel: "sms" | "email", body: string, extra: Partial<Step> = {}): Step => ({ id, kind: "message", title, delayMinutes, channel, body, compose: "template", stages: [], conditions: [], ...(channel === "email" ? { subject: extra.subject ?? title } : {}), ...extra });
const task = (id: string, title: string, delayMinutes: number, stages: string[] = []): Step => ({ id, kind: "task", title, delayMinutes, stages, conditions: [] });

export const TEMPLATES: readonly JourneyTemplate[] = [
  {
    key: "inquiry_to_booked",
    name: "Inquiry to booked call",
    description: "A new inquiry gets a personal note and the booking link until a call is booked.",
    trigger: "captured",
    steps: [
      msg("welcome", "Thanks for reaching out", 5, "email", "Hi {{first_name}}, thanks for reaching out about Selestial. The quickest way to see how it would work in {{company}} is a short call where I walk you through the whole platform on your own situation. Pick a time that suits you: {{booking_link}}\n\n{{sender_name}}", { stages: SALES, conditions: ["no_upcoming_call", "has_booking_link"], subject: "Your Selestial walkthrough" }),
      msg("nudge_sms", "Short text nudge", DAY, "sms", "Hi {{first_name}}, it's {{sender_name}}. Happy to show you Selestial on a quick call whenever suits: {{booking_link}}", { stages: SALES, conditions: ["no_upcoming_call", "has_booking_link", "no_reply_since_enrolled"] }),
      msg("last_note", "Last note", 3 * DAY, "email", "Hi {{first_name}}, I'll leave it here for now. If cleaning-business admin is still eating your week, the booking link stays open: {{booking_link}}", { stages: SALES, conditions: ["no_upcoming_call", "has_booking_link", "no_reply_since_enrolled"], compose: "ai", subject: "Still here when you're ready" }),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "booked_prep",
    name: "Booked call preparation",
    description: "Prepares the prospect and the host. The calendar still sends its own confirmation and reminders.",
    trigger: "booked",
    steps: [
      task("brief", "Generate the call brief and review triage", 0, ["call_booked", "call_rescheduled"]),
      msg("prep", "What we'll cover", 15, "email", "Hi {{first_name}}, looking forward to our call. To make it useful, think about the part of the week that takes most of your time. We'll look at how Selestial's agents would take it on, what setup involves, and what the subscription includes.\n\n{{sender_name}}", { stages: ["call_booked", "call_rescheduled"], conditions: ["has_upcoming_call"], subject: "Before our call" }),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "cancellation_recovery",
    name: "Cancellation recovery",
    description: "Offers a new time after a cancellation without a replacement.",
    trigger: "cancelled",
    steps: [
      msg("rebook", "Pick another time", 60, "email", "Hi {{first_name}}, no problem about the call. If you'd still like to see Selestial, choose a new time here: {{booking_link}}", { stages: ["call_cancelled"], conditions: ["no_upcoming_call", "has_booking_link"], subject: "Another time?" }),
      msg("rebook_sms", "Text follow-up", 2 * DAY, "sms", "Hi {{first_name}}, {{sender_name}} here. Want to find another time to look at Selestial? {{booking_link}}", { stages: ["call_cancelled"], conditions: ["no_upcoming_call", "has_booking_link", "no_reply_since_enrolled"] }),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "no_show_recovery",
    name: "No-show recovery",
    description: "Runs only after the host confirmed a no-show. Never inferred from the clock.",
    trigger: "no_show",
    steps: [
      msg("missed_sms", "Sorry we missed you", 15, "sms", "Hi {{first_name}}, it's {{sender_name}}. Looks like we missed each other. Here's a link to grab another time: {{booking_link}}", { stages: ["no_show_rebook"], conditions: ["no_upcoming_call", "has_booking_link"] }),
      msg("missed_email", "Rebook by email", DAY, "email", "Hi {{first_name}}, we missed you on the call. If now's a better week, pick a time here: {{booking_link}}", { stages: ["no_show_rebook"], conditions: ["no_upcoming_call", "has_booking_link", "no_reply_since_enrolled"], subject: "Sorry we missed you" }),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "post_call",
    name: "Post-call decision follow-up",
    description: "Recaps the agreed next step and follows up until a decision.",
    trigger: "call_completed",
    steps: [
      msg("recap", "Call recap", 120, "email", "Hi {{first_name}}, thanks for the time today. As agreed: {{agreed_next_step}}\n\n{{sender_name}}", { stages: ["decision_pending", "follow_up_scheduled"], compose: "ai", subject: "Following up on our call" }),
      task("check", "Check in on their decision", 2 * DAY, ["decision_pending", "follow_up_scheduled"]),
      msg("follow", "Follow up", 4 * DAY, "email", "Hi {{first_name}}, checking in on {{agreed_next_step}}. Happy to answer anything that's holding the decision.", { stages: ["decision_pending", "follow_up_scheduled"], conditions: ["no_reply_since_enrolled"], compose: "ai", subject: "Any questions?" }),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "checkout_follow_up",
    name: "Checkout follow-up",
    description: "Reminds about the approved checkout until billing verifies payment.",
    trigger: "checkout_sent",
    steps: [
      msg("open", "Checkout still open", DAY, "email", "Hi {{first_name}}, your Selestial checkout is ready when you are: {{checkout_link}}. It includes the reviewed setup scope we agreed.", { stages: ["checkout_sent"], conditions: ["has_checkout"], subject: "Your Selestial checkout" }),
      msg("sms", "Text reminder", 3 * DAY, "sms", "Hi {{first_name}}, {{sender_name}} here. Anything I can answer before you start? Checkout: {{checkout_link}}", { stages: ["checkout_sent"], conditions: ["has_checkout", "no_reply_since_enrolled"] }),
      task("call", "Call about the open checkout", 5 * DAY, ["checkout_sent"]),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "paid_setup",
    name: "Paid customer setup",
    description: "Welcomes a new customer into their own onboarding. Turns nothing on for them.",
    trigger: "paid",
    steps: [
      msg("welcome", "Welcome", 5, "email", "Hi {{first_name}}, welcome to Selestial. Open the app to review what you told us before the call and choose where your agents start: {{app_link}}. You stay in control of what your agents do and say.", { stages: ["customer_paid"], subject: "Welcome to Selestial" }),
      task("kickoff", "Schedule the setup kickoff", DAY, ["customer_paid"]),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "stalled_activation",
    name: "Stalled activation recovery",
    description: "A paid account without a useful result gets a person's attention first.",
    trigger: "activation_stalled",
    steps: [
      task("review", "Review what's blocking setup", 0, ["customer_paid"]),
      msg("help", "Offer help", DAY, "email", "Hi {{first_name}}, I noticed setup hasn't reached a first result yet. Want me to walk through it with you? Reply here and I'll find a time.", { stages: ["customer_paid"], conditions: ["not_activated"], subject: "Can I help with setup?" }),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "retention",
    name: "Customer retention",
    description: "A check-in a month after the first useful result.",
    trigger: "retention_check",
    steps: [
      task("check", "Review the account's results and plan a check-in", 0, ["customer_paid"]),
      msg("checkin", "Check-in", 60, "email", "Hi {{first_name}}, a month in. Is there anything about how your agents work that you'd like changed? Reply here and I'll take care of it.", { stages: ["customer_paid"], subject: "How is Selestial working for you?" }),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
  {
    key: "expansion",
    name: "Relevant expansion",
    description: "Suggests the next agent only when the account's own records show the need.",
    trigger: "expansion_signal",
    steps: [
      task("review", "Confirm the expansion signal before contacting", 0, ["customer_paid"]),
      { id: "end", kind: "end", title: "Ends", delayMinutes: 0, stages: [], conditions: [] },
    ],
  },
];

/** Checks a journey definition before it is saved or published. Returns problems in words; empty is fine. */
export function validateSteps(steps: readonly Step[], knownStages: readonly string[]): string[] {
  const problems: string[] = [];
  if (!steps.length) problems.push("Add at least one step.");
  if (steps.length > 20) problems.push("A journey has at most 20 steps.");
  const ids = new Set<string>();
  steps.forEach((step, i) => {
    const n = `Step ${i + 1}`;
    if (!/^[a-z0-9_-]{1,40}$/.test(step.id)) problems.push(`${n}: its id must be short letters, digits, - or _.`);
    if (ids.has(step.id)) problems.push(`${n}: the id "${step.id}" is used twice.`);
    ids.add(step.id);
    if (!step.title.trim()) problems.push(`${n}: name it.`);
    if (!Number.isFinite(step.delayMinutes) || step.delayMinutes < 0 || step.delayMinutes > 60 * DAY) problems.push(`${n}: the wait must be between 0 and 60 days.`);
    if (step.kind === "message") {
      if (step.channel !== "sms" && step.channel !== "email") problems.push(`${n}: choose text or email.`);
      if (!step.body?.trim()) problems.push(`${n}: write the message.`);
      if (step.channel === "email" && !step.subject?.trim()) problems.push(`${n}: an email needs a subject.`);
      if (step.channel === "sms" && (step.body?.length ?? 0) > 640) problems.push(`${n}: keep a text under 640 characters.`);
      for (const field of mergeFieldsIn(`${step.subject ?? ""} ${step.body ?? ""}`)) if (!(field in MERGE_FIELDS)) problems.push(`${n}: {{${field}}} isn't a merge field.`);
    }
    for (const stage of step.stages) if (!knownStages.includes(stage)) problems.push(`${n}: unknown stage "${stage}".`);
    for (const condition of step.conditions) if (!(condition in CONDITIONS)) problems.push(`${n}: unknown condition "${condition}".`);
  });
  return problems;
}

export function mergeFieldsIn(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]);
}

/** Fills merge fields. A field with no value is reported as missing; the message is then not sent with a gap. */
export function render(text: string, fields: Partial<Record<string, string | null>>): { text: string; missing: string[] } {
  const missing: string[] = [];
  const out = text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, name: string) => {
    const value = fields[name];
    if (!value) {
      missing.push(name);
      return "";
    }
    return value;
  });
  return { text: out.replace(/[ \t]+\n/g, "\n").trim(), missing: [...new Set(missing)] };
}

export type ConditionFacts = { upcomingCall: boolean; checkoutLink: boolean; bookingLink: boolean; repliedSinceEnrolled: boolean; activated: boolean };

export function failedCondition(conditions: readonly string[], facts: ConditionFacts): string | null {
  for (const c of conditions) {
    if (c === "no_upcoming_call" && facts.upcomingCall) return CONDITIONS[c];
    if (c === "has_upcoming_call" && !facts.upcomingCall) return CONDITIONS[c];
    if (c === "has_checkout" && !facts.checkoutLink) return CONDITIONS[c];
    if (c === "has_booking_link" && !facts.bookingLink) return CONDITIONS[c];
    if (c === "no_reply_since_enrolled" && facts.repliedSinceEnrolled) return CONDITIONS[c];
    if (c === "not_activated" && facts.activated) return CONDITIONS[c];
  }
  return null;
}

export const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] ?? null;
