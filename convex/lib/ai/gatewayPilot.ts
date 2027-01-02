/**
 * The AI Gateway pilot's comparison (docs/website/03-cloudflare-rollout.md §5): the retention reader run on a few
 * made-up customer messages, once straight to Anthropic and once through the gateway, with everything else the same.
 * It reports what can be compared without keeping any text: the category each route read, whether it matched the
 * expected one, how long each took, the HTTP status and token counts the usage meter saw, and the gateway's cache
 * status (which must never be a hit). The OpenRouter stand-in is turned off for both routes, so an answer can only
 * have come from the route being measured.
 */
import type { PaidAi } from "../aiBudget/paid";
import { anthropicKey, envWith } from "./claudeRoute";
import { gatewayFetch, gatewaySettings, type GatewayAnswer } from "./gateway";
import { usageMeter, type MeteredCall } from "./meter";
import { estimateMicros, knownModel } from "./registry";
import { claudeReader } from "../retention/diagnose";

type Env = Record<string, string | undefined>;

/** Made up for the pilot. No real customer, company, cleaner, address or case. */
export const PILOT_SAMPLES = [
  { id: "quality", expected: "quality_miss", words: "The bathroom mirror still had streaks and the kitchen floor was sticky after the clean on Tuesday." },
  { id: "schedule", expected: "scheduling_reliability", words: "Nobody came for the 9am appointment this morning and no one called to say they would be late." },
  { id: "billing", expected: "billing", words: "My card was charged twice for the same visit last week. Please look into it." },
] as const;

export type RouteResult = { category: string | null; matched: boolean; ms: number; attempts: number; statuses: number[]; inputTokens: number; outputTokens: number; /** Estimated from published rates, in millionths of a dollar. Null when any answer's model has no known rate. */ costMicros: number | null };
export type PilotResult =
  | { ran: false; why: string }
  | { ran: true; samples: { id: string; expected: string; direct: RouteResult; gateway: RouteResult & { cacheStatuses: (string | null)[] } }[]; agreed: number; cacheHits: number };

function costOf(calls: MeteredCall[]): number | null {
  let micros = 0;
  for (const call of calls.filter((one) => one.ok)) {
    const model = knownModel(call.provider, call.model);
    const cost = model && estimateMicros(model, call);
    if (cost === null) return null;
    micros += cost;
  }
  return micros;
}

function summary(expected: string, category: string | null, ms: number, calls: MeteredCall[]): RouteResult {
  return {
    category,
    matched: category === expected,
    ms,
    attempts: calls.length,
    statuses: calls.map((call) => call.status),
    inputTokens: calls.reduce((sum, call) => sum + call.inputTokens, 0),
    outputTokens: calls.reduce((sum, call) => sum + call.outputTokens, 0),
    costMicros: costOf(calls),
  };
}

/** Runs the comparison. `fetchImpl` and `now` are for tests; a deployment uses its own. */
export async function runGatewayPilot(options: { spend: PaidAi; env?: Env; fetchImpl?: typeof fetch; now?: () => number }): Promise<PilotResult> {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => Date.now());
  const settings = gatewaySettings("retention.assessment", env);
  if (!settings.ok) return { ran: false, why: settings.why };
  const key = anthropicKey(env);
  if (!key) return { ran: false, why: "The pilot compares against Anthropic directly, so it needs ANTHROPIC_API_KEY on this deployment." };
  // Anthropic only, with no stand-in: an answer from OpenRouter would hide what the gateway did.
  const clientEnv = envWith(env, { CLAUDE_PROVIDER: "anthropic", OPENROUTER_API_KEY: "" });

  const samples: Extract<PilotResult, { ran: true }>["samples"] = [];
  for (const sample of PILOT_SAMPLES) {
    const directMeter = usageMeter(options.spend, options.fetchImpl);
    let started = now();
    const direct = await claudeReader(key, directMeter, { env: clientEnv }).read(sample.words);
    const directMs = now() - started;

    const gatewayMeter = usageMeter(options.spend, options.fetchImpl);
    const answers: GatewayAnswer[] = [];
    started = now();
    const through = await claudeReader(key, gatewayMeter, { env: clientEnv, fetch: gatewayFetch(settings.route, gatewayMeter.fetch, (answer) => answers.push(answer)) }).read(sample.words);
    const gatewayMs = now() - started;

    samples.push({
      id: sample.id,
      expected: sample.expected,
      direct: summary(sample.expected, direct?.category ?? null, directMs, directMeter.calls),
      gateway: { ...summary(sample.expected, through?.category ?? null, gatewayMs, gatewayMeter.calls), cacheStatuses: answers.map((answer) => answer.cacheStatus) },
    });
  }
  return {
    ran: true,
    samples,
    agreed: samples.filter((sample) => sample.direct.category === sample.gateway.category).length,
    cacheHits: samples.reduce((sum, sample) => sum + sample.gateway.cacheStatuses.filter((status) => status?.toUpperCase() === "HIT").length, 0),
  };
}
