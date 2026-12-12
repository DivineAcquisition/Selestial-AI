/**
 * Dispatch's workflows as the backend runs them today, drawn from the company's own settings and permissions.
 * Nothing here invents behaviour: each step and branch below is a path in `coverJob`
 * (convex/lib/dispatch/workflow.ts) and the offer and coverage records it keeps. Change the code there and
 * this description with it.
 */
import { minutesWords } from "./agentic";
import type { FlowDefinition, FlowLink, FlowStep } from "./workflow-graph";

/** Permission levels as `permissions.list` returns them. Only the two act levels let Dispatch do it itself. */
const acts = (level: string | undefined) => level === "execute" || level === "execute_and_report";

export type CoverInputs = {
  /** `dispatchOps.policy`: how long a cleaner has to answer a cover offer. */
  backupOfferWindowMinutes: number;
  broadcastEnabled: boolean;
  broadcastSize: number;
  /** Levels from `permissions.list`, by action. */
  levels: { cover?: string; broadcast?: string; urgentHire?: string };
};

/** Cover a place that lost its accepted cleaner (a callout), as Dispatch runs it for this company. */
export function coverFlow(input: CoverInputs): FlowDefinition {
  const { levels } = input;
  const minutes = minutesWords(input.backupOfferWindowMinutes);
  const steps: FlowStep[] = [
    {
      id: "lost",
      kind: "trigger",
      title: "A confirmed cleaner drops out",
      summary: "An accepted cleaner leaves a visit that hasn’t ended.",
      fixed: "One cover request per lost place. The same drop-out reported twice opens nothing new.",
    },
  ];
  const links: FlowLink[] = [];

  if (!levels.cover || levels.cover === "off") {
    steps.push(
      { id: "you", kind: "person", title: "You find cover yourself", summary: "Dispatch isn’t allowed to find cover, so the visit comes to you as a task." },
      { id: "done", kind: "end", title: "Ends when you act", summary: "When you fill the place, or the visit is cancelled." },
    );
    links.push({ from: "lost", to: "you" }, { from: "you", to: "done" });
    return { steps, links };
  }

  const proposes = !acts(levels.cover);
  const broadcast = input.broadcastEnabled && !proposes && acts(levels.broadcast);
  steps.push({
    id: "find",
    kind: "agent",
    title: "Find who can take it",
    summary: "The customer’s usual cleaner first, then who has cleaned for them before, then the lighter day.",
    fixed: "Only cleaners who pass every hard rule: skills, area, availability, time off, time between jobs and pay. Anyone who declined or didn’t answer is not asked again.",
  });
  if (proposes) {
    steps.push(
      { id: "approve", kind: "person", title: "You approve the offer", summary: "Dispatch proposes one cleaner, with their pay, and waits for you." },
      { id: "held", kind: "person", title: "Held for you", summary: "Nobody decided in time. Offer the visit yourself, or hand it back to Dispatch." },
    );
  }
  steps.push(
    {
      id: "offer",
      kind: "message",
      title: "Offer the place",
      summary: broadcast
        ? `Texts up to ${input.broadcastSize} cleaners at once with a link; the first to accept gets it. ${minutes} to answer.`
        : `Texts one cleaner with a link to accept or decline. ${minutes} to answer.`,
      fixed: "An offer never runs past the visit’s start time.",
    },
    { id: "wait", kind: "wait", title: "Wait for an answer", summary: "Until they accept or decline, or the time runs out." },
    { id: "covered", kind: "end", title: "Covered", summary: "Only an acceptance counts as covered. The cover task closes." },
    { id: "stopped", kind: "end", title: "Stops", summary: "Someone filled the place by hand, or the visit was cancelled or completed." },
    { id: "you", kind: "person", title: "Comes to you", summary: "Marked unresolved, with who was tried and what is left. Decide before the visit starts." },
  );
  if (acts(levels.urgentHire)) steps.push({ id: "hire", kind: "agent", title: "Recruiter looks for an urgent hire", summary: "Recruiter gets a task due by the visit’s start. The visit stays with you." });
  steps.push({ id: "unresolved", kind: "end", title: "Waits for you", summary: "Dispatch stops asking. The cover task stays open until you act." });

  links.push({ from: "lost", to: "find" });
  if (proposes) {
    links.push(
      { from: "find", to: "approve", outcome: "Someone can take it" },
      { from: "approve", to: "offer", outcome: "You approve" },
      { from: "approve", to: "find", outcome: "You skip them" },
      { from: "approve", to: "held", outcome: "No decision in time" },
      { from: "held", to: "unresolved" },
    );
  } else {
    links.push({ from: "find", to: "offer", outcome: "Someone can take it" });
  }
  links.push(
    { from: "find", to: "you", outcome: "Nobody left to ask" },
    { from: "offer", to: "wait" },
    { from: "wait", to: "covered", outcome: "Accepted" },
    { from: "wait", to: "find", outcome: "Declined or no answer" },
    { from: "wait", to: "stopped", outcome: "Filled by hand or cancelled" },
  );
  if (acts(levels.urgentHire)) links.push({ from: "you", to: "hire" }, { from: "hire", to: "unresolved" });
  else links.push({ from: "you", to: "unresolved" });
  return { steps, links };
}
