/** The shapes and lists screening by rules is built from. Apart from the code that uses them, so the schema loads nothing else. */
import { v } from "convex/values";

import { literals } from "../../statuses";

export const RUBRIC_VERSION = 1;

export const RULE_USES = ["required", "preferred", "manual"] as const;
export type RuleUse = (typeof RULE_USES)[number];

const match = v.union(v.literal("all"), v.literal("any"));

export const ruleTestValidator = v.union(
  /** A yes-or-no or one-choice answer is one of these. */
  v.object({ kind: v.literal("one_of"), values: v.array(v.string()) }),
  v.object({ kind: v.literal("at_least"), value: v.number() }),
  /** Several choices: every one of these, any of these, or at least so many of them (`atLeast`, with "any"). */
  v.object({ kind: v.literal("includes"), values: v.array(v.string()), match, atLeast: v.optional(v.number()) }),
  /**
   * Days with times. Each day named needs free time across the whole window, or at least `minutes` of it.
   * A window that ends at or before it starts runs past midnight into the next day.
   */
  v.object({ kind: v.literal("hours"), days: v.array(v.string()), from: v.number(), to: v.number(), match, atLeast: v.optional(v.number()), minutes: v.optional(v.number()) }),
  /** A date answer is this date or earlier (YYYY-MM-DD). */
  v.object({ kind: v.literal("by_date"), date: v.string() }),
  v.object({ kind: v.literal("person_reviews") }),
);
export type RuleTest = typeof ruleTestValidator.type;

export const ruleValidator = v.object({
  key: v.string(),
  label: v.string(),
  use: literals(RULE_USES),
  /** The question it reads: a standard field's name, `q.<role question>` or `f.<form question>`. */
  field: v.string(),
  test: ruleTestValidator,
  /** Preferred rules only. Zero otherwise. */
  weight: v.number(),
  /** What Recruiter asks when the answer is missing. */
  ask: v.string(),
  /** Counts only when another answer is this. Otherwise it is not applicable and leaves the total. */
  onlyIf: v.optional(v.object({ field: v.string(), equals: v.string() })),
  /** Why the job needs it, for the Owner's record. */
  because: v.optional(v.string()),
});
export type Rule = typeof ruleValidator.type;

export const EQUIPMENT = ["company", "worker", "mixed", "not_said"] as const;
export type Equipment = (typeof EQUIPMENT)[number];
export const EQUIPMENT_WORDS: Record<Equipment, string> = {
  company: "The company supplies the equipment",
  worker: "The cleaner brings their own equipment",
  mixed: "The company supplies some of the equipment",
  not_said: "Not said yet who supplies the equipment",
};

export const rubricValidator = v.object({
  version: v.number(),
  template: v.string(),
  equipment: literals(EQUIPMENT),
  /** The "Ready to interview" view's line, 0 to 100. A view only: nothing is sent, offered or declined by it. */
  threshold: v.number(),
  rules: v.array(ruleValidator),
});
export type Rubric = typeof rubricValidator.type;

export const RULE_STATES = ["met", "unmet", "unknown", "conflicting", "not_applicable", "review"] as const;
export type RuleState = (typeof RULE_STATES)[number];

/** Where an answer came from. A person recorded all but the first two, each with their name on it. */
export const EVIDENCE_SOURCES = ["form", "applicant_link", "phone", "email_reply", "document", "office"] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

/** Where the application stands for the person working the list. Not the pipeline stage and not a decision. */
export const STANDINGS = ["ready", "needs_information", "mismatch", "conflict", "person", "not_scored"] as const;
export type Standing = (typeof STANDINGS)[number];
