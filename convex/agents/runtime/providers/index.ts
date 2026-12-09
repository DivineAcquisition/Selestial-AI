/** Picks the runtime's provider from the deployment's settings (see provider.ts for the variables). */
import { knownModel, REGISTRY } from "../../../lib/ai/registry";
import type { LLMProvider } from "../provider";
import { anthropicProvider } from "./anthropic";
import { mockProvider } from "./mock";

export type ProviderChoice = { ok: true; provider: LLMProvider } | { ok: false; why: string };

export function agentProvider(env: Record<string, string | undefined> = process.env): ProviderChoice {
  const name = (env.AGENT_LLM_PROVIDER ?? "anthropic").trim().toLowerCase();
  if (name === "off") return { ok: false, why: "The agent runtime's model is switched off on this deployment." };
  if (name === "mock") return { ok: true, provider: mockProvider() };
  if (name === "anthropic") {
    const entry = REGISTRY.chat.primary;
    const apiKey = (env.AGENT_LLM_API_KEY ?? env.ANTHROPIC_API_KEY)?.trim();
    if (!apiKey) return { ok: false, why: "No model key is set for the agent runtime." };
    const model = env.AGENT_LLM_MODEL?.trim() || entry.model;
    // Rates are known for the registry's own models (the router picks among them); another model's are unknown, never guessed.
    const known = model === entry.model ? entry : knownModel("anthropic", model);
    const rates = known ? { inputPerMTok: known.rates.inputPerMTok, outputPerMTok: known.rates.outputPerMTok } : { inputPerMTok: null, outputPerMTok: null };
    return { ok: true, provider: anthropicProvider({ apiKey, model, timeoutMs: entry.timeoutMs, rates }) };
  }
  return { ok: false, why: `Unknown agent model provider "${name}".` };
}
