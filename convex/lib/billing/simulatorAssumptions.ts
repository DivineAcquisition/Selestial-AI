/**
 * The editable inputs of the plan workload simulator (lib/billing/simulator.ts). Every number here is an
 * ASSUMPTION for planning unless its `basis` says otherwise, not a measured production result. Change a
 * value, rerun the simulator, and the report (docs/billing/07-plan-simulation.md) changes with it:
 *
 *   WRITE_SIMULATION=1 npx vitest run convex/lib/billing/simulator.test.ts
 *
 * Model token prices are not repeated here: they come from the registry (lib/ai/registry.ts), so the
 * simulator always uses the same verified rates as Selestial's cost records.
 */
import type { Task } from "./rateCards";

export type Basis = "verified" | "assumed";
export type ModelTier = "economical" | "balanced" | "advanced";

/** One model call's shape. `cacheShare` is the part of the input read from the prompt cache. */
export type CallShape = { tier: ModelTier; inputTokens: number; outputTokens: number; cacheShare?: number };

export type TaskCostAssumption = {
  /** How the task runs today. Null for work with no model call (media is priced per output below). */
  legacy: CallShape[] | null;
  /** How it runs with its routing flag on, and how often it escalates. Absent: the same as today. */
  routed?: { first: CallShape[]; escalation?: { calls: CallShape[]; share: number } };
  /** A paid external cost per unit (search, generation, transcription), and where its price came from. */
  external?: { label: string; usd: number | null; basis: Basis; source: string };
  note: string;
};

/**
 * Rates for tasks the in-force card (2026-12k) has no approved price for. HYPOTHETICAL: they exist only to
 * reconstruct the earlier illustrative totals, and are reported apart from approved rates. None of them is on
 * any rate card, so none of this work can be charged.
 */
export const HYPOTHETICAL_RATES: Partial<Record<Task, number>> = {
  quality_review: 2,
  care_message_reading: 1,
  retention_assessment: 2,
  follow_up_draft: 1,
};

/** Rough shares of the provider bill no single call shows. */
export const OVERHEAD = {
  /** Share of units that make one extra failed attempt (timeouts, 5xx) costing about one first-call input. */
  retryShare: 0.02,
  /** Share of units that fail outright: the provider is paid, the customer's credits are released. */
  failedShare: 0.03,
};

export const TASK_COSTS: Partial<Record<Task, TaskCostAssumption>> = {
  chat_response_standard: { legacy: [{ tier: "balanced", inputTokens: 17_500, outputTokens: 1_200, cacheShare: 0.3 }], note: "About 2.5 model calls of a tool loop with company context; the system prompt is cached." },
  chat_response_advanced: { legacy: [{ tier: "advanced", inputTokens: 17_500, outputTokens: 1_500, cacheShare: 0.3 }], note: "The same loop on the model the person chose." },
  hiring_message_reading: { legacy: [{ tier: "economical", inputTokens: 2_500, outputTokens: 400 }], note: "One classification call." },
  sales_message_reading: { legacy: [{ tier: "economical", inputTokens: 3_000, outputTokens: 600 }], note: "One read-and-word call." },
  care_message_reading: { legacy: [{ tier: "economical", inputTokens: 3_000, outputTokens: 600 }], note: "One read call." },
  hiring_reply_draft: { legacy: [{ tier: "economical", inputTokens: 3_000, outputTokens: 500 }], note: "One draft from approved details." },
  inbox_reply_assist: { legacy: [{ tier: "economical", inputTokens: 3_500, outputTokens: 400 }], note: "One short reply, rewrite or summary from the last messages of one conversation." },
  follow_up_draft: { legacy: [{ tier: "economical", inputTokens: 3_000, outputTokens: 500 }], note: "Hypothetical task: one personalized draft." },
  retention_assessment: { legacy: [{ tier: "economical", inputTokens: 4_000, outputTokens: 800 }], note: "One reading of a customer's words." },
  applicant_document_reading: {
    // Half text files, half PDFs or photos (which stay on the advanced model).
    legacy: [
      { tier: "advanced", inputTokens: 3_000, outputTokens: 1_500 },
      { tier: "advanced", inputTokens: 4_500, outputTokens: 3_000 },
    ],
    routed: {
      first: [
        { tier: "economical", inputTokens: 3_000, outputTokens: 1_500 },
        { tier: "advanced", inputTokens: 4_500, outputTokens: 3_000 },
      ],
      escalation: { calls: [{ tier: "advanced", inputTokens: 3_000, outputTokens: 1_500 }], share: 0.15 },
    },
    note: "Per file: a 50/50 mix of text files (about 6,000 input and 3,000 output tokens) and scans (about 9,000 and 6,000), shown as half of each.",
  },
  quality_review: {
    legacy: [{ tier: "advanced", inputTokens: 10_000, outputTokens: 1_500 }],
    routed: { first: [{ tier: "balanced", inputTokens: 10_000, outputTokens: 1_500 }], escalation: { calls: [{ tier: "advanced", inputTokens: 10_000, outputTokens: 1_500 }], share: 0.2 } },
    note: "One case's evidence. The routed figure includes both calls for the 20% that escalate.",
  },
  campaign_generation: { legacy: [{ tier: "advanced", inputTokens: 20_000, outputTokens: 8_000 }], note: "One campaign's content on the advanced model." },
  research_brief: {
    legacy: [{ tier: "balanced", inputTokens: 30_000, outputTokens: 4_000 }],
    external: { label: "Web searches (5)", usd: 0.05, basis: "assumed", source: "Up to 5 searches at an assumed 10 dollars per 1,000; confirm against the provider's current price." },
    note: "Up to 5 searches and one written brief.",
  },
  knowledge_document_draft: { legacy: [{ tier: "balanced", inputTokens: 15_000, outputTokens: 4_000 }], note: "One document drafted into entries." },
  knowledge_page_reading: { legacy: [{ tier: "balanced", inputTokens: 15_000, outputTokens: 3_000 }], note: "Ten scanned pages or one image read." },
  knowledge_preview_answer: { legacy: [{ tier: "balanced", inputTokens: 8_000, outputTokens: 800 }], note: "One test answer." },
  knowledge_transcription: {
    legacy: null,
    external: { label: "Transcription (10 minutes)", usd: 0.2 / 6, basis: "verified", source: "ElevenLabs Scribe at 0.20 dollars an hour (lib/ai/registry.ts, verified 2026-12-06)." },
    note: "Each started 10 minutes.",
  },
  image_generation: { legacy: null, external: { label: "Image (1024 × 1024)", usd: 0.04, basis: "assumed", source: "The registry has no verified per-image rate; 0.04 dollars is a planning assumption." }, note: "One standard image." },
  image_edit: { legacy: null, external: { label: "Edited image", usd: 0.04, basis: "assumed", source: "The registry has no verified per-image rate; 0.04 dollars is a planning assumption." }, note: "One edited image." },
  video_generation: { legacy: null, external: { label: "Video (6 seconds)", usd: 2.4, basis: "assumed", source: "The registry has no verified per-second rate; 0.40 dollars a second is a planning assumption." }, note: "One 6-second clip." },
};

/**
 * Normal monthly task volumes per plan, reconstructed so each plan reproduces the earlier illustrative
 * total (Essentials 930, Operate 3,700, Expand 8,760 credits). The earlier figures' own task mix was not
 * kept; these mixes are one consistent reconstruction, not a record of it.
 *
 * Essentials' three agents are not decided. For simulation only, it is modeled with Recruiter, Sales and
 * Care; that is not a proposal.
 */
export const NORMAL_VOLUMES: Record<"essentials" | "operate" | "expand", Partial<Record<Task, number>>> = {
  essentials: {
    chat_response_standard: 300,
    chat_response_advanced: 10,
    hiring_message_reading: 150,
    applicant_document_reading: 60,
    hiring_reply_draft: 40,
    sales_message_reading: 150,
    care_message_reading: 150,
    knowledge_preview_answer: 20,
    knowledge_document_draft: 10,
  },
  operate: {
    chat_response_standard: 900,
    chat_response_advanced: 40,
    hiring_message_reading: 400,
    applicant_document_reading: 150,
    hiring_reply_draft: 120,
    sales_message_reading: 450,
    care_message_reading: 500,
    retention_assessment: 40,
    campaign_generation: 6,
    research_brief: 2,
    knowledge_document_draft: 10,
    knowledge_page_reading: 15,
    knowledge_preview_answer: 30,
    knowledge_transcription: 10,
    image_generation: 15,
    image_edit: 5,
    video_generation: 1,
    follow_up_draft: 180,
  },
  expand: {
    chat_response_standard: 2_000,
    chat_response_advanced: 100,
    hiring_message_reading: 900,
    applicant_document_reading: 400,
    hiring_reply_draft: 300,
    sales_message_reading: 900,
    care_message_reading: 1_000,
    quality_review: 600,
    retention_assessment: 80,
    campaign_generation: 12,
    research_brief: 4,
    knowledge_document_draft: 20,
    knowledge_page_reading: 30,
    knowledge_preview_answer: 50,
    knowledge_transcription: 20,
    image_generation: 30,
    image_edit: 10,
    video_generation: 1,
    follow_up_draft: 170,
  },
};

/** The earlier illustrative monthly totals the normal volumes must reproduce. */
export const EARLIER_TOTALS = { essentials: 930, operate: 3_700, expand: 8_760 } as const;

/** Multipliers on normal volumes, per scenario. A task not named keeps its normal volume. */
export const SCENARIOS: { id: string; label: string; multipliers: Partial<Record<Task | "*", number>> }[] = [
  { id: "normal", label: "Normal month", multipliers: {} },
  { id: "headroom", label: "Normal plus 25% more activity", multipliers: { "*": 1.25 } },
  { id: "first_month", label: "First month with imports", multipliers: { knowledge_document_draft: 6, knowledge_page_reading: 5, applicant_document_reading: 3, chat_response_standard: 1.5, knowledge_preview_answer: 3 } },
  { id: "hiring_spike", label: "Hiring spike", multipliers: { hiring_message_reading: 3, applicant_document_reading: 3, hiring_reply_draft: 3 } },
  { id: "high_jobs", label: "High job volume", multipliers: { quality_review: 2, care_message_reading: 1.6, sales_message_reading: 1.3, retention_assessment: 1.5 } },
  { id: "heavy_chat", label: "Heavy chat use", multipliers: { chat_response_standard: 2.5, chat_response_advanced: 3 } },
  { id: "evidence_rereads", label: "Repeated evidence review", multipliers: { quality_review: 1.6 } },
  { id: "creative_heavy", label: "Creative-heavy month", multipliers: { image_generation: 4, image_edit: 4, video_generation: 3, campaign_generation: 2 } },
];

/** Delivery costs other than AI, per company per month. Messaging is excluded: it is separately funded. */
export const DELIVERY = {
  paymentPercent: { value: 0.029, basis: "assumed" as Basis, source: "Card processing at an assumed 2.9% plus 30 cents." },
  paymentFixedUsd: { value: 0.3, basis: "assumed" as Basis, source: "As above." },
  platformUsd: { value: 6, basis: "assumed" as Basis, source: "Hosting, database, auth and email infrastructure allocated per company; replace with the economics rollup's allocation." },
};

/** The target gross margin the report measures against. A target, not a result. */
export const TARGET_MARGIN = 0.7;
