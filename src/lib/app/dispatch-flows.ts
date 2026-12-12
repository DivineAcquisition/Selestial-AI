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
  /**
   * The owner's callout rule (convex/lib/dispatch/coverRule.ts, published through Selestial Workflows), when it is in
   * force or being drafted. Absent: Dispatch covers every drop-out the same way, with no limit and no customer update.
   */
  rule?: { withinHours: number | null; maxAttempts: number | null; careUpdate: boolean } | null;
};

const hours = (count: number) => `${count} ${count === 1 ? "hour" : "hours"}`;

/** Cover a place that lost its accepted cleaner (a callout), as Dispatch runs it for this company. */
export function coverFlow(input: CoverInputs): FlowDefinition {
  const { levels } = input;
  const rule = input.rule ?? null;
  const minutes = minutesWords(input.backupOfferWindowMinutes);
  const within = rule?.withinHours ?? null;
  const steps: FlowStep[] = [
    {
      id: "lost",
      kind: "trigger",
      title: "A confirmed cleaner drops out",
      summary: within === null ? "An accepted cleaner leaves a visit that hasn’t ended." : `An accepted cleaner leaves a visit. The steps below are for drop-outs within ${hours(within)} of the start.`,
      fixed: "One cover request per lost place. The same drop-out reported twice opens nothing new. The visit keeps the time the customer booked.",
    },
  ];
  const links: FlowLink[] = [];
  /** The first step after the drop-out, and the branch for one that came earlier than the owner's window. */
  const start = (to: string) => {
    if (within === null) {
      links.push({ from: "lost", to });
      return;
    }
    steps.push({ id: "regular", kind: "end", title: "Offered like any open visit", summary: `Dropped out more than ${hours(within)} ahead: Dispatch’s regular offer window and permission, no limit on asks, no alert.` });
    links.push({ from: "lost", to, outcome: `Within ${hours(within)} of the visit` }, { from: "lost", to: "regular", outcome: "Earlier than that" });
  };

  if (!levels.cover || levels.cover === "off") {
    steps.push(
      { id: "you", kind: "person", title: "You find cover yourself", summary: "Dispatch isn’t allowed to find cover, so the visit comes to you as a task." },
      { id: "done", kind: "end", title: "Ends when you act", summary: "When you fill the place, or the visit is cancelled." },
    );
    start("you");
    links.push({ from: "you", to: "done" });
    return { steps, links };
  }

  const proposes = !acts(levels.cover);
  const broadcast = input.broadcastEnabled && !proposes && acts(levels.broadcast);
  steps.push({
    id: "find",
    kind: "agent",
    title: "Find who can take it",
    summary: rule
      ? "The customer’s usual cleaner first, then who has cleaned this home, then who has cleaned for this customer, then the lighter day."
      : "The customer’s usual cleaner first, then who has cleaned for them before, then the lighter day.",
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
    { id: "wait", kind: "wait", title: "Wait for an answer", summary: rule ? "Until they accept or decline, or their time runs out, to the minute." : "Until they accept or decline, or the time runs out." },
  );
  if (rule?.careUpdate) {
    steps.push({
      id: "care",
      kind: "agent",
      title: "Care drafts the customer’s update",
      summary: "Same time, and the new cleaner’s first name. It waits for a person to review and send it.",
      fixed: "Never sent without a person. Only once the visit is fully staffed again.",
    });
  }
  steps.push(
    { id: "covered", kind: "end", title: "Covered", summary: "Only an acceptance counts as covered. The cover task closes." },
    { id: "stopped", kind: "end", title: "Stops", summary: "Someone filled the place by hand, or the visit was cancelled or completed." },
    {
      id: "you",
      kind: "person",
      title: rule ? "Alerts you" : "Comes to you",
      summary: rule
        ? "By email at once, with each cleaner asked, what came of it, and the deadline. Assign someone yourself; nothing is moved."
        : "Marked unresolved, with who was tried and what is left. Decide before the visit starts.",
    },
  );
  if (acts(levels.urgentHire)) steps.push({ id: "hire", kind: "agent", title: "Recruiter looks for an urgent hire", summary: "Recruiter gets a task due by the visit’s start. The visit stays with you." });
  steps.push({ id: "unresolved", kind: "end", title: "Waits for you", summary: "Dispatch stops asking. The cover task stays open until you act." });

  start("find");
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
  const asks = rule?.maxAttempts ?? null;
  links.push(
    { from: "find", to: "you", outcome: asks === null ? "Nobody left to ask" : `Nobody left to ask, or ${asks} ${asks === 1 ? "cleaner" : "cleaners"} asked` },
    { from: "offer", to: "wait" },
    { from: "wait", to: rule?.careUpdate ? "care" : "covered", outcome: "Accepted" },
    { from: "wait", to: "find", outcome: "Declined or no answer" },
    { from: "wait", to: "stopped", outcome: "Filled by hand or cancelled" },
  );
  if (rule?.careUpdate) links.push({ from: "care", to: "covered" });
  if (acts(levels.urgentHire)) links.push({ from: "you", to: "hire" }, { from: "hire", to: "unresolved" });
  else links.push({ from: "you", to: "unresolved" });
  return { steps, links };
}
