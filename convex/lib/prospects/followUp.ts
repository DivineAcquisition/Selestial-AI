/**
 * Coordinated follow-up for Selestial's own prospects (docs/sales/acquisition.md, "Follow-up"). Pure rules.
 *
 *   One sending system per message type, so a prospect never gets two confirmations or two reminders. The calendar
 *   that took the booking sends its own confirmation and reminders (iClosed during the launch window, GHL after);
 *   GHL runs sales follow-up from the pipeline stage Selestial syncs; Selestial itself (Resend) sends only the
 *   paid-customer onboarding message, from the product.
 *
 *   Every workflow starts inactive. It can be switched on only after its sender configuration, message content and
 *   permissions have each been marked verified by a staff admin. Even then, a Selestial-sent message goes out only
 *   when ACQUISITION_MESSAGES_LIVE=1 on the backend; otherwise it is settled as a dry run and nobody is contacted.
 */
import type { StageKey } from "./pipeline";

export const WORKFLOW_KEYS = [
  "booking_reminder",
  "appointment_confirmation",
  "pre_call_preparation",
  "appointment_reminder",
  "cancellation_recovery",
  "no_show_recovery",
  "post_call_follow_up",
  "checkout_follow_up",
  "paid_onboarding",
] as const;
export type WorkflowKey = (typeof WORKFLOW_KEYS)[number];

export const SENDERS = ["scheduling_provider", "ghl", "selestial_resend", "selestial_telnyx", "none"] as const;
export type Sender = (typeof SENDERS)[number];
export const SENDER_WORDS: Record<Sender, string> = {
  scheduling_provider: "The calendar that took the booking (iClosed, then GHL)",
  ghl: "GoHighLevel workflow",
  selestial_resend: "Selestial (Resend email)",
  selestial_telnyx: "Selestial (Telnyx text)",
  none: "Not sent",
};

export type WorkflowDefault = { key: WorkflowKey; name: string; sender: Sender; channel: "email" | "sms"; trigger: string; stages: readonly StageKey[]; stopWhen: string; delayMinutes: number; subject: string; body: string };

export const WORKFLOW_DEFAULTS: readonly WorkflowDefault[] = [
  { key: "booking_reminder", name: "Booking completion reminder", sender: "ghl", channel: "email", trigger: "Stage becomes Booking Incomplete", stages: ["booking_incomplete"], stopWhen: "A call is booked, the prospect opts out, or the opportunity closes", delayMinutes: 0, subject: "Your Selestial call isn’t booked yet", body: "Hi {{first_name}}, you started booking a call to see how Selestial could work in your cleaning business. Pick a time here: {{booking_link}}" },
  { key: "appointment_confirmation", name: "Appointment confirmation", sender: "scheduling_provider", channel: "email", trigger: "The calendar confirms a booking", stages: ["call_booked", "call_rescheduled"], stopWhen: "Sent once per booking by the calendar itself", delayMinutes: 0, subject: "(Sent by the calendar)", body: "The calendar’s own confirmation, with its manage links. Selestial and GHL don’t send a second one." },
  { key: "pre_call_preparation", name: "Pre-call preparation", sender: "ghl", channel: "email", trigger: "Stage becomes Call Booked or Call Rescheduled", stages: ["call_booked", "call_rescheduled"], stopWhen: "The call is cancelled, missed, completed, or the prospect opts out", delayMinutes: 10, subject: "Before your call with Selestial", body: "Hi {{first_name}}, here’s a short video and what we’ll cover on your call: {{pre_call_link}}" },
  { key: "appointment_reminder", name: "Appointment reminders", sender: "scheduling_provider", channel: "email", trigger: "Before the appointment time", stages: ["call_booked", "call_rescheduled"], stopWhen: "The calendar cancels or replaces its own reminders on cancel and reschedule", delayMinutes: 0, subject: "(Sent by the calendar)", body: "The calendar’s own reminders. GHL and Selestial send none, so a reschedule can’t leave a stale reminder." },
  { key: "cancellation_recovery", name: "Cancellation recovery", sender: "ghl", channel: "email", trigger: "Stage becomes Call Cancelled", stages: ["call_cancelled"], stopWhen: "A new call is booked, the prospect opts out, or the opportunity closes", delayMinutes: 60, subject: "Want to pick another time?", body: "Hi {{first_name}}, your call was cancelled. If you’d still like to see how Selestial could work in your business, choose a new time: {{booking_link}}" },
  { key: "no_show_recovery", name: "No-show recovery", sender: "ghl", channel: "email", trigger: "Stage becomes No-Show — Rebook (set only from a host-confirmed no-show)", stages: ["no_show_rebook"], stopWhen: "A new call is booked, the prospect opts out, or the opportunity closes", delayMinutes: 30, subject: "Sorry we missed you", body: "Hi {{first_name}}, we missed you on the call. If you’d like a new time: {{booking_link}}" },
  { key: "post_call_follow_up", name: "Post-call follow-up", sender: "ghl", channel: "email", trigger: "Stage becomes Decision Pending or Follow-Up Scheduled", stages: ["decision_pending", "follow_up_scheduled"], stopWhen: "Checkout is sent, payment is confirmed, the prospect opts out, or the opportunity closes", delayMinutes: 120, subject: "Following up on our call", body: "Hi {{first_name}}, thanks for your time today. {{agreed_next_step}}" },
  { key: "checkout_follow_up", name: "Checkout follow-up", sender: "ghl", channel: "email", trigger: "Stage becomes Checkout Sent", stages: ["checkout_sent"], stopWhen: "Payment is confirmed by billing, the prospect opts out, or the opportunity closes", delayMinutes: 1440, subject: "Your Selestial checkout", body: "Hi {{first_name}}, your checkout link is still open if you’d like to continue: {{checkout_link}}" },
  { key: "paid_onboarding", name: "Paid-customer onboarding", sender: "selestial_resend", channel: "email", trigger: "Billing confirms the first payment", stages: ["customer_paid"], stopWhen: "Sent once", delayMinutes: 0, subject: "Welcome to Selestial: review what we know about your business", body: "Hi {{first_name}}, welcome. Open Selestial to review the business details you shared before your call and choose where your agents start: {{app_link}}" },
];

export type Verification = { sender: boolean; content: boolean; permissions: boolean };
export const fullyVerified = (v: Verification) => v.sender && v.content && v.permissions;

/** Whether a workflow may be switched on. Every check must have been confirmed by a person first. */
export function canEnable(input: { sender: Sender; verified: Verification }): { ok: true } | { ok: false; why: string } {
  if (input.sender === "none") return { ok: false, why: "Choose who sends this message first." };
  if (!input.verified.sender) return { ok: false, why: "Confirm the sender configuration first." };
  if (!input.verified.content) return { ok: false, why: "Confirm the message content first." };
  if (!input.verified.permissions) return { ok: false, why: "Confirm the permissions and consent rules first." };
  return { ok: true };
}

/** The sender each message type is assigned to must be unique per type: this checks the whole set. */
export function duplicateSenders(rows: readonly { key: WorkflowKey; sender: Sender; enabled: boolean }[]): WorkflowKey[] {
  const seen = new Set<WorkflowKey>();
  const dupes: WorkflowKey[] = [];
  for (const row of rows) {
    if (seen.has(row.key)) dupes.push(row.key);
    seen.add(row.key);
  }
  return dupes;
}

export type Consent = { email: "unknown" | "granted" | "revoked"; sms: "unknown" | "granted" | "revoked" };

/** The hour of day in a time zone (0–23), or null when the zone can't be read. */
export function localHour(at: number, timeZone: string | null): number | null {
  if (!timeZone) return null;
  try {
    const text = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date(at));
    const hour = Number(text);
    return Number.isFinite(hour) ? hour : null;
  } catch {
    return null;
  }
}

export const QUIET_START = 21;
export const QUIET_END = 8;

export type SendCheck = {
  workflow: { key: WorkflowKey; enabled: boolean; channel: "email" | "sms"; stages: readonly StageKey[] };
  prospect: { stage: StageKey; consent: Consent; unsubscribedAt: number | null; timeZone: string | null };
  /** For appointment messages: the appointment the message was planned for, and whether it is still the current one at the same time. */
  appointment?: { planned: string; current: string | null; plannedStart: number | null; currentStart: number | null };
  now: number;
};

export type SendVerdict = { kind: "send" } | { kind: "wait"; until: number; why: string } | { kind: "skip"; why: string };

/** Checked at the moment of sending, not only when the message was planned. */
export function sendVerdict(input: SendCheck): SendVerdict {
  const { workflow, prospect } = input;
  if (!workflow.enabled) return { kind: "skip", why: "workflow is inactive" };
  if (prospect.unsubscribedAt !== null) return { kind: "skip", why: "prospect opted out" };
  const channelConsent = workflow.channel === "email" ? prospect.consent.email : prospect.consent.sms;
  if (channelConsent === "revoked") return { kind: "skip", why: `${workflow.channel} consent revoked` };
  if (workflow.channel === "sms" && channelConsent !== "granted") return { kind: "skip", why: "no text consent on record" };
  if (!workflow.stages.includes(prospect.stage)) return { kind: "skip", why: "prospect is no longer in a stage this message is for" };
  if (input.appointment) {
    if (input.appointment.current !== input.appointment.planned) return { kind: "skip", why: "planned for an appointment that was cancelled or replaced" };
    if (input.appointment.plannedStart !== input.appointment.currentStart) return { kind: "skip", why: "planned for a time that was rescheduled" };
  }
  const hour = localHour(input.now, prospect.timeZone ?? "America/Chicago");
  if (hour !== null && (hour >= QUIET_START || hour < QUIET_END)) {
    const hoursToWait = hour >= QUIET_START ? 24 - hour + QUIET_END : QUIET_END - hour;
    return { kind: "wait", until: input.now + hoursToWait * 3_600_000, why: "quiet hours in the prospect's time zone" };
  }
  return { kind: "send" };
}

export const messagesLive = () => process.env.ACQUISITION_MESSAGES_LIVE?.trim() === "1";
