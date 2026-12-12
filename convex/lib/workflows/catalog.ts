/**
 * The shared contract every Selestial workflow is described by (docs/workflows/02-capability-map.md §Contract).
 * One typed entry per workflow says who owns each effect, which permission gates it, which existing domain
 * function carries it out, what proves it happened and what happens when it is interrupted. The editor's
 * highlighting, the Test run's trace and the capability map are checked against it (catalog.test.ts), so they
 * cannot drift from the code that runs.
 *
 * A workflow here coordinates existing domain actions; it never adds a second way to send, assign or charge.
 * Pure: no reads, no writes.
 */
import type { Agent } from "../statuses";
import { CALLOUT, type CalloutField } from "./callout";

/** Who performs an effect: an agent through its own domain functions, a person, or Selestial itself (events, notices). */
export type Owner = Agent | "person" | "selestial";

export type StepKind = "trigger" | "agent" | "message" | "wait" | "person" | "end";

export type StepContract = {
  /** The step's id on the map (src/lib/app/dispatch-flows.ts) and in Test run traces (simulate.ts). Stable across versions. */
  id: string;
  kind: StepKind;
  owner: Owner;
  /** The permission (lib/permissionCatalog.ts) whose level decides whether it acts, asks first or stays off. */
  authority?: string;
  /** The existing function that performs it, as `path#export` from the convex folder. */
  handler: string;
  /** What proves it happened: a record or event a person can open. */
  evidence: string;
  /** What happens when it fails, or the process stops part-way. */
  recovery: string;
  /** What it can cost the company. Test runs cost nothing. */
  cost: "none" | "sms" | "email";
};

export type WorkflowContract = {
  key: string;
  agent: Agent;
  title: string;
  /** The real business event that starts it, and the function that records that event. */
  trigger: { event: string; handler: string };
  /** The plan feature or agent access it needs, in words. */
  entitlement: string;
  /** Where each setting is stored: the domain setting the agent already reads. */
  settings: Record<CalloutField, string>;
  steps: readonly StepContract[];
  /** Every way it ends without a person stepping in, in words. */
  stops: readonly string[];
};

/** "Cover a cleaner callout": Dispatch's cover sequence under the owner's published rule (docs/workflows/03-callout-cover.md). */
export const CALLOUT_CONTRACT: WorkflowContract = {
  key: CALLOUT,
  agent: "dispatch",
  title: "Cover a cleaner callout",
  trigger: { event: "coverage.opened", handler: "lib/dispatch/coverage.ts#openCoverageRequest" },
  entitlement: "Dispatch on the company's plan; Selestial Workflows switched on by Selestial staff (companies.workflows) to publish or run the rule.",
  settings: {
    offerMinutes: "companies.dispatchPolicy.backupOfferWindowMinutes, written through dispatchOps.saveDispatchRules",
    withinHours: "companies.coverRule.withinHours",
    maxAttempts: "companies.coverRule.maxAttempts",
    careUpdate: "companies.coverRule.careUpdate",
  },
  steps: [
    { id: "lost", kind: "trigger", owner: "dispatch", handler: "lib/dispatch/coverage.ts#openCoverageRequest", evidence: "A coverage request, one per lost assignment, pinned to the rule revision in force", recovery: "A repeated drop-out finds the request already open and adds nothing", cost: "none" },
    { id: "regular", kind: "end", owner: "dispatch", authority: "dispatch.send_replacement_offer", handler: "lib/dispatch/workflow.ts#coverJob", evidence: "Offers on the regular answer window", recovery: "Dispatch's sweep picks the visit up again", cost: "sms" },
    { id: "find", kind: "agent", owner: "dispatch", handler: "lib/dispatch/eligibility.ts#rankCleaners", evidence: "The ranked candidates in the cover event", recovery: "Read again at every step; nothing is cached", cost: "none" },
    { id: "approve", kind: "person", owner: "person", authority: "dispatch.run_backup_coverage", handler: "lib/approvalQueue.ts#requestApproval", evidence: "An approval in Approvals bound to the cleaner, visit and pay", recovery: "An undecided approval expires; the place is held for a person", cost: "none" },
    { id: "held", kind: "end", owner: "person", handler: "lib/dispatch/workflow.ts#coverJob", evidence: "The open cover task", recovery: "Stays open until a person acts", cost: "none" },
    { id: "offer", kind: "message", owner: "dispatch", authority: "dispatch.run_backup_coverage", handler: "lib/dispatch/offers.ts#placeOffer", evidence: "An offered assignment with its deadline, and the offer text in the outbox", recovery: "A text that cannot go out ends the offer without using an ask; quiet hours hold it and move the deadline", cost: "sms" },
    { id: "wait", kind: "wait", owner: "dispatch", handler: "assignments.ts#expireOne", evidence: "The assignment's answer, or its expiry at the deadline", recovery: "A wake-up at the deadline, with the 5-minute expiry sweep as the fallback", cost: "none" },
    { id: "covered", kind: "end", owner: "dispatch", handler: "lib/dispatch/assignmentState.ts#answerOffer", evidence: "An accepted assignment, checked again on acceptance; competing offers withdrawn; the request filled", recovery: "A late or second acceptance is refused", cost: "sms" },
    { id: "care", kind: "agent", owner: "customer-care", handler: "lib/dispatch/handoffs.ts#handOff", evidence: "One Care task with the draft for a person to review", recovery: "Once per request (careUpdateAt); without Care on the plan the draft goes to the Inbox for a person", cost: "none" },
    { id: "you", kind: "person", owner: "selestial", handler: "lib/notify/route.ts#notifyMembers", evidence: "The cover-unresolved notice naming each cleaner asked", recovery: "A notice is sent once per request; the cover task stays open", cost: "email" },
    { id: "hire", kind: "agent", owner: "recruiter", authority: "dispatch.request_urgent_hire", handler: "lib/dispatch/handoffs.ts#handOff", evidence: "A Recruiter task due by the visit's start", recovery: "One task per visit", cost: "none" },
    { id: "unresolved", kind: "end", owner: "person", handler: "lib/dispatch/coverage.ts#settleCoverage", evidence: "The request marked unresolved", recovery: "The cover task stays with a person; with no ask limit, Dispatch asks again if someone becomes eligible", cost: "none" },
    { id: "stopped", kind: "end", owner: "person", handler: "lib/dispatch/coverage.ts#settleCoverage", evidence: "The request cancelled or filled by hand; open offers withdrawn", recovery: "Nothing further is sent", cost: "none" },
  ],
  stops: ["Someone accepts and is verified", "The ask limit is reached or nobody is left to ask: the owner is alerted", "A person assigns someone by hand", "The visit is cancelled or completed, or its time has passed", "Selestial staff switch Workflows off: Dispatch covers as it did before"],
};

export const CONTRACTS: readonly WorkflowContract[] = [CALLOUT_CONTRACT];
