/**
 * What screening by rules and the hiring path keep (docs/recruiter/15-screening-and-hiring-path.md). The application,
 * its form session, the offer, the onboarding handoff and the worker record stay what they were; these tables hold the
 * rules a role is screened on, each result as it was found, the standing permission an Owner gave for one role, and a
 * search copy of each application that can be thrown away and built again.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { clauseValidator, customVarValidator, termsValidator } from "../../agreements/schema";
import { literals } from "../../statuses";
import { answerValidator, CLOSURE_REASONS, offerTermsValidator, SOURCES, STAGES } from "../schema";
import { EVIDENCE_SOURCES, RULE_STATES, RULE_USES, rubricValidator, STANDINGS } from "./shapes";

export const formPinValidator = v.object({ formId: v.id("applicationForms"), version: v.number() });

export const ruleResultValidator = v.object({
  key: v.string(),
  label: v.string(),
  use: literals(RULE_USES),
  state: literals(RULE_STATES),
  answer: v.string(),
  needs: v.string(),
  why: v.string(),
  source: v.union(literals(EVIDENCE_SOURCES), v.null()),
  at: v.union(v.number(), v.null()),
  weight: v.number(),
  earned: v.number(),
  ask: v.string(),
  field: v.string(),
  missing: v.union(v.string(), v.null()),
});

export const requirementValidator = v.union(v.literal("met"), v.literal("unmet"), v.literal("conflicting"), v.literal("unknown"), v.literal("review"), v.literal("none"));
export const standingValidator = literals(STANDINGS);
export const NEXT = ["you", "recruiter", "applicant", "nobody"] as const;
export const nextValidator = literals(NEXT);

// ── The hiring path ──────────────────────────────────────────────────────────────────────────────

export const PATHS = ["interview_review", "skip_interview_review", "skip_interview_auto"] as const;
export type Path = (typeof PATHS)[number];
export const pathValidator = literals(PATHS);

/**
 * Where one application is on the automatic path. Not its pipeline stage (applications.stage) and not whether a message
 * arrived (messages.status): this says what happens next and who has to act.
 *
 *  - checking: just joined, or being looked at. The next look says which of the others it is.
 *  - needs_information: the applicant was asked for what is missing.
 *  - exception: a person has to decide something the approved rules don't cover. `task` says what.
 *  - capacity: everything is met and every opening is taken. In line, in the order they became eligible.
 *  - offer_sending: an opening is held and the offer is with the sender. Not known to have gone yet.
 *  - awaiting_acceptance: the email service took the offer.
 *  - onboarding: they accepted and have steps to finish.
 *  - needs_verification: a step only the office can check is all that holds it.
 *  - waiting_owner: ready for work; this path leaves the last step to the Owner.
 *  - activated: active, by this path or by a person.
 *  - manual: a person took it off the path.
 *  - ended: declined, withdrawn, expired or closed.
 */
export const ROUTE_STATES = ["checking", "needs_information", "exception", "capacity", "offer_sending", "awaiting_acceptance", "onboarding", "needs_verification", "waiting_owner", "activated", "manual", "ended"] as const;
export type RouteState = (typeof ROUTE_STATES)[number];
export const routeStateValidator = literals(ROUTE_STATES);
/** States in which the path still has something to do or to watch. */
export const LIVE_ROUTE: readonly RouteState[] = ["checking", "needs_information", "exception", "capacity", "offer_sending", "awaiting_acceptance", "onboarding", "needs_verification", "waiting_owner"];

// ── Filters and views ────────────────────────────────────────────────────────────────────────────

const many = <T extends string>(values: readonly [T, T, ...T[]]) => v.optional(v.array(literals(values)));
/** The first five are facts about the application; the last two depend on the time and are worked out when asked. */
export const PENDING = ["missing_answer", "conflict", "person_check", "delivery_problem", "reply_waiting", "follow_up_overdue", "hold_due"] as const;
export type Pending = (typeof PENDING)[number];
export const HOLD_KINDS = ["hold", "waitlist"] as const;

/**
 * The one filter every list of applicants takes: the Applicants page, the board, saved views, links, exports, the agent
 * and Company Chat. Groups are joined with "and". Inside a group any one matches, except where `match` says every one.
 */
export const applicantFilterValidator = v.object({
  needId: v.optional(v.id("hiringNeeds")),
  /** Applications matched to no role. */
  unmatched: v.optional(v.boolean()),
  open: v.optional(v.boolean()),
  stages: many(STAGES),
  next: many(NEXT),
  sources: many(SOURCES),
  appliedFrom: v.optional(v.number()),
  appliedTo: v.optional(v.number()),
  requirement: v.optional(v.array(requirementValidator)),
  standings: many(STANDINGS),
  /** Complete scores only, on one role's current rules. A range never matches a line it might not reach. */
  scoreMin: v.optional(v.number()),
  scoreMax: v.optional(v.number()),
  evidence: v.optional(v.union(v.literal("complete"), v.literal("incomplete"))),
  /** The days, and hours when given, someone said they can work. */
  shift: v.optional(v.object({ days: v.array(v.string()), match: v.union(v.literal("all"), v.literal("any")), from: v.optional(v.number()), to: v.optional(v.number()) })),
  areas: v.optional(v.object({ values: v.array(v.string()), match: v.union(v.literal("all"), v.literal("any")) })),
  experienceMin: v.optional(v.number()),
  jobsMin: v.optional(v.number()),
  pending: v.optional(v.object({ values: v.array(literals(PENDING)), match: v.union(v.literal("all"), v.literal("any")) })),
  hold: many(HOLD_KINDS),
  holdDueBy: v.optional(v.number()),
  overdue: v.optional(v.boolean()),
  interviewerId: v.optional(v.id("members")),
  routes: many(ROUTE_STATES),
  stale: v.optional(v.boolean()),
  /** Words in the name or role. Never kept in a link or a saved view. */
  text: v.optional(v.string()),
});
export type ApplicantFilter = typeof applicantFilterValidator.type;

export const SORTS = ["newest", "oldest", "due", "score"] as const;
export type Sort = (typeof SORTS)[number];
export const sortValidator = literals(SORTS);

/** Bumped when the search copy's shape changes. Copies with a lower number are built again. */
export const SEARCH_VERSION = 1;

export const matchTables = {
  /** A role's screening: the draft being worked on and which version applicants are screened by. One per role. */
  screeningRubrics: defineTable({
    companyId: v.id("companies"),
    needId: v.id("hiringNeeds"),
    draft: rubricValidator,
    /** Counts saves, so an approval of an earlier draft is refused. */
    draftRevision: v.number(),
    draftSavedAt: v.number(),
    /** A member, or Recruiter for the member who asked. */
    draftSavedBy: v.id("members"),
    draftBy: v.union(v.literal("person"), v.literal("recruiter")),
    /** The application being prepared beside the rules, when the role didn't have one of its own. The role answers it once approved. */
    formId: v.optional(v.id("applicationForms")),
    publishedVersion: v.optional(v.number()),
    publishedAt: v.optional(v.number()),
    /** Off: new applicants are read as they were before rules existed. Results already found are kept. */
    on: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_need", ["companyId", "needId"]),

  /** Approved rules, frozen, with the form version they were approved beside. An application keeps the version it started on. */
  screeningRubricVersions: defineTable({
    companyId: v.id("companies"),
    needId: v.id("hiringNeeds"),
    version: v.number(),
    rubric: rubricValidator,
    hash: v.string(),
    form: v.union(formPinValidator, v.null()),
    approvedBy: v.id("members"),
    approvedAt: v.number(),
  }).index("by_company_need_version", ["companyId", "needId", "version"]),

  /** One screening of one application by one version of the rules. Never changed afterwards; the newest one stands. */
  matchEvaluations: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    needId: v.id("hiringNeeds"),
    rubricVersion: v.number(),
    form: v.union(formPinValidator, v.null()),
    /** Which state of the answers it read. The same rules on the same answers are never recorded twice. */
    evidenceRev: v.number(),
    trigger: v.union(v.literal("submitted"), v.literal("corrected"), v.literal("rescreened"), v.literal("backfill")),
    results: v.array(ruleResultValidator),
    requirement: requirementValidator,
    standing: standingValidator,
    points: v.object({ applicable: v.number(), earned: v.number(), unknown: v.number() }),
    low: v.union(v.number(), v.null()),
    high: v.union(v.number(), v.null()),
    coverage: v.union(v.number(), v.null()),
    complete: v.boolean(),
    notAsked: v.array(v.string()),
    nextStep: v.string(),
    reason: v.optional(v.string()),
    by: v.optional(v.id("members")),
    at: v.number(),
  })
    .index("by_company_application", ["companyId", "applicationId", "at"])
    .index("by_company_need_version", ["companyId", "needId", "rubricVersion", "at"]),

  /**
   * What was learned after the applicant submitted, beside what they submitted and never over it. An answer that differs
   * from theirs is a conflict until a person says which one stands. `override`: a person set the result aside, and why.
   */
  matchEvidence: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    kind: v.union(v.literal("answer"), v.literal("check"), v.literal("override")),
    /** answer: the question's key. check: the rule's key. override: "result". */
    key: v.string(),
    value: v.optional(answerValidator),
    outcome: v.optional(v.union(v.literal("met"), v.literal("unmet"))),
    source: literals(EVIDENCE_SOURCES),
    /** Set once a person chose between two answers. Until then a different answer is a conflict. */
    settled: v.optional(v.object({ stands: v.union(v.literal("submitted"), v.literal("recorded")), by: v.id("members"), at: v.number(), reason: v.string() })),
    note: v.optional(v.string()),
    /** Absent when the applicant answered on their own link. */
    by: v.optional(v.id("members")),
    at: v.number(),
    /** A later record for the same key replaced it. Kept as history. */
    replacedAt: v.optional(v.number()),
  }).index("by_company_application", ["companyId", "applicationId", "at"]),

  /** A resumable screening of applications that came before the rules. It writes results and nothing else. */
  matchBackfills: defineTable({
    companyId: v.id("companies"),
    needId: v.id("hiringNeeds"),
    rubricVersion: v.number(),
    status: v.union(v.literal("running"), v.literal("done"), v.literal("stopped")),
    cursor: v.optional(v.number()),
    looked: v.number(),
    screened: v.number(),
    skipped: v.number(),
    startedBy: v.id("members"),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index("by_company_need", ["companyId", "needId", "startedAt"]),

  /**
   * One application as the lists filter and order it. Built from the real records and never read as one of them: a row is
   * replaced whenever its application changes, checked again on a schedule, and can be deleted and rebuilt at any time.
   * It holds the applicant's name to search by and no other contact, answer in their words, or file.
   */
  applicationSearch: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    applicantId: v.id("applicants"),
    needId: v.optional(v.id("hiringNeeds")),
    /** "yes" or "no", not a boolean, so an index range reads the same as the other parts. */
    open: v.union(v.literal("yes"), v.literal("no")),
    stage: literals(STAGES),
    next: nextValidator,
    source: literals(SOURCES),
    closure: v.optional(literals(CLOSURE_REASONS)),
    appliedAt: v.number(),
    submittedAt: v.optional(v.number()),
    dueAt: v.number(),
    /** Lower case: the name and the role. Emptied when the applicant's details are removed. */
    text: v.string(),
    requirement: requirementValidator,
    standing: standingValidator,
    evaluationId: v.optional(v.id("matchEvaluations")),
    rubricVersion: v.number(),
    /** The complete score, or -1 while there is none. Only a complete score is ever ordered by. */
    score: v.number(),
    low: v.optional(v.number()),
    high: v.optional(v.number()),
    complete: v.boolean(),
    stale: v.boolean(),
    days: v.array(v.string()),
    hours: v.array(v.string()),
    areas: v.array(v.string()),
    experienceYears: v.optional(v.number()),
    jobsPerWeek: v.optional(v.number()),
    pending: v.array(literals(PENDING)),
    hold: v.optional(literals(HOLD_KINDS)),
    holdDueAt: v.optional(v.number()),
    interviewerId: v.optional(v.id("members")),
    route: v.optional(routeStateValidator),
    version: v.number(),
    /** Goes up each time anything above changes, so acting on a list acts only on what was on screen. */
    rev: v.number(),
    builtAt: v.number(),
  })
    .index("by_application", ["applicationId"])
    .index("by_company_open_applied", ["companyId", "open", "appliedAt"])
    .index("by_company_applied", ["companyId", "appliedAt"])
    .index("by_company_need_applied", ["companyId", "needId", "appliedAt"])
    .index("by_company_stage_applied", ["companyId", "stage", "appliedAt"])
    .index("by_company_standing_applied", ["companyId", "standing", "appliedAt"])
    .index("by_company_route_applied", ["companyId", "route", "appliedAt"])
    .index("by_company_hold_due", ["companyId", "hold", "holdDueAt"])
    .index("by_company_open_due", ["companyId", "open", "dueAt"])
    .index("by_company_need_score", ["companyId", "needId", "rubricVersion", "score"]),

  /** Whether a company's search copy is whole. Until it is, a list says how far it has got instead of looking complete. */
  applicationSearchState: defineTable({
    companyId: v.id("companies"),
    version: v.number(),
    status: v.union(v.literal("building"), v.literal("ready")),
    cursor: v.optional(v.number()),
    built: v.number(),
    /** Rows a scheduled check found out of step and put right. */
    repaired: v.number(),
    checkCursor: v.optional(v.number()),
    checkedAt: v.optional(v.number()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_company", ["companyId"])
    .index("by_status", ["status"]),

  /** A filter someone kept. Private unless a Manager or the Owner shared it with the recruiting team. */
  applicantViews: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    filter: applicantFilterValidator,
    sort: sortValidator,
    shared: v.boolean(),
    createdBy: v.id("members"),
    /** Made by Recruiter when the member asked in chat. */
    byRecruiter: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company", ["companyId", "createdAt"]),

  /**
   * The Owner's standing permission for one role (section "Hiring path"): exactly which role, terms, rules, form and
   * onboarding it covers, how many people, until when, and which of the two steps Recruiter may take. Each approval is a
   * new row; a change to anything it names ends it until the Owner approves again. Never a member's decision about a person.
   */
  hiringPolicies: defineTable({
    companyId: v.id("companies"),
    needId: v.id("hiringNeeds"),
    version: v.number(),
    path: pathValidator,
    /** The two permissions, given separately. */
    maySendOffer: v.boolean(),
    mayActivate: v.boolean(),
    status: v.union(v.literal("active"), v.literal("paused"), v.literal("replaced"), v.literal("revoked")),
    /** Exactly what each offer says. Copied into the offer, never read again from the role. */
    terms: offerTermsValidator,
    rubricVersion: v.number(),
    rubricHash: v.string(),
    form: v.union(formPinValidator, v.null()),
    /** The published onboarding content's version, the steps a worker of this kind finishes before work, and the agreement type they sign. */
    onboardingVersion: v.number(),
    onboardingHash: v.string(),
    agreementType: v.string(),
    /** The agreement signed ahead for the role when this was approved, if there was one. */
    agreement: v.optional(v.object({ standingId: v.id("standingAgreements"), version: v.number() })),
    /** The most people it may bring in. Never above the role's openings. */
    seats: v.number(),
    /** Only applications submitted from here on. */
    from: v.number(),
    until: v.number(),
    hash: v.string(),
    approvedBy: v.id("members"),
    approvedAt: v.number(),
    pausedAt: v.optional(v.number()),
    pausedBy: v.optional(v.id("members")),
    pauseReason: v.optional(v.string()),
    endedAt: v.optional(v.number()),
    endedBy: v.optional(v.id("members")),
    endReason: v.optional(v.string()),
    lastRunAt: v.optional(v.number()),
  })
    .index("by_company_need_version", ["companyId", "needId", "version"])
    .index("by_company_status", ["companyId", "status"])
    .index("by_status", ["status"]),

  /**
   * A role's working agreement, read and signed ahead by the Owner (match/agreement.ts). A change is a new row. Each copy
   * made from it differs only by the person's name and start date.
   */
  standingAgreements: defineTable({
    companyId: v.id("companies"),
    needId: v.id("hiringNeeds"),
    version: v.number(),
    status: v.union(v.literal("active"), v.literal("replaced"), v.literal("ended")),
    docType: v.string(),
    title: v.string(),
    /** The clauses and answers it is made from, copied, and what the role said then. */
    kit: v.object({ clauses: v.array(clauseValidator), extra: v.optional(v.array(customVarValidator)) }),
    terms: termsValidator,
    roleTerms: termsValidator,
    sourceTemplate: v.object({ kind: v.union(v.literal("catalog"), v.literal("company")), key: v.string(), templateId: v.optional(v.id("agreementTemplates")), version: v.optional(v.number()) }),
    engagement: offerTermsValidator.fields.engagement,
    pay: offerTermsValidator.fields.pay,
    /** The exact document the Owner read, and its hash. */
    markdown: v.string(),
    textHash: v.string(),
    /** The Owner, as they sign: themselves and nobody else. */
    signer: v.object({ memberId: v.id("members"), name: v.string(), email: v.string() }),
    typedName: v.string(),
    consent: v.string(),
    hash: v.string(),
    approvedAt: v.number(),
    /** People who accepted before this are left to the office. */
    from: v.number(),
    endedAt: v.optional(v.number()),
    endedBy: v.optional(v.id("members")),
    endReason: v.optional(v.string()),
  })
    .index("by_company_need_version", ["companyId", "needId", "version"])
    .index("by_status", ["status"]),

  /** One application on the automatic path. One row per application, kept after it ends as what happened. */
  hiringRoutes: defineTable({
    companyId: v.id("companies"),
    needId: v.id("hiringNeeds"),
    applicationId: v.id("applications"),
    policyId: v.id("hiringPolicies"),
    policyVersion: v.number(),
    state: routeStateValidator,
    /** What happens next, what holds it, and who has to act, as a person reads them. */
    what: v.string(),
    blocker: v.optional(v.string()),
    who: v.union(v.literal("recruiter"), v.literal("applicant"), v.literal("office"), v.literal("owner"), v.literal("nobody")),
    /** A machine-readable reason for an exception, so the same one is never raised twice. */
    code: v.optional(v.string()),
    /** What a person looked at and let go on, each once and for that reason only. */
    cleared: v.optional(v.array(v.object({ code: v.string(), by: v.id("members"), at: v.number(), reason: v.string() }))),
    /** Paused by a person for this applicant only. */
    pausedAt: v.optional(v.number()),
    pausedBy: v.optional(v.id("members")),
    /** When they became eligible: the order of the line for an opening. */
    eligibleAt: v.optional(v.number()),
    clarifiedAt: v.optional(v.number()),
    offerId: v.optional(v.id("hiringOffers")),
    handoffId: v.optional(v.id("onboardingHandoffs")),
    evaluationId: v.optional(v.id("matchEvaluations")),
    activatedAt: v.optional(v.number()),
    checkedAt: v.number(),
    nextCheckAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_application", ["applicationId"])
    .index("by_company_need_state", ["companyId", "needId", "state", "eligibleAt"])
    .index("by_company_state", ["companyId", "state", "updatedAt"])
    .index("by_state_check", ["state", "nextCheckAt"]),

  /** One guided call: what was asked, the answers in structured form, the scenario and a person's reading of it. Never scored. */
  phoneScreens: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    interviewId: v.optional(v.id("interviews")),
    needId: v.id("hiringNeeds"),
    status: v.union(v.literal("draft"), v.literal("complete")),
    rev: v.number(),
    answers: v.record(v.string(), v.object({ value: v.optional(answerValidator), note: v.optional(v.string()) })),
    /** What the person described doing, as actions someone could see, and the caller's reading. */
    scenarios: v.array(v.object({ key: v.string(), question: v.string(), answer: v.string(), actions: v.array(v.string()), reading: v.union(v.literal("covers_it"), v.literal("partly"), v.literal("not_covered"), v.literal("not_asked")) })),
    outcome: v.optional(v.union(v.literal("interview"), v.literal("offer"), v.literal("hold"), v.literal("waitlist"), v.literal("ask"), v.literal("undecided"))),
    summary: v.optional(v.string()),
    startedBy: v.id("members"),
    startedAt: v.number(),
    savedBy: v.id("members"),
    savedAt: v.number(),
    completedAt: v.optional(v.number()),
  }).index("by_company_application", ["companyId", "applicationId", "startedAt"]),
};
