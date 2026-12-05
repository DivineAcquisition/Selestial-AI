/**
 * "Report an issue" from a visit: what each category means, who owns the response, and what the cleaner is
 * told to do next. One owner per issue, so one issue never starts competing messages from several agents.
 *
 * A report is a report. It changes no scope, no price and no charge, and an acknowledgment is not a
 * resolution: the cleaner sees "received", then the decision a person actually made.
 */
import type { IssueCategory } from "./schema";

export type IssueOwner = "dispatch" | "customer-care" | "sales" | "quality" | "owner";

type CategoryRule = {
  label: string;
  /** The jobReports kind it is stored as, so every existing reader keeps working. */
  kind: "condition" | "addon_request" | "incomplete";
  owner: IssueOwner;
  /** The handoff queue that carries it for a person. Dispatch's own issues are Dispatch's tasks. */
  queue: "customer_care" | "sales" | "quality" | null;
  /** What the cleaner does while waiting, under the company's procedures. */
  meanwhile: string;
  /** Forced urgency: a safety concern is always urgent. */
  urgency?: "urgent";
};

export const ISSUE_RULES: Record<IssueCategory, CategoryRule> = {
  no_access: { label: "Can't get into the property", kind: "condition", owner: "dispatch", queue: null, meanwhile: "Stay nearby if it is safe and keep your phone on. Dispatch is contacting the office and the customer. Don't force entry." },
  extra_work: { label: "Customer asked for more work", kind: "addon_request", owner: "sales", queue: "sales", meanwhile: "Keep to the booked scope. Extra work is only added once the customer has accepted a price and the office updates your visit." },
  condition_differs: { label: "Property isn't as booked", kind: "condition", owner: "customer-care", queue: "customer_care", meanwhile: "Work the booked scope as far as you can and add photos of what you found. The office decides with the customer." },
  supplies: { label: "Missing supplies or equipment", kind: "condition", owner: "dispatch", queue: null, meanwhile: "Carry on with what you can do. Note anything you had to leave so it is not counted as missed." },
  damage_safety: { label: "Damage or a safety concern", kind: "condition", owner: "owner", queue: "quality", urgency: "urgent", meanwhile: "If anyone is in danger, leave and call 911 first. Don't clean up damage before it is photographed unless it is unsafe to leave." },
  running_late: { label: "Running late", kind: "condition", owner: "dispatch", queue: null, meanwhile: "Send your ETA from “Running late” so Dispatch can tell the right people." },
  unable_to_finish: { label: "Can't finish the visit", kind: "incomplete", owner: "dispatch", queue: "customer_care", meanwhile: "Mark what you finished, then submit the visit as incomplete and say what was left. You never have to mark unfinished work as done." },
  other: { label: "Something else", kind: "condition", owner: "customer-care", queue: "customer_care", meanwhile: "Carry on unless the office tells you otherwise." },
};

export const OWNER_WORDS: Record<IssueOwner, string> = {
  dispatch: "Dispatch",
  "customer-care": "Care",
  sales: "Sales",
  quality: "Quality",
  owner: "The owner",
};

/** The default emergency words when the company has not written its own. */
export const DEFAULT_EMERGENCY = "If anyone is in danger or hurt, leave the area and call 911 first. Then call the office. Don't wait for an answer here.";

/** The status the cleaner reads for a report, from what a person actually did. */
export function responseWords(status: "awaiting_decision" | "acknowledged" | "approved" | "declined", owner: IssueOwner | undefined): string {
  const who = owner ? OWNER_WORDS[owner] : "The office";
  switch (status) {
    case "awaiting_decision":
      return `Received. ${who} owns the response; nobody has answered yet.`;
    case "acknowledged":
      return `Seen by a person. That is not a resolution: follow the next steps until you hear more.`;
    case "approved":
      return "Approved by the office.";
    case "declined":
      return "Declined by the office.";
  }
}
