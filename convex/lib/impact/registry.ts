/**
 * What counts as work in the Owner's Impact report (Settings › Plan & usage › Impact), as a versioned registry.
 *
 * An AI execution is not a business task: it may be one read, one classification or one step of a larger
 * workflow. So every task type here names the evidence that the business task was done, the key that makes it
 * count once however many model calls, retries or webhook deliveries it took, and the minutes a person would
 * have spent on it. Activity and outcomes are kept apart: an invitation sent is not an interview booked, a draft
 * is not a message sent, and a confirmed booking is not collected revenue.
 *
 * Parent workflows and their steps: where a workflow is counted (a visit staffed, an interview scheduled, a
 * booking confirmed), the messages that are steps inside it are listed as activity with no minutes of their
 * own, so the same effort is never counted twice.
 *
 * The minutes and hourly rates are Selestial's modeling assumptions, not labor-market benchmarks. Each says why
 * it was chosen; the Owner can change them (lib/impact/estimate.ts). A new registry version is added beside the
 * old one, never edited in place, so a report made under an older version can be made again.
 */

export const REGISTRY_VERSION = "impact-2026-12-v1";

/** The agents that can have attributable work. Marketing is not released and has none. */
export const IMPACT_AGENTS = ["recruiter", "dispatch", "sales", "customer-care", "retention", "quality", "chat", "studio", "services"] as const;
export type ImpactAgent = (typeof IMPACT_AGENTS)[number];

export const AGENT_WORDS: Record<ImpactAgent, { name: string; page: string; avatar: string | null }> = {
  recruiter: { name: "Recruiter", page: "/app/agents/recruiter", avatar: "recruiter" },
  dispatch: { name: "Dispatch", page: "/app/agents/dispatch", avatar: "dispatch" },
  sales: { name: "Sales", page: "/app/agents/sales", avatar: "sales" },
  "customer-care": { name: "Care", page: "/app/agents/customer-care", avatar: "customer-care" },
  retention: { name: "Retention", page: "/app/agents/retention", avatar: "retention" },
  quality: { name: "Quality", page: "/app/agents/quality", avatar: "quality" },
  chat: { name: "Company Chat", page: "/app/chat", avatar: null },
  studio: { name: "Creative Studio", page: "/app/agents/marketing/content-creative", avatar: null },
  services: { name: "Services research", page: "/app/services/research", avatar: null },
};

/**
 * Labor roles a task's minutes are priced at. Until the Owner enters what they pay, each starts at a published US
 * median wage, cited, so the starting figure is an average rather than a guess. The Owner's own figure replaces it.
 */
export const ROLES = ["office", "creative"] as const;
export type Role = (typeof ROLES)[number];
export type RoleInfo = { label: string; payLabel: string; defaultCents: number; rationale: string; source: { label: string; url: string } };
export const ROLE_INFO: Record<Role, RoleInfo> = {
  office: {
    label: "Office and coordination time",
    payLabel: "Office staff (scheduling, messages, hiring admin)",
    defaultCents: 2323,
    rationale: "Starts at the US median wage for secretaries and administrative assistants ($23.23 an hour, May 2025). Wages only: add payroll taxes and benefits for the full cost of an hour. Enter what you pay.",
    source: { label: "U.S. Bureau of Labor Statistics, Occupational Outlook Handbook: Secretaries and Administrative Assistants (2025 median pay)", url: "https://www.bls.gov/ooh/office-and-administrative-support/secretaries-and-administrative-assistants.htm" },
  },
  creative: {
    label: "Design and content time",
    payLabel: "Design and content (images and videos)",
    defaultCents: 3027,
    rationale: "Starts at the US median wage for graphic designers ($30.27 an hour, May 2025). Wages only: a freelancer usually charges more. Enter what you pay.",
    source: { label: "U.S. Bureau of Labor Statistics, Occupational Outlook Handbook: Graphic Designers (2025 median pay)", url: "https://www.bls.gov/ooh/arts-and-design/graphic-designers.htm" },
  },
};

export type Evidence =
  | { source: "message"; purposes?: readonly string[] }
  | { source: "execution"; tasks: readonly string[] }
  | { source: "assignment_accepted" }
  | { source: "assignment_report" }
  | { source: "booking_confirmed" }
  | { source: "event"; type: string };

export type TaskDefinition = {
  id: string;
  agent: ImpactAgent;
  /** Plural, owner-facing: "Interviews scheduled". */
  label: string;
  /** Activity is work done; an outcome is a verified result someone else confirmed. */
  kind: "activity" | "outcome";
  evidence: Evidence;
  /** What must be true to count, in words. */
  eligible: string;
  /** What makes it count once. */
  countedOnce: string;
  /** Minutes a person would spend on one, by hand. Zero for a step whose effort is counted in its parent. */
  minutes: number;
  role: Role;
  /** Why the minutes were chosen. */
  rationale: string;
  /** A step inside this workflow: its effort is counted there, so it has no minutes of its own. */
  includedIn?: string;
  /** Whether the minutes assume time to review the AI's work. */
  reviewIncluded: boolean;
  /** Owners can't give minutes to a step whose effort is counted in its parent. */
  editable: boolean;
};

const RECRUITER_APPLICANT = ["application_invitation", "application_follow_up", "information_request", "applicant_reply", "urgent_outreach", "hiring_offer", "application_decline", "onboarding_reminder"] as const;
const RECRUITER_INTERVIEW = ["interview_invitation", "interview_confirmation", "interview_reminder"] as const;
const DISPATCH_MESSAGES = ["offer", "backup_offer", "assignment_confirmed", "reminder", "before_photos", "after_photos", "checklist_link", "check_in_nudge", "reconfirm", "departure_check", "offer_withdrawn", "assignment_ended", "availability_check", "idle_check_in"] as const;
const SALES_CONVERSATION = ["sales_reply", "sales_quote", "sales_follow_up", "proposal_sent", "missed_call_reply"] as const;
const SALES_BOOKING = ["booking_confirmation", "booking_request_received", "booking_confirmed", "booking_request", "booking_recovery", "signature_request", "assessment_link"] as const;

/** Purposes that are never an agent's work: notices to the company's own people, codes, tests and Finance's documents. */
export const NEVER_AGENT_PURPOSES = new Set(["member_notice", "verification_code", "texting_test", "operator_alert", "compliance_reply", "invoice_sent", "payment_reminder", "earnings_statement", "portal_invitation", "visit_notice", "crew_notice"]);

const message = (purposes?: readonly string[]): Evidence => ({ source: "message", purposes });
const DELIVERED = "The text or email provider reported it delivered. Messages a person wrote, notices to your own team and failed or undelivered messages are left out.";
const ONCE_MESSAGE = "Once per message, however many times sending was retried.";
const ONCE_EXECUTION = "Once per piece of work, however many model calls or retries it took.";

export const TASKS_V1: readonly TaskDefinition[] = [
  // ── Recruiter ──
  { id: "recruiter.hiring_email_read", agent: "recruiter", label: "Hiring emails read and sorted", kind: "activity", evidence: { source: "execution", tasks: ["hiring_message_reading"] }, eligible: "Recruiter's reader finished reading one hiring email.", countedOnce: ONCE_EXECUTION, minutes: 2, role: "office", rationale: "Opening an applicant's email, judging what it is and filing it.", reviewIncluded: false, editable: true },
  { id: "recruiter.applicant_message", agent: "recruiter", label: "Applicant follow-ups delivered", kind: "activity", evidence: message(RECRUITER_APPLICANT), eligible: DELIVERED, countedOnce: ONCE_MESSAGE, minutes: 3, role: "office", rationale: "Writing, checking and sending one message to an applicant.", reviewIncluded: false, editable: true },
  { id: "recruiter.interview_scheduled", agent: "recruiter", label: "Interviews scheduled", kind: "outcome", evidence: { source: "event", type: "interview.confirmed" }, eligible: "The applicant chose a time through their link and the interview was confirmed. An interview a person booked is left out.", countedOnce: "Once per interview, even when it was rescheduled.", minutes: 15, role: "office", rationale: "The back-and-forth to find a time, confirm it and put it on the calendar.", reviewIncluded: false, editable: true },
  { id: "recruiter.interview_message", agent: "recruiter", label: "Interview invitations and reminders delivered", kind: "activity", evidence: message(RECRUITER_INTERVIEW), eligible: DELIVERED, countedOnce: ONCE_MESSAGE, minutes: 0, role: "office", rationale: "Part of scheduling an interview; that effort is counted once, in Interviews scheduled.", includedIn: "recruiter.interview_scheduled", reviewIncluded: false, editable: false },
  { id: "recruiter.applicant_file_read", agent: "recruiter", label: "Applicant files read into briefs", kind: "activity", evidence: { source: "execution", tasks: ["applicant_document_reading"] }, eligible: "Recruiter finished reading one applicant file a person added. Unreadable, sensitive and duplicate files are left out.", countedOnce: ONCE_EXECUTION, minutes: 5, role: "office", rationale: "Reading a resume or interview notes and writing down the details that matter, with where each came from.", reviewIncluded: false, editable: true },
  { id: "recruiter.reply_draft", agent: "recruiter", label: "Applicant reply drafts prepared", kind: "activity", evidence: { source: "execution", tasks: ["hiring_reply_draft"] }, eligible: "A reply draft was written and is waiting for a person. A draft is not a message sent.", countedOnce: ONCE_EXECUTION, minutes: 0, role: "office", rationale: "A draft that is sent is counted as a delivered follow-up, so drafts carry no minutes of their own.", includedIn: "recruiter.applicant_message", reviewIncluded: false, editable: false },
  { id: "sales.walkthrough_read", agent: "sales", label: "Walkthroughs read for counts", kind: "activity", evidence: { source: "execution", tasks: ["walkthrough_reading"] }, eligible: "One walkthrough's notes and photos were read into suggestions for a person to check.", countedOnce: ONCE_EXECUTION, minutes: 3, role: "office", rationale: "Going back over notes and photos to pull out the counts a bid needs.", reviewIncluded: false, editable: true },
  // ── Dispatch ──
  { id: "dispatch.visit_staffed", agent: "dispatch", label: "Visits staffed", kind: "outcome", evidence: { source: "assignment_accepted" }, eligible: "A cleaner accepted the visit through their own link or by text. Acceptances the office recorded and imported visits are left out.", countedOnce: "Once per visit, however many offers or cleaners it took.", minutes: 12, role: "office", rationale: "Finding a free cleaner, offering the visit and confirming them.", reviewIncluded: false, editable: true },
  { id: "dispatch.visit_report", agent: "dispatch", label: "Visit reports collected", kind: "outcome", evidence: { source: "assignment_report" }, eligible: "The crew submitted the checklist and photos from their link.", countedOnce: "Once per visit.", minutes: 6, role: "office", rationale: "Chasing the crew for the checklist and photos after a visit.", reviewIncluded: false, editable: true },
  { id: "dispatch.cleaner_message", agent: "dispatch", label: "Offers, confirmations and reminders delivered", kind: "activity", evidence: message(DISPATCH_MESSAGES), eligible: DELIVERED, countedOnce: ONCE_MESSAGE, minutes: 0, role: "office", rationale: "Steps inside staffing a visit and collecting its report; that effort is counted there.", includedIn: "dispatch.visit_staffed", reviewIncluded: false, editable: false },
  { id: "dispatch.reply_read", agent: "dispatch", label: "Cleaner replies read", kind: "activity", evidence: { source: "execution", tasks: ["dispatch_exception_analysis"] }, eligible: "Dispatch finished reading one cleaner reply.", countedOnce: ONCE_EXECUTION, minutes: 2, role: "office", rationale: "Reading a cleaner's reply and deciding what it changes.", reviewIncluded: false, editable: true },
  // ── Sales ──
  { id: "sales.inquiry_read", agent: "sales", label: "Customer inquiries read", kind: "activity", evidence: { source: "execution", tasks: ["sales_message_reading"] }, eligible: "Sales finished reading one inquiry.", countedOnce: ONCE_EXECUTION, minutes: 2, role: "office", rationale: "Reading an inquiry and working out what the customer wants.", reviewIncluded: false, editable: true },
  { id: "sales.message", agent: "sales", label: "Sales replies and follow-ups delivered", kind: "activity", evidence: message(SALES_CONVERSATION), eligible: DELIVERED, countedOnce: ONCE_MESSAGE, minutes: 4, role: "office", rationale: "Writing a reply or follow-up with the right price and next step.", reviewIncluded: false, editable: true },
  { id: "sales.booking_confirmed", agent: "sales", label: "Bookings confirmed", kind: "outcome", evidence: { source: "booking_confirmed" }, eligible: "Every requirement (payment, agreement, time) was met and the booking confirmed itself. Bookings a person confirmed are left out. A booking is not collected revenue.", countedOnce: "Once per booking.", minutes: 15, role: "office", rationale: "Following up on payment, the agreement and the time until the booking is firm.", reviewIncluded: false, editable: true },
  { id: "sales.booking_message", agent: "sales", label: "Booking confirmations and requests delivered", kind: "activity", evidence: message(SALES_BOOKING), eligible: DELIVERED, countedOnce: ONCE_MESSAGE, minutes: 0, role: "office", rationale: "Steps inside confirming a booking; that effort is counted in Bookings confirmed.", includedIn: "sales.booking_confirmed", reviewIncluded: false, editable: false },
  // ── Care ──
  { id: "care.message_read", agent: "customer-care", label: "Customer messages read", kind: "activity", evidence: { source: "execution", tasks: ["care_message_reading"] }, eligible: "Care finished reading one customer message.", countedOnce: ONCE_EXECUTION, minutes: 2, role: "office", rationale: "Reading a customer's message and working out what they need.", reviewIncluded: false, editable: true },
  { id: "care.reply", agent: "customer-care", label: "Customer replies delivered", kind: "activity", evidence: message(), eligible: DELIVERED, countedOnce: ONCE_MESSAGE, minutes: 4, role: "office", rationale: "Writing an accurate reply from the customer's records.", reviewIncluded: false, editable: true },
  // ── Retention ──
  { id: "retention.assessment", agent: "retention", label: "Customer risk reviews", kind: "activity", evidence: { source: "execution", tasks: ["retention_assessment"] }, eligible: "Retention finished assessing one customer.", countedOnce: ONCE_EXECUTION, minutes: 5, role: "office", rationale: "Looking through a customer's history for signs they may leave.", reviewIncluded: false, editable: true },
  { id: "retention.message", agent: "retention", label: "Retention messages delivered", kind: "activity", evidence: message(), eligible: DELIVERED, countedOnce: ONCE_MESSAGE, minutes: 4, role: "office", rationale: "Writing a check-in or win-back message to one customer.", reviewIncluded: false, editable: true },
  // ── Quality ──
  { id: "quality.review", agent: "quality", label: "Visit evidence reviewed", kind: "activity", evidence: { source: "execution", tasks: ["quality_review"] }, eligible: "Quality finished reviewing one visit's photos and checklist.", countedOnce: "Once per review round of a visit.", minutes: 6, role: "office", rationale: "Checking a visit's photos and checklist against your standard.", reviewIncluded: false, editable: true },
  { id: "quality.message", agent: "quality", label: "Quality follow-ups delivered", kind: "activity", evidence: message(), eligible: DELIVERED, countedOnce: ONCE_MESSAGE, minutes: 3, role: "office", rationale: "Asking a crew or customer for missing information.", reviewIncluded: false, editable: true },
  // ── Company Chat, Creative Studio, Services research ──
  { id: "chat.answer", agent: "chat", label: "Chat answers", kind: "activity", evidence: { source: "execution", tasks: ["chat_response_standard", "chat_response_advanced"] }, eligible: "One completed Company Chat answer.", countedOnce: ONCE_EXECUTION, minutes: 3, role: "office", rationale: "Looking the answer up in your records by hand.", reviewIncluded: false, editable: true },
  { id: "studio.image", agent: "studio", label: "Images created", kind: "activity", evidence: { source: "execution", tasks: ["image_generation", "image_edit"] }, eligible: "One finished image. A batch counts each image delivered.", countedOnce: "Once per image delivered.", minutes: 15, role: "creative", rationale: "Making or editing one marketing image.", reviewIncluded: false, editable: true },
  { id: "studio.video", agent: "studio", label: "Videos created", kind: "activity", evidence: { source: "execution", tasks: ["video_generation"] }, eligible: "One finished video.", countedOnce: "Once per video delivered.", minutes: 60, role: "creative", rationale: "Making one short marketing video.", reviewIncluded: false, editable: true },
  { id: "services.research", agent: "services", label: "Market research briefs", kind: "activity", evidence: { source: "execution", tasks: ["research_brief"] }, eligible: "One finished research brief.", countedOnce: ONCE_EXECUTION, minutes: 45, role: "office", rationale: "Researching local competitors' prices and writing it up.", reviewIncluded: false, editable: true },
];

/** Work the report deliberately leaves out, said once in the assumptions drawer. */
export const EXCLUDED_V1: readonly string[] = [
  "Failed, canceled, expired, pending and duplicate work.",
  "Drafts that were never sent. A sent draft counts as a delivered message.",
  "Messages a person wrote, notices to your own team, sign-in codes, tests and Revenue's invoices and statements.",
  "Steps inside a counted workflow, such as the offers behind a staffed visit. They are listed, with no minutes of their own.",
  "Work for agents that aren't released, and anything Selestial can't show evidence for.",
];

export const REGISTRIES: Record<string, readonly TaskDefinition[]> = { [REGISTRY_VERSION]: TASKS_V1 };

export function registry(version: string = REGISTRY_VERSION): readonly TaskDefinition[] {
  return REGISTRIES[version] ?? TASKS_V1;
}

export function taskById(id: string, version: string = REGISTRY_VERSION): TaskDefinition | undefined {
  return registry(version).find((task) => task.id === id);
}

/** The execution task ids each registry task covers, for the collector. */
export function taskForExecution(executionTask: string, version: string = REGISTRY_VERSION): TaskDefinition | undefined {
  return registry(version).find((task) => task.evidence.source === "execution" && task.evidence.tasks.includes(executionTask));
}

/**
 * Which agent a delivered message is the work of, and which task it counts as. Null: not an agent's work.
 * The agent written on the message wins; otherwise the record it belongs to says whose it is.
 */
export function taskForMessage(row: {
  purpose: string;
  agent?: string;
  draftedBy?: "person" | "agent";
  authorId?: unknown;
  careRequestId?: unknown;
  retentionActionId?: unknown;
  qualityRequestId?: unknown;
  opportunityId?: unknown;
  applicationId?: unknown;
  applicantId?: unknown;
  assignmentId?: unknown;
}): TaskDefinition | undefined {
  if (NEVER_AGENT_PURPOSES.has(row.purpose)) return undefined;
  if (row.draftedBy === "person" || row.authorId !== undefined) return undefined;
  const byField: ImpactAgent | undefined = row.careRequestId
    ? "customer-care"
    : row.retentionActionId
      ? "retention"
      : row.qualityRequestId
        ? "quality"
        : row.opportunityId
          ? "sales"
          : row.applicationId || row.applicantId
            ? "recruiter"
            : row.assignmentId
              ? "dispatch"
              : undefined;
  const agent = (IMPACT_AGENTS as readonly string[]).includes(row.agent ?? "") ? (row.agent as ImpactAgent) : byField;
  if (!agent) {
    // No agent on it and no record to tie it to: only a purpose that belongs to exactly one agent counts.
    return TASKS_V1.find((task) => task.evidence.source === "message" && task.evidence.purposes?.includes(row.purpose));
  }
  const candidates = TASKS_V1.filter((task) => task.agent === agent && task.evidence.source === "message");
  return candidates.find((task) => task.evidence.source === "message" && task.evidence.purposes?.includes(row.purpose)) ?? candidates.find((task) => task.evidence.source === "message" && !task.evidence.purposes) ?? (candidates.length === 1 ? candidates[0] : undefined);
}
