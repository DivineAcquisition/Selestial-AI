/**
 * Which model does which piece of agent work (docs/billing/06-cost-controls.md). The registry
 * (lib/ai/registry.ts) says who serves a capability; this file says, per task, which tier of model a
 * task starts on, when it may move up a tier, and how much the whole task may use.
 *
 * Three rules hold whatever is configured here:
 *
 *  1. Routing never changes the customer's price. A task is charged by its rate card (lib/billing/rateCards.ts),
 *     once, whichever model read it and however many internal calls it took.
 *  2. Routing never widens authority. A model only answers the same request with the same tools and the
 *     same checks; a refusal is never retried on another model ("a different model is not a way around a no").
 *  3. Moving up a tier needs an objective signal (a schema failure, a truncated answer, conflicting evidence,
 *     quotes that do not check out, missing required information, or a task's predefined complexity). A model
 *     saying it is unsure is not one of them.
 *
 * Every policy has a flag. With the flag off a task runs exactly as it did before this file existed (its
 * `legacy` tier, one call, no escalation), so turning a flag off is the rollback. Flags are the deployment
 * setting AI_ROUTING: a comma-separated list of policy ids, or "all"; AI_ROUTING=off turns every one off.
 */
import { REGISTRY, type ModelEntry } from "./registry";
import type { Task } from "../billing/rateCards";

/** Names this policy set. Change it whenever a tier, signal or budget below changes, so a recorded route says which rules chose it. */
export const ROUTING_VERSION = "routing-2026-12-07";

export const TIERS = ["deterministic", "economical", "balanced", "advanced", "requested"] as const;
export type Tier = (typeof TIERS)[number];

/** The model behind each model tier: the registry's own entries, so a model ID or rate is changed in one place. */
export function tierModel(tier: Exclude<Tier, "deterministic" | "requested">): ModelEntry {
  if (tier === "economical") return REGISTRY.classify.primary;
  if (tier === "balanced") return REGISTRY.chat.primary;
  return REGISTRY.reasoning.primary;
}

export const TIER_WORDS: Record<Tier, string> = {
  deterministic: "Code and templates, no model",
  economical: "Economical model",
  balanced: "Balanced model",
  advanced: "Advanced model",
  requested: "The model the person chose, at its disclosed credit price",
};

/**
 * Objective reasons to move a task up a tier. There is deliberately no "low_confidence": a model's own
 * claim about itself is not evidence.
 */
export const SIGNALS = ["schema_failure", "truncated", "conflicting_evidence", "unverified_quotes", "missing_required", "complexity"] as const;
export type Signal = (typeof SIGNALS)[number];

export const SIGNAL_WORDS: Record<Signal, string> = {
  schema_failure: "the answer did not match the required format",
  truncated: "the answer was cut off",
  conflicting_evidence: "the evidence conflicts",
  unverified_quotes: "too many quoted facts could not be found in the file",
  missing_required: "required information was missing from the answer",
  complexity: "the task is complex by definition",
};

/** What the whole task may use, across every call, retry and escalation. Never reset per call. */
export type TaskLimits = {
  inputTokens: number;
  /** Output tokens, including billable reasoning (thinking) tokens, which the provider bills as output. */
  outputTokens: number;
  calls: number;
  retries: number;
  escalations: number;
  toolSteps: number;
  paidToolCalls: number;
  pages: number;
  images: number;
  mediaSeconds: number;
  durationMs: number;
};

export type RoutePolicy = {
  id: string;
  /** The rate card task it is charged as. Routing never changes this. */
  task: Task;
  work: string;
  /** How it runs today, with its flag off. */
  legacy: Tier;
  /** How it runs with its flag on. */
  routed: { first: Tier; escalateTo: Tier | null; escalateOn: readonly Signal[] };
  limits: TaskLimits;
  /** Whether code calls this policy yet. A policy that is only a plan is shown as one. */
  wired: boolean;
  note: string;
};

const MINUTE = 60_000;
const limits = (partial: Partial<TaskLimits>): TaskLimits => ({
  inputTokens: 60_000,
  outputTokens: 12_000,
  calls: 2,
  retries: 2,
  escalations: 1,
  toolSteps: 0,
  paidToolCalls: 0,
  pages: 0,
  images: 0,
  mediaSeconds: 0,
  durationMs: 5 * MINUTE,
  ...partial,
});

export const POLICIES = {
  quality_review: {
    id: "quality_review",
    task: "quality_review",
    work: "Reading one quality case's evidence and suggesting cited findings",
    legacy: "advanced",
    routed: { first: "balanced", escalateTo: "advanced", escalateOn: ["schema_failure", "truncated", "conflicting_evidence", "unverified_quotes", "complexity"] },
    // Two readings at most (a first pass and one deeper reading), each within the reader's own 4,000-token answer.
    limits: limits({ inputTokens: 80_000, outputTokens: 10_000, calls: 2, escalations: 1, images: 0 }),
    wired: true,
    note: "Every completed job is still reviewed. Serious and held cases never reach an AI reader: a person reviews them.",
  },
  applicant_document_text: {
    id: "applicant_document_text",
    task: "applicant_document_reading",
    work: "Reading an applicant file whose text Selestial already has (TXT, Word)",
    legacy: "advanced",
    routed: { first: "economical", escalateTo: "advanced", escalateOn: ["schema_failure", "truncated", "unverified_quotes", "missing_required", "complexity"] },
    limits: limits({ inputTokens: 90_000, outputTokens: 32_000, calls: 2, escalations: 1, pages: 0 }),
    wired: true,
    note: "Every fact is still checked against the file's own text before it is kept.",
  },
  applicant_document_scan: {
    id: "applicant_document_scan",
    task: "applicant_document_reading",
    work: "Reading an applicant PDF or photo, which needs transcription",
    legacy: "advanced",
    routed: { first: "advanced", escalateTo: null, escalateOn: [] },
    limits: limits({ inputTokens: 150_000, outputTokens: 32_000, calls: 1, escalations: 0, pages: 100, images: 1 }),
    wired: true,
    note: "Kept on the advanced model: transcription quality decides whether any fact can be checked.",
  },
  walkthrough_reading: {
    id: "walkthrough_reading",
    task: "walkthrough_reading",
    work: "Reading a commercial walkthrough's notes and photos and suggesting counts",
    legacy: "advanced",
    routed: { first: "balanced", escalateTo: "advanced", escalateOn: ["schema_failure", "truncated", "unverified_quotes"] },
    limits: limits({ inputTokens: 80_000, outputTokens: 16_000, calls: 2, escalations: 1, images: 6 }),
    wired: true,
    note: "Every suggestion is checked against the notes and waits for a person, on either model.",
  },
  hiring_message_reading: {
    id: "hiring_message_reading",
    task: "hiring_message_reading",
    work: "Classifying a hiring email and extracting its facts",
    legacy: "economical",
    routed: { first: "economical", escalateTo: null, escalateOn: [] },
    limits: limits({ inputTokens: 20_000, outputTokens: 2_000, calls: 1, escalations: 0 }),
    wired: false,
    note: "Already economical; the company's rules read whenever the model cannot.",
  },
  sales_message_reading: {
    id: "sales_message_reading",
    task: "sales_message_reading",
    work: "Reading a customer message and wording a reply for Sales",
    legacy: "economical",
    routed: { first: "economical", escalateTo: null, escalateOn: [] },
    limits: limits({ inputTokens: 20_000, outputTokens: 2_000, calls: 1, escalations: 0 }),
    wired: false,
    note: "Already economical.",
  },
  care_message_reading: {
    id: "care_message_reading",
    task: "care_message_reading",
    work: "Reading a client message for Care",
    legacy: "economical",
    routed: { first: "economical", escalateTo: null, escalateOn: [] },
    limits: limits({ inputTokens: 20_000, outputTokens: 2_000, calls: 1, escalations: 0 }),
    wired: false,
    note: "Already economical.",
  },
  hiring_reply_draft: {
    id: "hiring_reply_draft",
    task: "hiring_reply_draft",
    work: "Drafting a reply to an applicant from approved information",
    legacy: "economical",
    routed: { first: "economical", escalateTo: null, escalateOn: [] },
    limits: limits({ inputTokens: 60_000, outputTokens: 6_000, calls: 3, escalations: 0 }),
    wired: false,
    note: "Already economical; up to three drafts, the best that passes the grounding check kept (best-of-N), charged once. A draft it declines to write is not charged.",
  },
  chat_response_standard: {
    id: "chat_response_standard",
    task: "chat_response_standard",
    work: "Company Chat: ordinary questions, planning and writing",
    legacy: "balanced",
    routed: { first: "balanced", escalateTo: null, escalateOn: [] },
    limits: limits({ inputTokens: 200_000, outputTokens: 16_000, calls: 9, toolSteps: 8, durationMs: 4 * MINUTE, escalations: 0 }),
    wired: false,
    note: "The chat loop already stops at 8 tool steps, 16,000 output tokens and 4 minutes (convex/chat.ts).",
  },
  chat_response_advanced: {
    id: "chat_response_advanced",
    task: "chat_response_advanced",
    work: "Company Chat on a model the person chose that costs more",
    legacy: "requested",
    routed: { first: "requested", escalateTo: null, escalateOn: [] },
    limits: limits({ inputTokens: 200_000, outputTokens: 16_000, calls: 9, toolSteps: 8, durationMs: 4 * MINUTE, escalations: 0 }),
    wired: false,
    note: "Charged at the advanced chat price the person saw before choosing.",
  },
  reminders_and_status: {
    id: "reminders_and_status",
    task: "chat_response_standard",
    work: "Fixed reminders, calculations and status changes",
    legacy: "deterministic",
    routed: { first: "deterministic", escalateTo: null, escalateOn: [] },
    limits: limits({ inputTokens: 0, outputTokens: 0, calls: 0, retries: 0, escalations: 0 }),
    wired: false,
    note: "No model and no credits: scheduling, reminders and status changes are code.",
  },
} as const satisfies Record<string, RoutePolicy>;
export type PolicyId = keyof typeof POLICIES;

/** The policy ids whose flag is on in this deployment. */
export function enabledPolicies(env: string | undefined = process.env.AI_ROUTING): ReadonlySet<PolicyId> {
  const value = (env ?? "").trim().toLowerCase();
  if (!value || value === "off") return new Set();
  const ids = Object.keys(POLICIES) as PolicyId[];
  if (value === "all") return new Set(ids);
  const wanted = new Set(value.split(",").map((part) => part.trim()));
  return new Set(ids.filter((id) => wanted.has(id)));
}

export type Route = {
  policy: PolicyId;
  version: string;
  routed: boolean;
  tier: Tier;
  model: ModelEntry | null;
  /** Where it may go next, and on what. Empty when the flag is off: legacy work runs once, as before. */
  escalateTo: Tier | null;
  escalateOn: readonly Signal[];
  limits: TaskLimits;
  /** Set when a predefined complexity sends the task straight to its higher tier. */
  startedHigher: boolean;
};

function modelFor(tier: Tier): ModelEntry | null {
  return tier === "deterministic" || tier === "requested" ? null : tierModel(tier);
}

/**
 * Where a task starts. `complex` is the task's own predefined complexity (for example a case with a great
 * deal of evidence), decided by the caller from the input, never by a model.
 */
export function routeFor(policyId: PolicyId, input: { complex?: boolean } = {}, flags: ReadonlySet<PolicyId> = enabledPolicies()): Route {
  const policy: RoutePolicy = POLICIES[policyId];
  const routed = flags.has(policyId);
  if (!routed) return { policy: policyId, version: ROUTING_VERSION, routed: false, tier: policy.legacy, model: modelFor(policy.legacy), escalateTo: null, escalateOn: [], limits: policy.limits, startedHigher: false };
  const startHigher = Boolean(input.complex) && policy.routed.escalateTo !== null && policy.routed.escalateOn.includes("complexity");
  const tier = startHigher ? (policy.routed.escalateTo as Tier) : policy.routed.first;
  return {
    policy: policyId,
    version: ROUTING_VERSION,
    routed: true,
    tier,
    model: modelFor(tier),
    escalateTo: startHigher ? null : policy.routed.escalateTo,
    escalateOn: startHigher ? [] : policy.routed.escalateOn,
    limits: policy.limits,
    startedHigher: startHigher,
  };
}

/** The first observed signal this route escalates on, or null. Signals the route does not list are ignored. */
export function escalationSignal(route: Route, observed: readonly Signal[]): Signal | null {
  if (!route.escalateTo) return null;
  return observed.find((signal) => route.escalateOn.includes(signal)) ?? null;
}

/** A short internal label for a route taken, for staff cost records. Never shown to a company. */
export function routeLabel(route: Route, path: readonly Tier[], signal: Signal | null): string {
  return `${route.version}:${route.policy}:${path.join(">")}${signal ? `:${signal}` : ""}`.slice(0, 120);
}
