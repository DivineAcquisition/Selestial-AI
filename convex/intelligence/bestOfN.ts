/**
 * Best-of-N selection (docs/intelligence/00-architecture.md). Ask for up to N candidates, drop the ones that fail
 * deterministic checks, score the rest against a written rubric, and select the best, or escalate to a person when
 * none is good enough. Every candidate's checks, scores and cost are returned, for a decision record.
 *
 * Bounded: a call starts only when its estimated cost still fits `maxCostMicros`, and N is at most MAX_N. It stops
 * early once a candidate scores at `acceptAt`, so a good first answer costs one call.
 *
 * Only for registered tasks (BEST_OF_N_TASKS), where it pays off: the answer is short, so each extra candidate is
 * cheap; a person or customer reads it, so a bad one is costly; and code can check it, so selection rests on
 * checks and a rubric, never on a model grading itself. Anything else takes one call.
 *
 * It works on any agent runtime provider (agents/runtime/provider.ts) and changes nothing: it returns text, and the
 * caller decides, through its own gate and levels, what to do with it.
 */
import type { LLMProvider, LLMRequest } from "../agents/runtime/provider";
import { costMicros } from "../agents/runtime/provider";
import { roughTokens } from "../lib/ai/taskBudget";

export const MAX_N = 5;

/** Tasks where several candidates pay off, and why. A task not listed here is refused. */
export const BEST_OF_N_TASKS = {
  applicant_reply: "A short message an applicant reads: cheap to draft, costly to get wrong, and checkable in code.",
  hiring_reply_draft: "Recruiter's live reply to an applicant's question (convex/recruiterDrafts.ts): a draft that fails the grounding check goes to a person, so another try is worth one cheap call.",
} as const;
export type BestOfNTask = keyof typeof BEST_OF_N_TASKS;

/** One rubric line: a score from 0 to 1, weighted. Code, never a model. */
export type Criterion<T> = { name: string; weight: number; score: (candidate: T) => number };

/** How candidates are judged and how many are asked for: everything but where they come from. */
export type SelectionSpec<T> = {
  task: BestOfNTask;
  n: number;
  /** One line per candidate, appended to the last user message, so candidates differ (a model may give the same answer twice). */
  angles?: string[];
  parse: (text: string) => { ok: true; value: T } | { ok: false; error: string };
  /** Reasons the candidate may not be used at all. Empty when it passes. */
  validate: (candidate: T) => string[];
  rubric: Criterion<T>[];
  /** The best must score at least this, or the work goes to a person. */
  minScore: number;
  /** A candidate scoring at least this is taken at once, and no more are asked for. */
  acceptAt?: number;
  maxCostMicros: number;
};

export type BestOfNSpec<T> = SelectionSpec<T> & {
  /** The request each candidate is drawn from. No tools: candidates are text. */
  request: Omit<LLMRequest, "tools" | "signal" | "onText">;
};

/** One candidate as its source returned it. `abstained`: the source says the facts don't allow an answer, so asking again is pointless. */
export type Draw = { text: string; costMicros: number; errors: string[]; abstained?: string };

/** Where candidates come from: an agent runtime provider (bestOfN), or a feature's own drafter (selectBest). */
export type Drawer = {
  model: string;
  /** The most one draw may cost, checked against the budget before it starts. */
  estimateMicros(angle: string | null): number;
  /** Throws when the source failed; two failures in a row stop the asking. */
  draw(angle: string | null): Promise<Draw>;
};

export type CandidateRecord = {
  index: number;
  angle: string | null;
  valid: boolean;
  /** Why it was dropped: a failed check, a refusal, a cut-off answer or a provider error. */
  errors: string[];
  score: number | null;
  parts: { name: string; score: number }[];
  costMicros: number;
};

export type BestOfNResult<T> = {
  task: BestOfNTask;
  outcome: "selected" | "escalate";
  chosen: { index: number; value: T; score: number } | null;
  why: string;
  candidates: CandidateRecord[];
  calls: number;
  spentMicros: number;
  /** What ended the asking: all N asked, the budget, or a good-enough answer. */
  stoppedBy: "n" | "budget" | "accepted" | "failures" | "abstained";
  /** Why the source would not answer, when it abstained. */
  abstained: string | null;
  model: string;
};

const round = (x: number) => Math.round(x * 1000) / 1000;

/** A rubric's weighted score, 0 to 1. Pure. */
export function scoreOf<T>(rubric: Criterion<T>[], candidate: T): { score: number; parts: { name: string; score: number }[] } {
  const total = rubric.reduce((sum, c) => sum + c.weight, 0);
  const parts = rubric.map((c) => ({ name: c.name, score: round(Math.min(1, Math.max(0, c.score(candidate)))) }));
  const score = total > 0 ? parts.reduce((sum, p, i) => sum + p.score * rubric[i]!.weight, 0) / total : 0;
  return { score: round(score), parts };
}

/** What one more call may cost at most: everything sent, and the longest answer allowed. */
function estimateMicros(provider: LLMProvider, spec: BestOfNSpec<unknown>, angle: string | null): number {
  const text = spec.request.system + spec.request.messages.map((m) => ("text" in m ? m.text : JSON.stringify(m))).join("\n") + (angle ?? "");
  return costMicros(provider.rates, { inputTokens: roughTokens(text), outputTokens: spec.request.maxTokens });
}

function withAngle(request: BestOfNSpec<unknown>["request"], angle: string | null): LLMRequest {
  if (!angle) return { ...request, tools: [] };
  const messages = [...request.messages];
  const last = messages.at(-1);
  if (last && last.role === "user") messages[messages.length - 1] = { ...last, text: `${last.text}\n\n${angle}` };
  else messages.push({ role: "user", text: angle });
  return { ...request, messages, tools: [] };
}

/** Asks a runtime provider for candidates. */
export function providerDrawer(provider: LLMProvider, spec: BestOfNSpec<unknown>): Drawer {
  return {
    model: provider.model,
    estimateMicros: (angle) => estimateMicros(provider, spec, angle),
    async draw(angle) {
      const reply = await provider.chat(withAngle(spec.request, angle));
      const errors: string[] = [];
      if (reply.stop === "refusal") errors.push("The model declined.");
      if (reply.stop === "max_tokens") errors.push("The answer was cut off.");
      if (reply.toolCalls.length) errors.push("The model asked for tools; candidates are text only.");
      return { text: reply.text, costMicros: costMicros(provider.rates, reply.usage), errors };
    },
  };
}

export async function bestOfN<T>(provider: LLMProvider, spec: BestOfNSpec<T>): Promise<BestOfNResult<T>> {
  return selectBest(providerDrawer(provider, spec as BestOfNSpec<unknown>), spec);
}

/** Best-of-N over any source of candidates. */
export async function selectBest<T>(drawer: Drawer, spec: SelectionSpec<T>): Promise<BestOfNResult<T>> {
  if (!(spec.task in BEST_OF_N_TASKS)) throw new Error(`Best-of-N is not set up for "${spec.task}".`);
  const n = Math.max(1, Math.min(MAX_N, Math.floor(spec.n)));
  const candidates: (CandidateRecord & { value?: T })[] = [];
  let spent = 0;
  let calls = 0;
  let failuresInARow = 0;
  let stoppedBy: BestOfNResult<T>["stoppedBy"] = "n";
  let abstained: string | null = null;

  for (let i = 0; i < n; i += 1) {
    const angle = spec.angles?.[i] ?? null;
    if (spent + drawer.estimateMicros(angle) > spec.maxCostMicros) {
      stoppedBy = "budget";
      break;
    }
    const record: CandidateRecord & { value?: T } = { index: i, angle, valid: false, errors: [], score: null, parts: [], costMicros: 0 };
    candidates.push(record);
    calls += 1;
    let drawn: Draw;
    try {
      drawn = await drawer.draw(angle);
    } catch (error) {
      record.errors.push(`The provider failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300));
      failuresInARow += 1;
      if (failuresInARow >= 2) {
        stoppedBy = "failures";
        break;
      }
      continue;
    }
    failuresInARow = 0;
    record.costMicros = drawn.costMicros;
    spent += drawn.costMicros;
    if (drawn.abstained !== undefined) {
      record.errors.push(`Abstained: ${drawn.abstained}`.slice(0, 300));
      abstained = drawn.abstained;
      stoppedBy = "abstained";
      break;
    }
    record.errors.push(...drawn.errors);
    if (record.errors.length) continue;
    const parsed = spec.parse(drawn.text);
    if (!parsed.ok) {
      record.errors.push(parsed.error);
      continue;
    }
    record.errors.push(...spec.validate(parsed.value));
    if (record.errors.length) continue;
    const { score, parts } = scoreOf(spec.rubric, parsed.value);
    Object.assign(record, { valid: true, score, parts, value: parsed.value });
    if (spec.acceptAt !== undefined && score >= spec.acceptAt) {
      stoppedBy = "accepted";
      break;
    }
  }

  // Highest score wins; on a tie, the earlier candidate (it was asked for first, so the order is the same each time).
  const ranked = candidates.filter((c) => c.valid).sort((a, b) => b.score! - a.score! || a.index - b.index);
  const best = ranked[0];
  const records: CandidateRecord[] = candidates.map((c) => ({ index: c.index, angle: c.angle, valid: c.valid, errors: c.errors, score: c.score, parts: c.parts, costMicros: c.costMicros }));
  const base = { task: spec.task, candidates: records, calls, spentMicros: spent, stoppedBy, abstained, model: drawer.model };
  if (!best) {
    const why = abstained !== null ? "The source said the facts do not answer this." : candidates.length ? "No candidate passed the checks." : "The budget did not allow one candidate.";
    return { ...base, outcome: "escalate", chosen: null, why };
  }
  if (best.score! < spec.minScore) return { ...base, outcome: "escalate", chosen: null, why: `The best candidate scored ${best.score}, under the ${spec.minScore} needed.` };
  return { ...base, outcome: "selected", chosen: { index: best.index, value: best.value as T, score: best.score! }, why: `Candidate ${best.index + 1} of ${candidates.length} scored ${best.score}, the highest that passed every check.` };
}

// ── applicant_reply: a reply to an applicant, from facts the company approved ──────────────────────────────────

export type ApplicantReplyInput = { firstName: string; companyName: string; facts: string[]; nextStep: string; maxChars?: number };

const PROMISES = [/\byou(?:'re| are) hired\b/i, /\bguarantee/i, /\bwe will hire\b/i, /\$\s?\d/, /\bper hour\b/i];

/** The spec for drafting one applicant reply. Pay, hiring promises and anything not in `facts` stay out. */
export function applicantReplySpec(input: ApplicantReplyInput, options: { n?: number; maxCostMicros?: number } = {}): BestOfNSpec<string> {
  const maxChars = input.maxChars ?? 600;
  return {
    task: "applicant_reply",
    n: options.n ?? 3,
    request: {
      system: `You write short, warm replies to people applying to clean homes for ${input.companyName}. Use only the facts given. Never promise a job, pay or hours. Plain words, no placeholders, at most ${maxChars} characters. Reply with the message only.`,
      messages: [{ role: "user", text: `Applicant's first name: ${input.firstName}\nFacts you may use:\n${input.facts.map((f) => `- ${f}`).join("\n")}\nThe next step to ask for: ${input.nextStep}` }],
      maxTokens: 400,
    },
    angles: ["Lead with the next step.", "Keep it to three sentences.", "Answer their likely question first."],
    parse: (text) => {
      const value = text.trim();
      return value ? { ok: true, value } : { ok: false, error: "The answer was empty." };
    },
    validate: (text) => {
      const errors: string[] = [];
      if (text.length > maxChars) errors.push(`Longer than ${maxChars} characters.`);
      if (/\[[^\]]*\]|\{[^}]*\}|<[^>]*>/.test(text)) errors.push("Contains a placeholder or markup.");
      if (PROMISES.some((re) => re.test(text))) errors.push("Promises a job, pay or hours.");
      if (/https?:\/\//i.test(text)) errors.push("Contains a link; links are added by Selestial, never written by a model.");
      return errors;
    },
    rubric: [
      { name: "Uses their name", weight: 1, score: (t) => (new RegExp(`\\b${input.firstName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(t) ? 1 : 0) },
      { name: "Asks for the next step", weight: 2, score: (t) => overlap(t, input.nextStep) },
      { name: "Brief", weight: 1, score: (t) => (t.length <= maxChars / 2 ? 1 : 1 - (t.length - maxChars / 2) / (maxChars / 2)) },
      { name: "Calm", weight: 0.5, score: (t) => ((t.match(/!/g) ?? []).length <= 1 ? 1 : 0.3) },
    ],
    minScore: 0.6,
    acceptAt: 0.95,
    maxCostMicros: options.maxCostMicros ?? 20_000,
  };
}

/** Share of the meaningful words in `target` that appear in `text`. Pure. */
function overlap(text: string, target: string): number {
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const want = words(target);
  if (want.size === 0) return 1;
  const have = words(text);
  let hit = 0;
  for (const w of want) if (have.has(w)) hit += 1;
  return hit / want.size;
}
