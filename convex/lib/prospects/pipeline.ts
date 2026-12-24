/**
 * The "Selestial — User Acquisition" pipeline (docs/sales/acquisition.md). Pure rules: which stage an event moves
 * a prospect to, if any. Selestial's record decides; GoHighLevel receives the result.
 *
 *   Scheduling and commercial status are separate. A scheduling event (booked, rescheduled, cancelled, no-show,
 *   completed) only moves stages that are about the call itself, and only for the appointment that is current.
 *   A paying customer never moves backward: once paid, only another payment fact is accepted.
 *   GHL's own opportunity status goes alongside: open, won (Customer — Paid), lost (Closed Lost).
 */

export const PIPELINE_NAME = "Selestial — User Acquisition";

/** The calendars, as staff read them. */
export const CALENDAR_NAMES = { cal: "Cal.com", iclosed: "iClosed", ghl: "GoHighLevel" } as const;

export const STAGES = [
  { key: "new_inquiry", name: "1. New Inquiry", nextAction: "Record attribution and current booking status" },
  { key: "booking_incomplete", name: "2. Booking Incomplete", nextAction: "Send an eligible booking reminder" },
  { key: "call_booked", name: "3. Call Booked", nextAction: "Prepare the prospect brief and pre-call experience" },
  { key: "call_rescheduled", name: "4. Call Rescheduled", nextAction: "Replace reminders and update appointment details" },
  { key: "call_cancelled", name: "5. Call Cancelled", nextAction: "Offer a relevant rebooking path" },
  { key: "no_show_rebook", name: "6. No-Show — Rebook", nextAction: "Start an eligible recovery sequence" },
  { key: "decision_pending", name: "7. Call Completed — Decision Pending", nextAction: "Save outcome, objections, and agreed next step" },
  { key: "follow_up_scheduled", name: "8. Follow-Up Scheduled", nextAction: "Assign the owner and next-action date" },
  { key: "checkout_sent", name: "9. Checkout Sent", nextAction: "Track purchase completion and permitted follow-up" },
  { key: "customer_paid", name: "10. Customer — Paid", nextAction: "Stop prospect sequences and begin onboarding" },
  { key: "nurture_later", name: "11. Nurture — Later", nextAction: "Record the reason and eligible future contact date" },
  { key: "closed_lost", name: "12. Closed Lost", nextAction: "Record the reason and stop active sales sequences" },
] as const;

export type StageKey = (typeof STAGES)[number]["key"];
export const STAGE_KEYS = STAGES.map((stage) => stage.key) as unknown as readonly [StageKey, StageKey, ...StageKey[]];
export const stageOf = (key: StageKey) => STAGES.find((stage) => stage.key === key)!;

export type OpportunityStatus = "open" | "won" | "lost";
export const OPPORTUNITY_STATUSES = ["open", "won", "lost"] as const;

export const LOST_REASONS = ["not_a_fit", "chose_another_product", "declined", "unreachable_after_sequence", "duplicate", "other"] as const;
export type LostReason = (typeof LOST_REASONS)[number];
export const LOST_REASON_WORDS: Record<LostReason, string> = {
  not_a_fit: "Not a fit",
  chose_another_product: "Chose another product",
  declined: "Declined",
  unreachable_after_sequence: "Unreachable after the defined sequence",
  duplicate: "Duplicate record",
  other: "Other",
};

export function statusOfStage(stage: StageKey): OpportunityStatus {
  if (stage === "customer_paid") return "won";
  if (stage === "closed_lost") return "lost";
  return "open";
}

/** Stages that describe the call itself: the only ones a scheduling event may change. */
const CALL_STAGES: ReadonlySet<StageKey> = new Set(["new_inquiry", "booking_incomplete", "call_booked", "call_rescheduled", "call_cancelled", "no_show_rebook"]);
/** Stages where an appointment is on the calendar. */
const BOOKED_STAGES: ReadonlySet<StageKey> = new Set(["call_booked", "call_rescheduled"]);

export type PipelineEvent =
  | { kind: "captured" }
  | { kind: "booking_incomplete" }
  | { kind: "booked" }
  /** `active`: the event is about the appointment that is current for this prospect. */
  | { kind: "rescheduled"; active: boolean }
  | { kind: "cancelled"; active: boolean; replaced: boolean }
  | { kind: "no_show"; active: boolean }
  | { kind: "completed"; active: boolean }
  | { kind: "follow_up" }
  | { kind: "checkout_sent" }
  | { kind: "paid" }
  | { kind: "nurture" }
  | { kind: "lost" }
  /** A staff member chose a stage by hand. Never customer_paid: only billing makes a customer. */
  | { kind: "manual"; stage: StageKey };

export type Decision = { stage: StageKey; status: OpportunityStatus; changed: boolean; reason: string };

function to(current: StageKey | null, stage: StageKey, reason: string): Decision {
  return { stage, status: statusOfStage(stage), changed: current !== stage, reason };
}
function stay(current: StageKey, reason: string): Decision {
  return { stage: current, status: statusOfStage(current), changed: false, reason };
}

/** The stage after an event. `current` is null for a prospect that has none yet. */
export function decide(current: StageKey | null, event: PipelineEvent): Decision {
  if (current === null) {
    if (event.kind === "booked") return to(null, "call_booked", "first booking");
    if (event.kind === "paid") return to(null, "customer_paid", "payment confirmed by billing");
    return to(null, "new_inquiry", "captured");
  }
  // A paying customer is never moved by anything but billing.
  if (current === "customer_paid") return stay(current, event.kind === "paid" ? "already paid" : "paid customer protected");
  switch (event.kind) {
    case "paid":
      return to(current, "customer_paid", "payment confirmed by billing");
    case "captured":
      return stay(current, "already captured");
    case "booking_incomplete":
      return current === "new_inquiry" ? to(current, "booking_incomplete", "no appointment after the grace period") : stay(current, "not waiting on a booking");
    case "booked":
      // A checkout already out stays the commercial step; the new call is kept as the appointment.
      if (current === "checkout_sent") return stay(current, "checkout already sent");
      return to(current, "call_booked", current === "closed_lost" ? "booked again after closing" : "appointment confirmed");
    case "rescheduled":
      if (!event.active) return stay(current, "not the current appointment");
      return BOOKED_STAGES.has(current) || current === "call_cancelled" || current === "no_show_rebook" ? to(current, "call_rescheduled", "appointment moved") : stay(current, "call already past the booking stages");
    case "cancelled":
      if (!event.active) return stay(current, "not the current appointment");
      if (event.replaced) return stay(current, "replaced by another appointment");
      return BOOKED_STAGES.has(current) ? to(current, "call_cancelled", "cancelled without a replacement") : stay(current, "call already past the booking stages");
    case "no_show":
      if (!event.active) return stay(current, "not the current appointment");
      return BOOKED_STAGES.has(current) ? to(current, "no_show_rebook", "missed call confirmed") : stay(current, "call already past the booking stages");
    case "completed":
      if (!event.active) return stay(current, "not the current appointment");
      return CALL_STAGES.has(current) ? to(current, "decision_pending", "call happened") : stay(current, "already past the call");
    case "follow_up":
      return to(current, "follow_up_scheduled", "follow-up agreed");
    case "checkout_sent":
      return to(current, "checkout_sent", "checkout sent");
    case "nurture":
      return to(current, "nurture_later", "later timeframe");
    case "lost":
      return to(current, "closed_lost", "terminal outcome recorded");
    case "manual":
      if (event.stage === "customer_paid") return stay(current, "only billing marks a customer paid");
      return to(current, event.stage, "set by staff");
  }
}

/** Whether active prospect sales sequences may run in this stage. */
export function salesSequencesAllowed(stage: StageKey): boolean {
  return stage !== "customer_paid" && stage !== "closed_lost";
}
