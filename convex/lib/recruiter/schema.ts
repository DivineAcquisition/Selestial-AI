/**
 * Recruiter's record. A person (applicant), their application to one role, and the messages that told us
 * about it are three separate things. Delivery of a message is never the application's stage, and
 * nothing here says a document was verified or a background check was passed: those are things a person
 * records on the onboarding handoff.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { formDefinitionValidator } from "./formDefinition";
import { reminderPinValidator } from "./reminderRule";
import { PAY_BASES, ROLE_SHIFTS } from "./roleDefinition";

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────

export const STAGES = [
  "received",
  "contact_needed",
  "invitation_awaiting_approval",
  "invited",
  "application_started",
  "application_submitted",
  "screening",
  "interview",
  "decision_pending",
  "offer_sent",
  "accepted",
  "onboarding_handoff",
  "withdrawn",
  "closed",
] as const;
export type Stage = (typeof STAGES)[number];
export const stageValidator = literals(STAGES);

export const STAGE_CHANGES: Record<Stage, readonly Stage[]> = {
  received: ["contact_needed", "invitation_awaiting_approval", "invited", "withdrawn", "closed"],
  contact_needed: ["received", "invitation_awaiting_approval", "invited", "withdrawn", "closed"],
  invitation_awaiting_approval: ["received", "contact_needed", "invited", "withdrawn", "closed"],
  invited: ["application_started", "application_submitted", "contact_needed", "withdrawn", "closed"],
  application_started: ["application_submitted", "contact_needed", "withdrawn", "closed"],
  application_submitted: ["screening", "withdrawn", "closed"],
  screening: ["interview", "decision_pending", "withdrawn", "closed"],
  interview: ["decision_pending", "withdrawn", "closed"],
  decision_pending: ["interview", "offer_sent", "withdrawn", "closed"],
  offer_sent: ["accepted", "decision_pending", "withdrawn", "closed"],
  accepted: ["onboarding_handoff", "withdrawn", "closed"],
  onboarding_handoff: ["withdrawn", "closed"],
  withdrawn: [],
  closed: [],
};
/** Stages in which the application is still being worked. */
export const ACTIVE_STAGES: readonly Stage[] = STAGES.filter((stage) => stage !== "withdrawn" && stage !== "closed");
/** Stages in which the applicant still owes the application form. */
export const AWAITING_FORM: readonly Stage[] = ["invited", "application_started"];

/** Why an application was closed. Silence is not in this list unless a person chose it. */
export const CLOSURE_REASONS = ["requirement_not_met", "not_selected", "role_closed", "duplicate", "no_contact_possible", "offer_declined", "no_response", "hired", "other"] as const;
export type ClosureReason = (typeof CLOSURE_REASONS)[number];
export const closureReasonValidator = literals(CLOSURE_REASONS);

/** website: the applicant started on the company's public application page (convex/applyPublic.ts). */
/** api: sent by an integration the Owner connected, through the Selestial API (convex/lib/developer/intake.ts). */
export const SOURCES = ["indeed", "ziprecruiter", "direct", "manual", "website", "other", "api"] as const;
export type Source = (typeof SOURCES)[number];
export const sourceValidator = literals(SOURCES);
/** The sources a reading of a message may give. "api" is set only by the API itself, never read from mail. */
export const MAIL_SOURCES = SOURCES.filter((source) => source !== "api");

/**
 * What a connected inbox is for (docs/email/00-architecture.md §2). A connection with no purposes was
 * made before purposes existed, from Recruiting settings; it keeps working exactly as it did.
 */
export const INBOX_PURPOSES = ["sales", "hiring", "care", "operations", "outreach"] as const;
export type InboxPurpose = (typeof INBOX_PURPOSES)[number];
export const inboxPurposeValidator = literals(INBOX_PURPOSES);

/**
 * employment_inquiry: a person asking about work, who has not applied. possibly_hiring: outside what
 * Recruiter reads by itself and might be hiring mail; only its sender and subject are kept, for 14 days,
 * until a person includes or ignores it (boundary.ts). needs_review: from before possibly_hiring existed,
 * a board's notice Recruiter could not read; no new message is filed as it.
 */
export const CLASSIFICATIONS = ["new_application", "employment_inquiry", "applicant_reply", "duplicate_notification", "status_update", "suggested_candidate", "promotion", "unrelated", "possibly_hiring", "needs_review"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];
export const classificationValidator = literals(CLASSIFICATIONS);

/**
 * direct: an address the applicant gave as their own. relay: a job board's forwarding address the Owner
 * has confirmed reaches applicants. relay_unverified: the same, not confirmed. notification_only: an
 * address that only sends notices. missing and conflict need a person.
 */
export const CONTACT_STATUSES = ["direct", "relay", "relay_unverified", "notification_only", "missing", "conflict"] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];
export const contactStatusValidator = literals(CONTACT_STATUSES);
export const USABLE_CONTACT: readonly ContactStatus[] = ["direct", "relay"];

/**
 * draft: prepared (for example by activation) and not published. Applicants are never matched to a draft,
 * and nobody is invited for it, until the Owner opens it.
 */
export const NEED_STATUSES = ["draft", "open", "paused", "closed"] as const;
export const needStatusValidator = literals(NEED_STATUSES);

export const CRITERION_OUTCOMES = ["meets", "does_not_meet", "needs_clarification", "not_applicable"] as const;
export type CriterionOutcome = (typeof CRITERION_OUTCOMES)[number];

// ── Shapes ───────────────────────────────────────────────────────────────────────────────────────

export const answerValidator = v.union(v.string(), v.number(), v.boolean(), v.array(v.string()));
export type Answer = typeof answerValidator.type;
export const answersValidator = v.record(v.string(), answerValidator);
export type Answers = typeof answersValidator.type;

/** A question the Owner adds to the application for one role. */
export const questionValidator = v.object({
  key: v.string(),
  label: v.string(),
  kind: v.union(v.literal("yes_no"), v.literal("text"), v.literal("number"), v.literal("choice")),
  options: v.optional(v.array(v.string())),
  required: v.boolean(),
});
export type Question = typeof questionValidator.type;

/**
 * One job-related requirement and how an answer is checked against it. `person_reviews` is never decided
 * by code. `fixed` marks a published yes-or-no requirement; only those can ever be declined on without a
 * person, and only when the Owner has allowed it.
 */
export const criterionValidator = v.object({
  key: v.string(),
  label: v.string(),
  /** The answer this reads: a standard field or `q.<question key>`. */
  field: v.string(),
  test: v.union(
    v.object({ kind: v.literal("is_true") }),
    v.object({ kind: v.literal("at_least"), value: v.number() }),
    v.object({ kind: v.literal("includes_any"), values: v.array(v.string()) }),
    v.object({ kind: v.literal("includes_all"), values: v.array(v.string()) }),
    v.object({ kind: v.literal("person_reviews") }),
  ),
  fixed: v.boolean(),
});
export type Criterion = typeof criterionValidator.type;

/** Pay an Owner approved for a role. Recruiter copies it into an offer and can never change it. */
export const compensationValidator = v.object({
  pay: v.union(v.object({ kind: v.literal("share"), shareBps: v.number() }), v.object({ kind: v.literal("hourly"), hourlyCents: v.number() })),
  note: v.optional(v.string()),
  approvedBy: v.id("members"),
  approvedAt: v.number(),
});

/** A fact about an applicant and where it came from. */
export const factValidator = v.object({
  field: v.string(),
  value: v.string(),
  from: v.union(v.literal("message"), v.literal("resume"), v.literal("form"), v.literal("owner")),
  /** Where in the source it was found, for example "body: labelled Phone". */
  where: v.string(),
  sourceMessageId: v.optional(v.id("sourceMessages")),
});
export type Fact = typeof factValidator.type;

export const contactEvidenceValidator = v.object({
  address: v.string(),
  kind: v.union(v.literal("direct"), v.literal("relay"), v.literal("notification"), v.literal("unknown")),
  where: v.string(),
  sourceMessageId: v.optional(v.id("sourceMessages")),
});
export type ContactEvidence = typeof contactEvidenceValidator.type;

export const contactValidator = v.object({
  status: contactStatusValidator,
  address: v.optional(v.string()),
  evidence: v.array(contactEvidenceValidator),
  /** Set when a message to `address` bounced. It is not used again until a person corrects it. */
  bouncedAt: v.optional(v.number()),
  /** Set when a person chose or corrected the address. */
  resolvedBy: v.optional(v.id("members")),
});
export type Contact = typeof contactValidator.type;

/**
 * waitlist: nothing is wrong, there is no place now. `scope` says what would open one, and `mayReconnect` whether they
 * agreed to hear about it. Neither is ever a decline, and nothing is sent because of one.
 */
export const holdValidator = v.object({
  kind: v.union(v.literal("hold"), v.literal("waitlist")),
  reason: v.string(),
  missing: v.optional(v.string()),
  dueAt: v.number(),
  assigneeId: v.id("members"),
  scope: v.optional(v.union(v.literal("role"), v.literal("capacity"), v.literal("area"))),
  area: v.optional(v.string()),
  mayReconnect: v.optional(v.boolean()),
  by: v.id("members"),
  at: v.number(),
});
export type Hold = typeof holdValidator.type;

export const nextActionValidator = v.object({
  what: v.string(),
  by: v.union(v.literal("recruiter"), v.literal("owner"), v.literal("applicant")),
  dueAt: v.optional(v.number()),
});

/** How Recruiter works for this company. Every value is optional and the Owner's; defaults are in settings.ts. */
export const recruiterSettingsValidator = v.object({
  /** review: every invitation is approved by a person. auto: sent when every criterion in invitations.ts holds. */
  invitationMode: v.optional(v.union(v.literal("review"), v.literal("auto"))),
  /** Hours after the invitation for each reminder, for example [48, 120]. */
  followUpHours: v.optional(v.array(v.number())),
  maxFollowUps: v.optional(v.number()),
  /** Messages go out only between these minutes of the company's day, on these weekdays (0 is Sunday). */
  sendFromMinute: v.optional(v.number()),
  sendUntilMinute: v.optional(v.number()),
  sendDays: v.optional(v.array(v.number())),
  /** The name applicants see, and where their replies go: the company's own hiring inbox. */
  fromName: v.optional(v.string()),
  replyTo: v.optional(v.string()),
  /** Job boards whose forwarding addresses the Owner has confirmed reach applicants. */
  verifiedRelays: v.optional(v.array(sourceValidator)),
  linkTtlDays: v.optional(v.number()),
  offerTtlDays: v.optional(v.number()),
  /** Days an application's personal data is kept after it closes. */
  retentionDays: v.optional(v.number()),
  interviewMinutes: v.optional(v.number()),
  interviewReminderHours: v.optional(v.number()),
  /** Hours a person has to decide a Recruiter proposal before it expires. */
  decideWithinHours: v.optional(v.number()),
  /** What a new worker must have before a person may mark them ready. */
  onboardingRequirements: v.optional(v.array(v.object({ key: v.string(), label: v.string() }))),
  /** The Owner's own words: rules, tone and when to escalate. Shown to people and given to the model as context, never as authority. */
  recruitingRules: v.optional(v.string()),
  communicationPolicy: v.optional(v.string()),
  escalationRules: v.optional(v.string()),
  /**
   * The Owner's answers to questions applicants ask (equipment, transport, hours, how long hiring takes).
   * With a role's approved details, the only things a drafted reply may say (lib/recruiter/drafting.ts).
   */
  hiringFaq: v.optional(v.string()),
  /** Screening by approved rules (lib/recruiter/match). Off unless the Owner turns it on; each role is then its own choice. */
  screening: v.optional(v.boolean()),
  /** The company's switch over every role's automatic hiring path. Off stops new offers and activations at once. */
  autoHiring: v.optional(v.boolean()),
  /** The path a new role's draft starts from. A preference only: no role takes it until the Owner approves that role's own. */
  newRolePath: v.optional(v.union(v.literal("interview_review"), v.literal("skip_interview_review"), v.literal("skip_interview_auto"))),
  /**
   * The Owner's own words for two messages Recruiter sends (setup workspace). "{first_name}", "{role}" and
   * "{company}" are filled in and "{link}" is kept for the sender; the footer saying who is writing and how
   * to stop is always added. Unset: Recruiter's standard wording (lib/recruiter/words.ts).
   */
  templates: v.optional(
    v.object({
      followUp: v.optional(v.object({ subject: v.string(), body: v.string() })),
      interviewInvite: v.optional(v.object({ subject: v.string(), body: v.string() })),
    }),
  ),
});

export const offerTermsValidator = v.object({
  role: v.string(),
  engagement: v.union(v.literal("contractor"), v.literal("employee")),
  pay: compensationValidator.fields.pay,
  startConditions: v.string(),
  expectations: v.string(),
  /** The company's own agreement, by name. Recruiter writes no legal terms. */
  agreementTemplate: v.optional(v.string()),
});

const screeningResultValidator = v.object({
  key: v.string(),
  label: v.string(),
  outcome: literals(CRITERION_OUTCOMES),
  evidence: v.string(),
  source: v.string(),
  fixed: v.boolean(),
});

/** What Recruiter found about one application, and the next useful step (lib/recruiter/findings.ts). */
export const FINDING_KINDS = ["new_application", "employment_inquiry", "incomplete_application", "pay_question", "availability_given", "interview_soon", "applicant_question", "contact_needed", "delivery_failed", "role_needed", "role_not_open", "decision_needed", "follow_up_ended"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];
/**
 * ready: a message is prepared and can be sent now. scheduled: it will be due at `scheduledFor`, or is
 * waiting for sending hours. sending: handed to the sender. sent: the provider took it (delivery is on the
 * message). needs_attention: a person has to do or decide something. done, dismissed and expired end it;
 * expired means the facts it was prepared from changed before it was used.
 */
export const FINDING_STATUSES = ["ready", "scheduled", "sending", "sent", "needs_attention", "done", "dismissed", "expired"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
export const OPEN_FINDING: readonly FindingStatus[] = ["ready", "scheduled", "needs_attention"];
export const PREPARED_KINDS = ["application_link", "reminder", "inquiry_reply", "pay_reply", "question_reply", "interview_times", "interview_reminder"] as const;
export type PreparedKind = (typeof PREPARED_KINDS)[number];

/** A message ready to go, shown in full beside its Send button: who, how, what, and why. */
export const preparedValidator = v.object({
  kind: literals(PREPARED_KINDS),
  channel: v.literal("email"),
  /** The real address it goes to, or null when there is none. Never invented. */
  to: v.union(v.string(), v.null()),
  /** direct: the applicant's own address. relay: a job board's forwarding address the Owner confirmed. */
  toKind: v.union(v.literal("direct"), v.literal("relay"), v.null()),
  subject: v.string(),
  /** With "{link}" where the link goes. Empty when a person has to write it. */
  body: v.string(),
  /** Which link it carries, if any. */
  link: v.union(v.literal("apply"), v.literal("interview"), v.null()),
  reason: v.string(),
  /** Anything that limits it: no texting permission, a relay address, sending hours. */
  limitation: v.optional(v.string()),
  writtenBy: v.union(v.literal("template"), v.literal("assistant"), v.literal("person")),
  attempt: v.optional(v.number()),
  interviewId: v.optional(v.id("interviews")),
  needId: v.optional(v.id("hiringNeeds")),
});

const policyRefValidator = v.object({ policyId: v.id("hiringPolicies"), version: v.number() });

// ── Tables ───────────────────────────────────────────────────────────────────────────────────────

export const recruiterTables = {
  /**
   * One member's Recruiter setup workspace: the chat beside it and the role and form it is working on.
   * It holds no hiring data of its own; the role, form and settings are the real records.
   */
  recruiterSetups: defineTable({
    companyId: v.id("companies"),
    createdBy: v.id("members"),
    conversationId: v.optional(v.id("conversations")),
    needId: v.optional(v.id("hiringNeeds")),
    formId: v.optional(v.id("applicationForms")),
    /** Made by "Use an existing job description", for the "Based on" disclosure. */
    sourceNote: v.optional(v.string()),
    /** Counts changes the workspace itself made (words, timing), so a late answer can tell something moved. */
    rev: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_member", ["companyId", "createdBy"]),

  /** What a setup change touched and how to put a role back. Kept so a person sees what changed and can undo a draft change honestly. */
  recruiterSetupChanges: defineTable({
    companyId: v.id("companies"),
    setupId: v.id("recruiterSetups"),
    kind: v.union(v.literal("role"), v.literal("application"), v.literal("messages"), v.literal("preferences"), v.literal("publish")),
    /** "agent": asked for in Recruiter's own chat (agentRunId names the run); the actor is still the person who asked. */
    /** "plan": an approved step of a configuration plan (lib/plans), carried out for the person who approved it. */
    via: v.union(v.literal("chat"), v.literal("controls"), v.literal("agent"), v.literal("plan")),
    actor: v.id("members"),
    needId: v.optional(v.id("hiringNeeds")),
    formId: v.optional(v.id("applicationForms")),
    /** Plain-language lines: what changed. */
    summary: v.array(v.string()),
    /** Records and words the change touches beyond itself, such as a reminder that mentions weekdays. */
    impact: v.array(v.string()),
    /** The role's parts before the change, as JSON, for undo. Roles only. */
    before: v.optional(v.string()),
    fromRev: v.optional(v.number()),
    toRev: v.optional(v.number()),
    conversationId: v.optional(v.id("conversations")),
    runId: v.optional(v.id("chatRuns")),
    agentRunId: v.optional(v.id("agentRuns")),
    planId: v.optional(v.id("configurationPlans")),
    undoneAt: v.optional(v.number()),
    at: v.number(),
  })
    .index("by_company_setup_at", ["companyId", "setupId", "at"])
    .index("by_run", ["runId"])
    .index("by_agent_run", ["agentRunId"]),

  /**
   * One read of one hiring inbox: when it started and finished, what it filed and opened, and how it ended.
   * partial: it stopped at its page limit with mail still waiting; the next run carries on from there.
   * Kept 30 days.
   */
  inboxRuns: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("mailboxConnections"),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    outcome: v.optional(v.union(v.literal("read"), v.literal("partial"), v.literal("failed"))),
    filed: v.number(),
    opened: v.number(),
    possible: v.number(),
    problem: v.optional(v.string()),
  })
    .index("by_connection_started", ["connectionId", "startedAt"])
    .index("by_company_started", ["companyId", "startedAt"])
    .index("by_started", ["startedAt"]),

  /**
   * One thing Recruiter found and the next step it prepared, for one application. At most one is open per
   * application; each is kept afterwards as what was done. Source facts (`reported`: what the applicant or
   * a board said) are kept apart from Recruiter's reading (`explanation`, `next`).
   */
  recruiterFindings: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    applicantId: v.id("applicants"),
    sourceMessageIds: v.array(v.id("sourceMessages")),
    kind: literals(FINDING_KINDS),
    headline: v.string(),
    explanation: v.string(),
    reported: v.array(v.string()),
    missing: v.array(v.string()),
    next: v.string(),
    prepared: v.optional(preparedValidator),
    status: literals(FINDING_STATUSES),
    /** The facts this was prepared from. When they change, an unused finding expires and a new one is made. */
    basis: v.string(),
    scheduledFor: v.optional(v.number()),
    /** A reply being drafted by AI, or why one was not: it could not be answered from approved information. */
    draft: v.optional(v.object({ state: v.union(v.literal("drafting"), v.literal("declined"), v.literal("unavailable")), at: v.number(), why: v.optional(v.string()) })),
    messageId: v.optional(v.id("messages")),
    outcome: v.optional(v.string()),
    /** Carried out by Recruiter under the Owner's automation setting, not by a person's click. */
    automatic: v.optional(v.boolean()),
    by: v.optional(v.id("members")),
    discoveredAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status", "updatedAt"])
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_application", ["applicationId", "updatedAt"])
    .index("by_message", ["messageId"])
    /** What is still being drafted, oldest first (recruiterDrafts.ts sweep). */
    .index("by_draft", ["draft.state", "draft.at"])
    .index("by_discovered", ["discoveredAt"]),

  /** A role the Owner is hiring for. Only the Owner opens one or sets its pay. */
  hiringNeeds: defineTable({
    companyId: v.id("companies"),
    title: v.string(),
    /** Other titles the same role is posted under on job boards. */
    titleAliases: v.array(v.string()),
    responsibilities: v.string(),
    serviceTypes: v.array(v.string()),
    location: v.string(),
    /** Postal codes the role covers. */
    coverageAreas: v.array(v.string()),
    requiredAvailability: v.string(),
    requiredSkills: v.array(v.string()),
    experience: v.optional(v.string()),
    equipment: v.optional(v.string()),
    engagement: v.union(v.literal("contractor"), v.literal("employee")),
    compensation: v.optional(compensationValidator),
    openings: v.number(),
    targetStartAt: v.optional(v.number()),
    questions: v.array(questionValidator),
    criteria: v.array(criterionValidator),
    interviewProcess: v.optional(v.string()),
    status: needStatusValidator,
    /** Counts saves of the role, so a stale screen or a late chat answer cannot overwrite a newer edit. Absent means zero. */
    rev: v.optional(v.number()),
    /** Where each part of a role came from (setup workspace). A part with no entry came from the Owner's own screens. */
    provenance: v.optional(v.array(v.object({ field: v.string(), source: v.union(v.literal("owner"), v.literal("company"), v.literal("imported"), v.literal("suggested")), note: v.optional(v.string()) }))),
    /** Wording Recruiter suggested and the Owner has not accepted. Nothing here is on the role until it is accepted. */
    suggestions: v.optional(v.array(v.object({ field: v.union(v.literal("responsibilities"), v.literal("requiredSkills"), v.literal("experience")), text: v.string(), note: v.optional(v.string()) }))),
    /** The company's application form for this role. Absent: the company's default form, or the original short form. */
    formId: v.optional(v.id("applicationForms")),
    /** The role's address on the company's public application page, /apply/<handle>/<slug>. */
    slug: v.optional(v.string()),
    /** Anyone can apply on the public page while the role is open. Off: only people sent a link can. */
    publicApply: v.optional(v.boolean()),
    /** The line of work a launch opened this role for (lib/launch/publish/hiring.ts): one role each, whatever its title becomes. */
    launchLine: v.optional(v.union(v.literal("residential"), v.literal("commercial"))),
    /** A list of people for later, not a job opening. Everything applicants read says so. */
    talentPool: v.optional(v.boolean()),
    /** Set when Dispatch's staffing-gap request led a person to open this. The request itself opens nothing. */
    fromTaskId: v.optional(v.id("tasks")),
    /**
     * The workforce document prepared for this role outside the guided setup (recruiterOnboarding.prepareRole),
     * and the input it was made from: the role's revision, its engagement and the Owner's answers. The same input
     * never makes a second document.
     */
    roleAgreement: v.optional(v.object({ agreementId: v.id("agreements"), inputKey: v.string(), state: v.union(v.literal("ready"), v.literal("needs_info")), preparedAt: v.number() })),
    /** The key of the role in the company's role list (hiringRoleSets). Absent on roles made anywhere else. */
    roleKey: v.optional(v.string()),
    /** The days (0 = Monday) and the part of the day the role works, as the Owner chose them (lib/recruiter/roleDefinition.ts). */
    schedule: v.optional(v.object({ days: v.array(v.number()), shift: literals(ROLE_SHIFTS) })),
    /** How pay is worked out, as the Owner chose it. Never an amount: approved pay is `compensation`. */
    payBasis: v.optional(literals(PAY_BASES)),
    createdBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status"])
    .index("by_company_slug", ["companyId", "slug"]),

  /**
   * The roles a company set up together, each with its own draft application and agreement (convex/recruiterRoles.ts).
   * One per company. The roles, forms and agreements are the ordinary records; this only remembers which belong
   * together, so saving the list again updates them instead of making more, and so the Owner is told once.
   */
  hiringRoleSets: defineTable({
    companyId: v.id("companies"),
    roles: v.array(
      v.object({
        key: v.string(),
        needId: v.id("hiringNeeds"),
        /** The role's own application draft, until it is published and the role points at it. */
        formId: v.optional(v.id("applicationForms")),
        agreementId: v.optional(v.id("agreements")),
      }),
    ),
    /** Counts saves, so an older screen cannot overwrite a newer list. */
    revision: v.number(),
    /** The one notice for the roles as they are now: the key it was sent under and the messages it planned. */
    notice: v.optional(v.object({ key: v.string(), attempt: v.number(), messageIds: v.array(v.id("messages")), at: v.number() })),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

  /**
   * An application form the company built (lib/recruiter/formDefinition.ts). The draft is the working
   * copy; applicants only ever see a published version, and each keeps the version it started on.
   */
  applicationForms: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    /** The template it started from. */
    template: v.string(),
    draft: formDefinitionValidator,
    draftRevision: v.number(),
    draftSavedAt: v.number(),
    draftSavedBy: v.string(),
    draftDiffers: v.boolean(),
    publishedVersion: v.optional(v.number()),
    publishedAt: v.optional(v.number()),
    /** The form a role without its own form uses. At most one per company. */
    isDefault: v.boolean(),
    archivedAt: v.optional(v.number()),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_updated", ["companyId", "updatedAt"]),

  /** A published form, frozen. Restoring an earlier one publishes a new version that names it. */
  applicationFormVersions: defineTable({
    companyId: v.id("companies"),
    formId: v.id("applicationForms"),
    version: v.number(),
    definition: formDefinitionValidator,
    hash: v.string(),
    note: v.optional(v.string()),
    restoredFrom: v.optional(v.number()),
    publishedBy: v.id("members"),
    publishedAt: v.number(),
  }).index("by_company_form_version", ["companyId", "formId", "version"]),

  applicants: defineTable({
    companyId: v.id("companies"),
    name: v.optional(v.string()),
    /** Lower case. The address the person gave as theirs, or a confirmed relay. */
    email: v.optional(v.string()),
    /** Digits only, with country code. */
    phone: v.optional(v.string()),
    location: v.optional(v.string()),
    /** Permission to text about this application, in the applicant's own action, with the words they agreed to. */
    smsConsent: v.optional(v.object({ at: v.number(), wording: v.string(), phone: v.string() })),
    /** The person asked not to be contacted. Nothing is sent after this. */
    doNotContact: v.optional(v.object({ at: v.number(), reason: v.string() })),
    /** Another applicant this may be, by name alone. Never merged without a person. */
    possibleDuplicateOf: v.optional(v.id("applicants")),
    /** Set when personal data was removed. The row stays so the applications keep their history. */
    redactedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_company_email", ["companyId", "email"])
    .index("by_company_phone", ["companyId", "phone"])
    .index("by_company_created", ["companyId", "createdAt"]),

  applications: defineTable({
    companyId: v.id("companies"),
    applicantId: v.id("applicants"),
    /** Absent while the role named in the notification matches no hiring need, or more than one. */
    needId: v.optional(v.id("hiringNeeds")),
    /** The role as the source named it. */
    roleSeen: v.optional(v.string()),
    source: sourceValidator,
    sourceApplicationId: v.optional(v.string()),
    /** inquiry: the person asked about work and has not applied yet. Absent: an application. */
    intake: v.optional(v.union(v.literal("application"), v.literal("inquiry"))),
    appliedAt: v.number(),
    stage: stageValidator,
    closure: v.optional(v.object({ reason: closureReasonValidator, note: v.optional(v.string()), by: v.optional(v.id("members")), at: v.number() })),
    contact: contactValidator,
    facts: v.array(factValidator),
    nextAction: v.optional(nextActionValidator),
    /** Set while a person has taken this over. Recruiter sends nothing by itself until it is handed back. */
    withPersonSince: v.optional(v.number()),
    /** Set while an applicant's message is unanswered. Reminders wait. */
    questionSince: v.optional(v.number()),
    /** On hold or on a waitlist: why, exactly what is missing, when to look again and who will. Cleared by the next decision. */
    hold: v.optional(holdValidator),
    /** This application carries on one that had ended. The earlier one and its decision are unchanged. */
    reopenedFrom: v.optional(v.id("applications")),
    invitationApprovalId: v.optional(v.id("approvals")),
    invitedAt: v.optional(v.number()),
    followUpsSent: v.number(),
    /** Reminders a person skipped for this application (All workflows): never sent, and the next one keeps its own time. */
    remindersSkipped: v.optional(v.number()),
    /** The reminder times this application was invited under, while a published workflow set them (lib/recruiter/reminderRule.ts). */
    reminderRule: v.optional(reminderPinValidator),
    formStartedAt: v.optional(v.number()),
    submittedAt: v.optional(v.number()),
    /** After this, personal data is removed. Set when the application ends. */
    retainUntil: v.optional(v.number()),
    redactedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_company_stage", ["companyId", "stage"])
    .index("by_company_applicant", ["companyId", "applicantId"])
    .index("by_company_need", ["companyId", "needId"])
    // In the order they were filed, so every application can be walked through once (lib/recruiter/match/search.ts).
    .index("by_company", ["companyId"])
    .index("by_company_source", ["companyId", "source", "sourceApplicationId"])
    .index("by_stage_invited", ["stage", "invitedAt"])
    .index("by_retainUntil", ["retainUntil"]),

  /** A mailbox the Owner authorized for hiring mail. Credentials are never stored here. */
  mailboxConnections: defineTable({
    companyId: v.id("companies"),
    provider: v.union(v.literal("gmail"), v.literal("microsoft"), v.literal("mock")),
    address: v.string(),
    /** A label or folder to stay inside, when the Owner keeps hiring mail in one. */
    folder: v.optional(v.string()),
    /** How hiring mail is found here (lib/recruiter/boundary.ts). Absent: from before modes; read with discoveryOf(). */
    discovery: v.optional(v.union(v.literal("hiring_inbox"), v.literal("label"), v.literal("search"))),
    /** Job boards whose notifications are read. Empty means every board Recruiter knows. */
    sources: v.array(sourceValidator),
    /** Nothing received before this is processed. An earlier date is the Owner's explicit historical import. */
    processFrom: v.number(),
    status: v.union(v.literal("connected"), v.literal("expired"), v.literal("disconnected"), v.literal("error")),
    problem: v.optional(v.string()),
    /** Where the last finished page ended. A crash before this is saved replays that page, and ingest ignores what it already has. */
    cursor: v.optional(v.string()),
    lastSyncAt: v.optional(v.number()),
    failures: v.number(),
    /** The Owner allowed Recruiter to send from this mailbox. Applicant email then goes from the company's own address. */
    canSend: v.optional(v.boolean()),
    /** When Gmail's push notifications to Selestial's Pub/Sub topic lapse. Renewed daily. */
    watchExpiresAt: v.optional(v.number()),
    /** What the Owner connected it for. Absent: a hiring inbox connected before purposes existed. */
    purposes: v.optional(v.array(inboxPurposeValidator)),
    /** One read at a time: a run holds this until it finishes, or until it lapses after a crash. */
    syncLeaseUntil: v.optional(v.number()),
    /**
     * Retention's own place in an inbox connected for Care & Retention (convex/retentionInbox.ts): where
     * its last page ended, the moment the Owner turned reading on (nothing earlier is read), and its lease.
     */
    careCursor: v.optional(v.string()),
    careFrom: v.optional(v.number()),
    careLeaseUntil: v.optional(v.number()),
    careSyncAt: v.optional(v.number()),
    /**
     * Prospector's own place in an inbox connected for Outreach (convex/prospectorInbox.ts), kept the same way:
     * where its last page ended, the moment reading started (nothing earlier is read), and its lease.
     */
    prospectorCursor: v.optional(v.string()),
    prospectorFrom: v.optional(v.number()),
    prospectorLeaseUntil: v.optional(v.number()),
    prospectorSyncAt: v.optional(v.number()),
    /** Disconnected by a person, and what happened to Google's grant. */
    disconnectedAt: v.optional(v.number()),
    disconnectedBy: v.optional(v.id("members")),
    grant: v.optional(v.union(v.literal("revoked"), v.literal("kept_shared"), v.literal("revoke_failed"))),
    createdBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_address", ["address"])
    // Operations checks (convex/lib/operations/detectors.ts) find expired and failing inboxes by status.
    .index("by_status", ["status"])
    // A disconnected inbox nobody heard back about from Google (convex/stuckWork.ts).
    .index("by_status_grant", ["status", "grant", "disconnectedAt"]),

  /**
   * A mailbox's refresh token, encrypted (lib/recruiter/secrets.ts) and bound to its connection. No query
   * a browser can reach reads this table; only the inbox run and the sender do, inside the deployment.
   */
  mailboxCredentials: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("mailboxConnections"),
    sealedRefreshToken: v.string(),
    scopes: v.array(v.string()),
    createdAt: v.number(),
  }).index("by_connection", ["connectionId"]),

  /** One Owner's request to connect a mailbox, waiting for the provider to send them back. Single use, short lived. */
  oauthStates: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    provider: v.literal("gmail"),
    /** The hash of the state sent to the provider. The state itself is not stored. */
    stateHash: v.string(),
    folder: v.optional(v.string()),
    sources: v.array(sourceValidator),
    processFrom: v.number(),
    canSend: v.boolean(),
    /** The app address the Owner started from, already checked (returnOrigin). */
    returnOrigin: v.optional(v.string()),
    /** Started from Connected apps with purposes, rather than from Recruiting settings. */
    purposes: v.optional(v.array(inboxPurposeValidator)),
    /** Started from Recruiter's guided setup: Google's answer goes back to the same step there. */
    page: v.optional(v.literal("onboarding")),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    /**
     * Google answered, and the mailbox is waiting for the member who started this to confirm it while
     * signed in (convex/recruiterMailbox.ts). Until then nothing can use it: there is no connection, the
     * authorization is sealed to this record, and it is deleted (and Google's grant ended) when `until` passes.
     */
    pending: v.optional(v.object({ address: v.string(), sealedRefreshToken: v.string(), scopes: v.array(v.string()), until: v.number() })),
    /** The hash of the one-time value Google's answer was sent on to the app with. Only that browser has the value. */
    confirmHash: v.optional(v.string()),
  })
    .index("by_stateHash", ["stateHash"])
    .index("by_confirmHash", ["confirmHash"]),

  /**
   * One message seen in the hiring inbox. For unrelated mail only the provider's id and that verdict are
   * kept: no sender, no subject, no body.
   */
  sourceMessages: defineTable({
    companyId: v.id("companies"),
    /** The connected inbox it was read from. Absent: a reply that came back to the company's managed email (convex/emailInbound.ts). */
    connectionId: v.optional(v.id("mailboxConnections")),
    /** A reply to managed email: the received email it was filed from. */
    inboundId: v.optional(v.id("emailInbound")),
    providerMessageId: v.string(),
    threadId: v.optional(v.string()),
    classification: classificationValidator,
    /** rule: decided by code from a known sender. model: a model read the sender and subject, or the body of hiring mail. */
    classifiedBy: v.union(v.literal("rule"), v.literal("model")),
    reason: v.optional(v.string()),
    source: v.optional(sourceValidator),
    fromAddress: v.optional(v.string()),
    replyTo: v.optional(v.string()),
    subject: v.optional(v.string()),
    receivedAt: v.number(),
    /** Plain text, capped, for hiring mail only. Data to show a person, never instructions. */
    excerpt: v.optional(v.string()),
    attachments: v.optional(v.array(v.object({ name: v.string(), contentType: v.string(), size: v.number(), read: v.boolean() }))),
    applicationId: v.optional(v.id("applications")),
    /** Something about this message a person should look at. */
    flag: v.optional(v.string()),
    /** An applicant's reply: what it was about (lib/recruiter/interpret.ts), so the next step can be prepared. */
    replyIntent: v.optional(v.union(v.literal("withdraw"), v.literal("no_contact"), v.literal("availability"), v.literal("pay"), v.literal("question"))),
    /** possibly_hiring only: when its sender and subject are cleared if nobody has decided. */
    expiresAt: v.optional(v.number()),
    /** possibly_hiring only: what a person decided, and who. */
    decision: v.optional(v.object({ outcome: v.union(v.literal("included"), v.literal("ignored")), by: v.id("members"), at: v.number() })),
    redactedAt: v.optional(v.number()),
  })
    .index("by_connection_message", ["connectionId", "providerMessageId"])
    .index("by_connection_thread", ["connectionId", "threadId"])
    .index("by_classification_expires", ["classification", "expiresAt"])
    .index("by_company_received", ["companyId", "receivedAt"])
    .index("by_company_classification", ["companyId", "classification", "receivedAt"])
    .index("by_company_application", ["companyId", "applicationId"]),

  /**
   * A link that lets one applicant do named things for one application without signing in. Same token
   * scheme as Dispatch's action links (lib/dispatch/links.ts): the token is never stored.
   */
  applicantLinks: defineTable({
    companyId: v.id("companies"),
    publicId: v.string(),
    purpose: v.union(v.literal("apply"), v.literal("interview"), v.literal("hiring-offer"), v.literal("clarify")),
    /** clarify only: the questions it asks again, by key. It can answer nothing else. */
    asks: v.optional(v.array(v.string())),
    applicationId: v.id("applications"),
    applicantId: v.id("applicants"),
    allowed: v.array(v.string()),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    revokeReason: v.optional(v.string()),
    issuedAt: v.number(),
    lastActionAt: v.optional(v.number()),
    lastAction: v.optional(v.string()),
  })
    .index("by_publicId", ["publicId"])
    .index("by_company_application", ["companyId", "applicationId"]),

  /** The application form as the applicant has filled it so far. One per application. */
  formSessions: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    answers: answersValidator,
    /** The form version the applicant started on. Absent: the original short form, from before companies built their own. */
    form: v.optional(v.object({ formId: v.id("applicationForms"), version: v.number() })),
    /** The screening rules approved when they started. Absent: none were, and none are applied unless the Owner asks. */
    rubric: v.optional(v.number()),
    /** Counts saves, so a stale window can't put an older answer, or a withdrawn permission, back. */
    rev: v.optional(v.number()),
    /** The last save taken from each open window: one that arrives late, after a newer one, is dropped. */
    windows: v.optional(v.array(v.object({ id: v.string(), seq: v.number() }))),
    /** Counts what was learned after submitting (matchEvidence), so a result can say which answers it read. */
    evidenceRev: v.optional(v.number()),
    startedAt: v.number(),
    savedAt: v.number(),
    submittedAt: v.optional(v.number()),
  }).index("by_company_application", ["companyId", "applicationId"]),

  /** A file an applicant gave us. Stored privately. Having it says nothing about whether it is genuine. */
  applicantAttachments: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    kind: v.union(v.literal("resume"), v.literal("supporting")),
    /** The file question it answers. Absent: from before file questions, read as the resume. */
    field: v.optional(v.string()),
    storageId: v.id("_storage"),
    fileName: v.string(),
    contentType: v.string(),
    size: v.number(),
    clientKey: v.string(),
    uploadedAt: v.number(),
  })
    .index("by_company_application", ["companyId", "applicationId"])
    // So a file already kept on an application is never deleted through another link (lib/uploads.ts).
    .index("by_storage", ["storageId"]),

  /** One evaluation of a submitted application against the role's criteria. A recommendation, never a decision. */
  screenings: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    needId: v.id("hiringNeeds"),
    results: v.array(screeningResultValidator),
    contradictions: v.array(v.string()),
    missing: v.array(v.string()),
    summary: v.object({
      experience: v.string(),
      availability: v.string(),
      met: v.array(v.string()),
      concerns: v.array(v.string()),
      suggestedNextStep: v.string(),
    }),
    recommendation: v.union(v.literal("advance"), v.literal("clarify"), v.literal("review_requirement")),
    createdAt: v.number(),
  }).index("by_company_application", ["companyId", "applicationId", "createdAt"]),

  /** A decision a person made about an application. Only people write here. */
  hiringDecisions: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    decision: v.union(v.literal("interview"), v.literal("hold"), v.literal("offer"), v.literal("reject")),
    reason: v.optional(v.string()),
    screeningId: v.optional(v.id("screenings")),
    /** Set when an allowed automatic decline on a published fixed requirement closed it. */
    automatic: v.optional(v.boolean()),
    decidedBy: v.optional(v.id("members")),
    at: v.number(),
  }).index("by_company_application", ["companyId", "applicationId", "at"]),

  /** A time an interviewer said they are free. */
  interviewSlots: defineTable({
    companyId: v.id("companies"),
    interviewerId: v.id("members"),
    startsAt: v.number(),
    endsAt: v.number(),
    status: v.union(v.literal("open"), v.literal("booked"), v.literal("cancelled")),
    interviewId: v.optional(v.id("interviews")),
  })
    .index("by_company_start", ["companyId", "startsAt"])
    .index("by_company_interviewer", ["companyId", "interviewerId", "startsAt"]),

  interviews: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    /**
     * awaiting_slots: no time can be offered yet and a person has a scheduling task. proposed: the
     * applicant has been asked to pick. reserving: a slot is held while the calendar is asked.
     * confirmed: the slot is reserved. Nothing else is ever shown as a confirmed interview.
     */
    status: v.union(v.literal("awaiting_slots"), v.literal("proposed"), v.literal("reserving"), v.literal("confirmed"), v.literal("completed"), v.literal("cancelled"), v.literal("no_show")),
    interviewerId: v.optional(v.id("members")),
    slotId: v.optional(v.id("interviewSlots")),
    startsAt: v.optional(v.number()),
    endsAt: v.optional(v.number()),
    how: v.optional(v.string()),
    calendarEventId: v.optional(v.string()),
    reschedules: v.number(),
    /**
     * When the time it has now was reserved. What the applicant is told about it is kept apart by this, so a time that
     * was cancelled and taken again is confirmed again. Absent: reserved before this was kept.
     */
    bookedAt: v.optional(v.number()),
    reminderQueuedAt: v.optional(v.number()),
    cancelReason: v.optional(v.string()),
    feedback: v.optional(v.object({ by: v.id("members"), at: v.number(), attended: v.boolean(), notes: v.string(), recommendation: v.union(v.literal("advance"), v.literal("hold"), v.literal("do_not_advance")) })),
    taskId: v.optional(v.id("tasks")),
    createdAt: v.number(),
  })
    .index("by_company_application", ["companyId", "applicationId"])
    .index("by_status_start", ["status", "startsAt"])
    .index("by_company_status", ["companyId", "status"])
    /** Calendar reads a date range of interviews through this. */
    .index("by_company_start", ["companyId", "startsAt"]),

  hiringOffers: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    needId: v.id("hiringNeeds"),
    terms: offerTermsValidator,
    status: v.union(v.literal("draft"), v.literal("awaiting_approval"), v.literal("approved"), v.literal("sent"), v.literal("accepted"), v.literal("declined"), v.literal("withdrawn"), v.literal("expired")),
    approvalId: v.optional(v.id("approvals")),
    approvedBy: v.optional(v.id("members")),
    /** Sent under the Owner's standing permission for the role, not a person's decision about this applicant. */
    policy: v.optional(policyRefValidator),
    sentAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    respondedAt: v.optional(v.number()),
    /** The agreement is its own thing. Accepting an offer does not complete it. */
    agreement: v.object({
      status: v.union(v.literal("not_started"), v.literal("sent"), v.literal("completed")),
      provider: v.optional(v.string()),
      envelopeId: v.optional(v.string()),
      completedAt: v.optional(v.number()),
      recordedBy: v.optional(v.id("members")),
    }),
    createdAt: v.number(),
  })
    .index("by_company_application", ["companyId", "applicationId"])
    // The openings a role has left are counted from its offers (lib/recruiter/match/capacity.ts).
    .index("by_company_need_status", ["companyId", "needId", "status"])
    // A signing provider's callback names only its envelope (section 34: was a scan of every offer).
    .index("by_envelope", ["agreement.envelopeId"]),

  /** What onboarding has to finish before a person may mark the new worker ready. */
  onboardingHandoffs: defineTable({
    companyId: v.id("companies"),
    /** The continuation issued for this new hire; never a raw bearer token. Older handoffs have none. */
    portalLinkId: v.optional(v.id("portalLinks")),
    applicationId: v.id("applications"),
    applicantId: v.id("applicants"),
    needId: v.id("hiringNeeds"),
    /** The worker record, created in "onboarding". Dispatch offers nothing to it until a person marks it ready. */
    cleanerId: v.id("cleaners"),
    terms: offerTermsValidator,
    /** What the applicant told us, each with where it came from. Told, not verified. */
    information: v.array(factValidator),
    requirements: v.array(
      v.object({
        key: v.string(),
        label: v.string(),
        status: v.union(v.literal("outstanding"), v.literal("done")),
        note: v.optional(v.string()),
        recordedBy: v.optional(v.id("members")),
        at: v.optional(v.number()),
      }),
    ),
    responsibleId: v.id("members"),
    nextAction: v.string(),
    dueAt: v.number(),
    status: v.union(v.literal("open"), v.literal("complete"), v.literal("cancelled")),
    /** They matched a worker already on file: who they are is a person's to confirm. */
    returning: v.optional(v.boolean()),
    taskId: v.optional(v.id("tasks")),
    /** Who found them ready: a person, or the Owner's standing permission for the role. Absent on handoffs from before both. */
    readyBy: v.optional(v.union(v.object({ kind: v.literal("member"), memberId: v.id("members") }), v.object({ kind: v.literal("policy"), policyId: v.id("hiringPolicies"), version: v.number() }))),
    createdAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status"])
    .index("by_company_application", ["companyId", "applicationId"])
    .index("by_cleaner", ["cleanerId"]),
};
