/** Picks the runtime's provider from the deployment's settings (see provider.ts for the variables). */
import { noSpend, type PaidAi } from "../../../lib/aiBudget/paid";
import { anthropicWithStandIn } from "../../../lib/ai/claude";
import { agentProviderName, anthropicKey, isOpenRouterKey, nativeClaudeId, openRouterKey } from "../../../lib/ai/claudeRoute";
import { knownModel, REGISTRY } from "../../../lib/ai/registry";
import { preparedResponsesOnly } from "../../../lib/presenter/identity";
import type { LLMProvider } from "../provider";
import { anthropicProvider } from "./anthropic";
import { mockProvider } from "./mock";
import { openRouterModelId, openRouterProvider } from "./openrouter";

export type ProviderChoice = { ok: true; provider: LLMProvider } | { ok: false; why: string };

export { agentProviderName };

/** Rates for a model the registry knows, by its Anthropic id or its OpenRouter id; another model's are unknown, never guessed. */
function ratesFor(model: string): LLMProvider["rates"] {
  const entry = REGISTRY.chat.primary;
  const known = model === entry.model || openRouterModelId(entry.model) === model ? entry : (knownModel("anthropic", model) ?? knownModel("openrouter", model) ?? anthropicEntryFor(model));
  return known ? { ...known.rates } : { inputPerMTok: null, outputPerMTok: null };
}

/** The registry's Anthropic model behind an OpenRouter id ("anthropic/claude-haiku-5.5"): OpenRouter passes its price through. */
function anthropicEntryFor(model: string) {
  const match = /^anthropic\/claude-([a-z]+)-(\d+)\.(\d+)$/.exec(model);
  return match ? knownModel("anthropic", `claude-${match[1]}-${match[2]}-${match[3]}`) : null;
}

/** `spend` is who pays (lib/aiBudget/paid.ts). Without it the answer only says whether a model is set up: nothing can be sent. */
export function agentProvider(env: Record<string, string | undefined> = process.env, spend: PaidAi = noSpend): ProviderChoice {
  // The presenter demo and a sandbox without live AI use the stand-in model, as every other agent path there does.
  const name = preparedResponsesOnly() ? "mock" : agentProviderName(env);
  if (name === "off") return { ok: false, why: "The agent runtime's model is switched off on this deployment." };
  if (name === "mock") return { ok: true, provider: mockProvider() };
  const entry = REGISTRY.chat.primary;
  if (name === "anthropic") {
    const agentKey = env.AGENT_LLM_API_KEY?.trim();
    const apiKey = agentKey && !isOpenRouterKey(agentKey) ? agentKey : anthropicKey(env);
    if (!apiKey) return { ok: false, why: "No model key is set for the agent runtime." };
    // Anthropic's own id, even when the setting holds OpenRouter's ("anthropic/claude-sonnet-5.5"), which Anthropic doesn't know.
    const model = nativeClaudeId(env.AGENT_LLM_MODEL?.trim() || entry.model);
    // OpenRouter answers a step Anthropic can't answer now, when its key is set (lib/ai/claude.ts).
    const standIn = openRouterKey(env);
    return { ok: true, provider: anthropicProvider({ apiKey, model, timeoutMs: entry.timeoutMs, rates: ratesFor(model), fetch: standIn ? anthropicWithStandIn(standIn, spend.messagesFetch(undefined, { timeoutMs: entry.timeoutMs })) : spend.messagesFetch(undefined, { timeoutMs: entry.timeoutMs }) }) };
  }
  if (name === "openrouter") {
    const agentKey = env.AGENT_LLM_API_KEY?.trim();
    const apiKey = agentKey && isOpenRouterKey(agentKey) ? agentKey : (openRouterKey(env) ?? agentKey);
    if (!apiKey) return { ok: false, why: "No OpenRouter key is set for the agent runtime." };
    const model = openRouterModelId(env.AGENT_LLM_MODEL?.trim() || env.OPENROUTER_AGENT_MODEL?.trim() || entry.model);
    return { ok: true, provider: openRouterProvider({ spend, apiKey, model, timeoutMs: entry.timeoutMs, rates: ratesFor(model) }) };
  }
  return { ok: false, why: `Unknown agent model provider "${name}".` };
}
