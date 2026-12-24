/** The two journeys the brief names, as definitions: used by templates and tests, so what is demonstrated is what is tested. */
import type { Definition } from "./types";

/** After an application link goes out: wait a day, check again, and send one reminder. Never moves the application on. */
export const RECRUITER_REMINDER: Definition = {
  trigger: { key: "application_link_sent" },
  start: "wait",
  steps: [
    { id: "wait", kind: "wait", wait: { amount: 24, unit: "hours" }, next: "ready" },
    {
      id: "ready",
      kind: "check",
      title: "Can they still finish?",
      when: { match: "all", conditions: [{ fact: "role_open", op: "is", value: true }, { fact: "link_works", op: "is", value: true }, { fact: "email_works", op: "is", value: true }, { fact: "reminders_sent", op: "less_than", value: 1 }] },
      yes: "remind",
      no: "over",
      unknown: "person",
    },
    { id: "remind", kind: "action", action: "recruiter.email_application_reminder", control: "automatic", next: "done", onFailure: "person" },
    { id: "done", kind: "end", outcome: "done", note: "One reminder went. The applicant decides what happens next." },
    { id: "over", kind: "end", outcome: "done", note: "No reminder was needed." },
    { id: "person", kind: "end", outcome: "person", note: "Something about this application couldn't be read. Take a look." },
  ],
  settings: { stopWhen: [], window: { fromMinute: 540, untilMinute: 1020, days: [1, 2, 3, 4, 5] }, maxMessages: 1, endAfterDays: 14, again: false },
};

/** A commercial proposal: at most two follow-ups, 9 to 5, with the owner's approval above $2,000. */
export const COMMERCIAL_FOLLOW_UP: Definition = {
  trigger: { key: "proposal_sent", only: { match: "all", conditions: [{ fact: "work_kind", op: "is", value: "commercial" }] } },
  start: "wait1",
  steps: [
    { id: "wait1", kind: "wait", wait: { amount: 24, unit: "hours" }, next: "first" },
    { id: "first", kind: "action", title: "First follow-up", action: "sales.send_proposal_follow_up", control: "automatic", approvalOver: { amountCents: 2_000_00, currency: "USD" }, next: "wait2", onFailure: "person" },
    { id: "wait2", kind: "wait", wait: { amount: 3, unit: "business_days" }, next: "second" },
    { id: "second", kind: "action", title: "Second follow-up", action: "sales.send_proposal_follow_up", control: "automatic", approvalOver: { amountCents: 2_000_00, currency: "USD" }, next: "wait3", onFailure: "person" },
    { id: "wait3", kind: "wait_for", until: { match: "any", conditions: [{ fact: "viewed", op: "is", value: true }] }, within: { amount: 5, unit: "business_days" }, happened: "call", timedOut: "call" },
    { id: "call", kind: "action", action: "team.open_task", inputs: { title: "Call about the proposal", note: "Two follow-ups went without an answer. Decide whether to call or close it.", due_hours: 48 }, control: "automatic", next: "done", onFailure: "person" },
    { id: "done", kind: "end", outcome: "done" },
  ],
  settings: { stopWhen: ["replied", "changes_requested"], window: { fromMinute: 540, untilMinute: 1020, days: [1, 2, 3, 4, 5] }, maxMessages: 2, endAfterDays: 30, again: false },
};

/** A cleaner calls out: cover by Dispatch's rules, ten minutes each, then one authorized update to the client, or a person. */
export const CALLOUT_COVER: Definition = {
  trigger: { key: "cleaner_called_out" },
  start: "find",
  steps: [
    { id: "find", kind: "action", action: "dispatch.find_cover", inputs: { offer_minutes: 10, max_attempts: 5 }, control: "automatic", next: "covered", onFailure: "person" },
    { id: "covered", kind: "wait_for", title: "Wait for a yes", until: { match: "any", conditions: [{ fact: "covered", op: "is", value: true }, { fact: "search_ended", op: "is", value: true }] }, within: { amount: 2, unit: "hours" }, happened: "found", timedOut: "urgent" },
    { id: "found", kind: "check", title: "Did someone accept?", when: { match: "all", conditions: [{ fact: "covered", op: "is", value: true }] }, yes: "tell", no: "urgent", unknown: "person" },
    {
      id: "tell",
      kind: "action",
      title: "Tell the client",
      action: "care.message_client",
      inputs: { channel: "best" },
      message: { mode: "exact", subject: "Your visit with {company} is on", body: "Hi {first_name}, it's {company}. We changed who is coming to your {service} visit on {visit_day}. The time stays {visit_time}. Reply here with any questions." },
      control: "approval",
      next: "done",
      onFailure: "continue",
    },
    { id: "urgent", kind: "action", action: "team.open_task", inputs: { title: "Nobody can cover this visit yet", note: "Dispatch asked everyone it could. Call a cleaner, move the visit, or tell the client.", due_hours: 1 }, control: "automatic", next: "person", onFailure: "person" },
    { id: "done", kind: "end", outcome: "done" },
    { id: "person", kind: "end", outcome: "person", note: "You decide what happens with this visit." },
  ],
  settings: { stopWhen: [], maxMessages: 1, endAfterDays: 7, again: false },
};
