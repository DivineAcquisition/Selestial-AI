/**
 * Recruiter's "Remind applicants to finish" as the backend runs it (docs/workflows/05-application-reminders.md):
 * drawn from the owner's rule or draft and the company's switches. Each step is a path in Recruiter's routing,
 * sender and reminder sweep (convex/lib/recruiter/invitations.ts), its findings (convex/recruiterFindings.ts) and
 * the last check before a message goes (convex/lib/recruiter/outbox.ts#sendProblem); step ids match the contract
 * (convex/lib/workflows/catalog.ts#APPLICATION_CONTRACT) and the Test run's trace. Change the code there and this
 * with it.
 */
import { remindersSummary, type ApplicationReminderSettings } from "../../../convex/lib/workflows/applicationReminders";
import type { FlowDefinition, FlowLink, FlowStep } from "./workflow-graph";

export type ApplicationFlowInputs = {
  settings: ApplicationReminderSettings;
  /** Whether a clear application's link goes by itself (automatic links, and "Send application links" above Ask first). */
  linksAutomatic: boolean;
  /** Whether a due reminder goes by itself ("Remind applicants" above Ask first). */
  remindersAutomatic: boolean;
};

const FINISHED = "They finish the form";

export function applicationFlow({ settings, linksAutomatic, remindersAutomatic }: ApplicationFlowInputs): FlowDefinition {
  const count = settings.hours.length;
  const steps: FlowStep[] = [
    { id: "arrives", kind: "trigger", title: "An application arrives", summary: "From a job board or your hiring inbox, for one of your roles.", fixed: "Recruiter files it and prepares the application link as soon as it reads the notice." },
    { id: "send_link", kind: "person", title: "You send the link", summary: linksAutomatic ? "Only when something is unclear: the address, a possible duplicate, a closed role." : "Recruiter prepares it and waits for you to choose Send.", fixed: "A prepared link that went stale can no longer be sent." },
    { id: "link", kind: "message", title: "Email the application link", summary: "Their own link to your application form.", fixed: "Sent once, in your sending hours, through your messaging rules." },
  ];
  const links: FlowLink[] = linksAutomatic
    ? [
        { from: "arrives", to: "link", outcome: "Clear, for an open role" },
        { from: "arrives", to: "send_link", outcome: "Anything unclear" },
      ]
    : [{ from: "arrives", to: "send_link" }];
  links.push({ from: "send_link", to: "link" });
  steps.push({ id: "finished", kind: "end", title: "You decide who advances", summary: "Recruiter reads the finished application against the role’s requirements and asks you.", fixed: "Any reminder still waiting is not sent." });
  steps.push({
    id: "you",
    kind: "end",
    title: "Comes to you",
    summary: count ? `Not finished 2 days after reminder ${count}, or the link closed. Send a new link, reach them another way, or close it.` : "Not finished when the link closes. Send a new link, reach them another way, or close it.",
    fixed: "Not answering is never treated as a no.",
  });
  if (count === 0) {
    links.push({ from: "link", to: "finished", outcome: FINISHED }, { from: "link", to: "you", outcome: "They don’t" });
    return { steps, links };
  }
  steps.push({ id: "stopped", kind: "end", title: "Stops", summary: "They withdrew or asked not to be contacted, a person took over, or the role closed.", fixed: "Checked again when each reminder comes due and just before it goes. Nothing more is sent." });
  steps.push({ id: "wait", kind: "wait", title: `Wait: ${count} ${count === 1 ? "reminder" : "reminders"}`, summary: remindersSummary(settings.hours), fixed: "Counted from when the link went. A reminder due outside your sending hours waits for them to open." });
  links.push({ from: "link", to: "wait" });
  if (!remindersAutomatic) {
    steps.push({ id: "send_reminder", kind: "person", title: "You send the reminder", summary: "Recruiter prepares it and waits for you: Remind applicants is set to ask you first.", fixed: "A reminder that went stale (they finished, asked, withdrew) can no longer be sent." });
    links.push({ from: "wait", to: "send_reminder", outcome: "Due, not finished" }, { from: "send_reminder", to: "remind" });
  } else {
    links.push({ from: "wait", to: "remind", outcome: "Due, not finished" });
  }
  links.push({ from: "wait", to: "finished", outcome: FINISHED }, { from: "wait", to: "stopped", outcome: "They stop, or a person steps in" });
  steps.push({ id: "remind", kind: "message", title: "Email a reminder", summary: "Their link again, by email; by text only if they agreed to texts.", fixed: "Sent once each, in your sending hours. Questions pause reminders until they are answered." });
  if (count > 1) links.push({ from: "remind", to: "wait", outcome: "More reminders left" });
  links.push({ from: "remind", to: "finished", outcome: FINISHED }, { from: "remind", to: "you", outcome: count > 1 ? "That was the last" : "Still not finished" });
  return { steps, links };
}
