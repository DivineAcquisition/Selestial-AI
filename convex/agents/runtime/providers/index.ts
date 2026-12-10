/** Picks the runtime's provider from the deployment's settings (see provider.ts for the variables). */
import { knownModel, REGISTRY } from "../../../lib/ai/registry";
import type { LLMProvider } from "../provider";
import { anthropicProvider } from "./anthropic";
import { mockProvider } from "./mock";
import { openRouterModelId, openRouterProvider } from "./openrouter";

export type ProviderChoice = { ok: true; provider: LLMProvider } | { ok: false; why: string };

/**
 * The provider this deployment's runtime uses. AGENT_LLM_PROVIDER names it; unset, it is OpenRouter when
 * OPENROUTER_API_KEY is set (production's choice, December 10, 2026), else Anthropic.
 */
export function agentProviderName(env: Record<string, string | undefined> = process.env): string {
  const named = env.AGENT_LLM_PROVIDER?.trim().toLowerCase();
  if (named) return named;
  return env.OPENROUTER_API_KEY?.trim() ? "openrouter" : "anthropic";
}

/** Rates for a model the registry knows, by its Anthropic id or its OpenRouter id; another model's are unknown, never guessed. */
function ratesFor(model: string): LLMProvider["rates"] {
  const entry = REGISTRY.chat.primary;
  const known = model === entry.model || openRouterModelId(entry.model) === model ? entry : (knownModel("anthropic", model) ?? knownModel("openrouter", model) ?? anthropicEntryFor(model));
  return known ? { inputPerMTok: known.rates.inputPerMTok, outputPerMTok: known.rates.outputPerMTok } : { inputPerMTok: null, outputPerMTok: null };
}

/** The registry's Anthropic model behind an OpenRouter id ("anthropic/claude-haiku-5.5"): OpenRouter passes its price through. */
function anthropicEntryFor(model: string) {
  const match = /^anthropic\/claude-([a-z]+)-(\d+)\.(\d+)$/.exec(model);
  return match ? knownModel("anthropic", `claude-${match[1]}-${match[2]}-${match[3]}`) : null;
}

export function agentProvider(env: Record<string, string | undefined> = process.env): ProviderChoice {
  const name = agentProviderName(env);
  if (name === "off") return { ok: false, why: "The agent runtime's model is switched off on this deployment." };
  if (name === "mock") return { ok: true, provider: mockProvider() };
  const entry = REGISTRY.chat.primary;
  if (name === "anthropic") {
    const apiKey = (env.AGENT_LLM_API_KEY ?? env.ANTHROPIC_API_KEY)?.trim();
    if (!apiKey) return { ok: false, why: "No model key is set for the agent runtime." };
    const model = env.AGENT_LLM_MODEL?.trim() || entry.model;
    return { ok: true, provider: anthropicProvider({ apiKey, model, timeoutMs: entry.timeoutMs, rates: ratesFor(model) }) };
  }
  if (name === "openrouter") {
    const apiKey = (env.AGENT_LLM_API_KEY ?? env.OPENROUTER_API_KEY)?.trim();
    if (!apiKey) return { ok: false, why: "No OpenRouter key is set for the agent runtime." };
    const model = openRouterModelId(env.AGENT_LLM_MODEL?.trim() || env.OPENROUTER_AGENT_MODEL?.trim() || entry.model);
    return { ok: true, provider: openRouterProvider({ apiKey, model, timeoutMs: entry.timeoutMs, rates: ratesFor(model) }) };
  }
  return { ok: false, why: `Unknown agent model provider "${name}".` };
}
