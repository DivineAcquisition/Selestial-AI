/**
 * The next action a contact's workspace recommends (docs/growth/00-architecture.md, "Recommendations"). Pure and
 * rule-based: every recommendation names its basis and links to the record it rests on, so nothing is shown that
 * the records don't support. The AI call brief (prospectBriefs) is separate and labelled as inference.
 */
export type Basis = { label: string; table: string; id: string };
export type Recommendation = { action: "reply" | "brief" | "record_outcome" | "next_step" | "checkout_follow_up" | "scope" | "ask" | "booking_link" | "onboarding" | "none"; title: string; why: string; basis: Basis[] };

export type RecommendInput = {
  now: number;
  stage: string;
  prospectId: string;
  unreadInbound: { id: string; at: number } | null;
  upcomingCall: { id: string; startAt: number } | null;
  pastUnrecordedCall: { id: string; startAt: number } | null;
  hasBrief: boolean;
  openTask: { id: string; dueAt: number; title: string } | null;
  nextActionDueAt: number | null;
  checkoutSentAt: number | null;
  scope: { id: string; state: string } | null;
  missingTriage: string[];
  bookingLinkSet: boolean;
  paidWithoutResult: { companyId: string; days: number } | null;
};

const DAY = 86_400_000;

export function recommend(input: RecommendInput): Recommendation {
  if (input.unreadInbound) return { action: "reply", title: "Reply to their message", why: "They wrote and nobody has answered yet.", basis: [{ label: "Their message", table: "growthMessages", id: input.unreadInbound.id }] };
  if (input.pastUnrecordedCall) return { action: "record_outcome", title: "Record whether the call happened", why: "The call time has passed and attendance isn't recorded. A no-show is never assumed from the clock.", basis: [{ label: "The appointment", table: "prospectAppointments", id: input.pastUnrecordedCall.id }] };
  if (input.upcomingCall && input.upcomingCall.startAt - input.now < 2 * DAY && !input.hasBrief) return { action: "brief", title: "Generate the call brief", why: "A call is coming up and there's no brief yet.", basis: [{ label: "The appointment", table: "prospectAppointments", id: input.upcomingCall.id }] };
  if (input.paidWithoutResult) return { action: "onboarding", title: "Check their setup", why: `Paid ${input.paidWithoutResult.days} days ago and no useful result is recorded in their account yet.`, basis: [{ label: "The account", table: "companies", id: input.paidWithoutResult.companyId }] };
  if (input.stage === "checkout_sent" && input.checkoutSentAt && input.now - input.checkoutSentAt > 2 * DAY) return { action: "checkout_follow_up", title: "Call about the open checkout", why: "Checkout was shared more than two days ago and billing hasn't verified a payment.", basis: [{ label: "The opportunity", table: "prospects", id: input.prospectId }] };
  if ((input.stage === "decision_pending" || input.stage === "follow_up_scheduled") && (!input.scope || input.scope.state === "draft")) return { action: "scope", title: input.scope ? "Review the setup scope" : "Prepare the setup scope", why: "The call happened; the subscription is sold with a reviewed setup and migration scope.", basis: input.scope ? [{ label: "The draft scope", table: "growthScopes", id: input.scope.id }] : [{ label: "The opportunity", table: "prospects", id: input.prospectId }] };
  if (!input.openTask && !input.nextActionDueAt && !input.upcomingCall && input.stage !== "customer_paid" && input.stage !== "closed_lost") {
    if ((input.stage === "new_inquiry" || input.stage === "booking_incomplete" || input.stage === "call_cancelled" || input.stage === "no_show_rebook") && input.bookingLinkSet) return { action: "booking_link", title: "Send the booking link", why: "No call is booked and no next step is planned.", basis: [{ label: "The opportunity", table: "prospects", id: input.prospectId }] };
    return { action: "next_step", title: "Record the next step", why: "Nothing is planned for this opportunity.", basis: [{ label: "The opportunity", table: "prospects", id: input.prospectId }] };
  }
  if (input.missingTriage.length && input.stage !== "customer_paid" && input.stage !== "closed_lost") return { action: "ask", title: `Learn their ${input.missingTriage.slice(0, 2).join(" and ").toLowerCase()}`, why: `Triage can't read ${input.missingTriage.length} of 8 answers yet.`, basis: [{ label: "Triage", table: "prospects", id: input.prospectId }] };
  if (input.openTask) return { action: "none", title: input.openTask.title, why: input.openTask.dueAt < input.now ? "This task is overdue." : "This is the next planned task.", basis: [{ label: "The task", table: "prospectTasks", id: input.openTask.id }] };
  return { action: "none", title: "Nothing needs you right now", why: "The next step is planned.", basis: [] };
}
