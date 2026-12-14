/**
 * Customer Care's "Handle a client's complaint" as the backend runs it (docs/workflows/12-complaint-handling.md):
 * drawn from the owner's rule or draft and the company's permissions. Each step is a path in Care's complaint handling
 * and follow-through (convex/lib/clientCare/workflows.ts), the recovery case it opens (convex/lib/retention/recovery.ts)
 * and the hold on return offers (convex/lib/retention/cases.ts#openConcernsFor); step ids match the contract
 * (convex/lib/workflows/catalog.ts#COMPLAINT_CONTRACT) and the Test run's trace. Change the code there and this with it.
 */
import { hoursWords, scheduleSummary, type ComplaintSettings } from "../../../convex/lib/clientCare/complaintRule";
import type { FlowDefinition, FlowLink, FlowStep } from "./workflow-graph";

export type ComplaintFlowInputs = {
  settings: ComplaintSettings;
  /** Whether Care acknowledges and opens the case by itself ("Acknowledge a complaint" above Ask first). */
  intakeAutomatic: boolean;
  /** Whether a check-in goes by itself ("Send a promised update" above Ask first). */
  updatesAutomatic: boolean;
};

export function complaintFlow({ settings, intakeAutomatic, updatesAutomatic }: ComplaintFlowInputs): FlowDefinition {
  const checkIns = settings.waits.length - 1;
  const steps: FlowStep[] = [
    { id: "reported", kind: "trigger", title: "A client reports a problem", summary: "By text or email, about a visit or the service.", fixed: "Care asks which visit only when it can’t tell, and reads whether the concern is serious." },
  ];
  const links: FlowLink[] = [];
  if (!intakeAutomatic) {
    steps.push({ id: "approve", kind: "person", title: "You approve the acknowledgment", summary: "Care prepares it with the recovery case: Acknowledge a complaint asks you first.", fixed: "A later message from the client makes it stale; it is checked again before it goes." });
    links.push({ from: "reported", to: "approve" }, { from: "approve", to: "acknowledge" });
  } else links.push({ from: "reported", to: "acknowledge" });
  steps.push(
    { id: "acknowledge", kind: "message", title: "Acknowledge the client", summary: "Says sorry and promises an update; a serious concern is promised the Owner’s call, not a time.", fixed: "No findings, fault, refunds or re-clean times. Any return offer waits until the complaint is resolved." },
    { id: "review", kind: "agent", title: "Open the recovery case", summary: "Quality reviews the visit; Retention prepares any remedy for a person to approve.", fixed: "One case per concern: when the client writes again, their words go on it." },
    { id: "owner", kind: "person", title: "Straight to the Owner", summary: `A serious concern: safety, damage, theft, injury or conduct. Their check is due within ${hoursWords(settings.seriousHours)}.`, fixed: "Marked urgent at once. Care states nothing about fault." },
    { id: "wait", kind: "wait", title: `Wait: ${checkIns} ${checkIns === 1 ? "check-in" : "check-ins"}`, summary: scheduleSummary(settings.waits), fixed: "A text due in quiet hours waits for them to end." },
    { id: "resolved", kind: "end", title: "Resolved", summary: "Quality and Retention finish. A person tells the client the outcome and resolves the request.", fixed: "Only then can a return offer be prepared again." },
    { id: "stopped", kind: "end", title: "Care stops updating", summary: "The client asked not to be contacted, or a person took the request over.", fixed: "Care sends nothing by itself until it is handed back." },
    { id: "you", kind: "end", title: "Comes to you", summary: checkIns ? `The review is still running after check-in ${checkIns}: you decide what to tell the client.` : "The review is still running when the update is due: you decide what to tell the client.", fixed: "Care never lets a slow review go quiet." },
  );
  links.push({ from: "acknowledge", to: "review" }, { from: "review", to: "wait", outcome: "A concern about the work" }, { from: "review", to: "owner", outcome: "A serious concern" }, { from: "owner", to: "wait" });
  if (checkIns) {
    steps.push({ id: "check_in", kind: "message", title: "Send a check-in", summary: updatesAutomatic ? "“Still working on your request”, and the next update promised." : "Prepared for you to send: Send a promised update asks you first.", fixed: "Sent once per promise, on the channel the client used." });
    links.push({ from: "wait", to: "check_in", outcome: "Update due, still under review" }, { from: "check_in", to: "wait" });
  }
  links.push({ from: "wait", to: "resolved", outcome: "The review finishes" }, { from: "wait", to: "stopped", outcome: "They opt out, or a person steps in" }, { from: "wait", to: "you", outcome: checkIns ? "The last update is due" : "The update is due" });
  return { steps, links };
}
