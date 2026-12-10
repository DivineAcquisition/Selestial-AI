/**
 * Which provider the agent runtime uses on this deployment. It lives apart from providers/index.ts and imports nothing,
 * because the intelligence router reads it and the router is reachable from convex/schema.ts: anything imported here is
 * evaluated with the schema, and Convex refuses a schema that pulls in the provider clients (NoImportModuleInSchema).
 *
 * AGENT_LLM_PROVIDER names it; unset, Anthropic when its key is set, else OpenRouter when OPENROUTER_API_KEY is
 * (December 10, 2026: Anthropic first, OpenRouter as the stand-in).
 */
export function agentProviderName(env: Record<string, string | undefined> = process.env): string {
  const named = env.AGENT_LLM_PROVIDER?.trim().toLowerCase();
  if (named) return named;
  if ((env.AGENT_LLM_API_KEY ?? env.ANTHROPIC_API_KEY)?.trim()) return "anthropic";
  return env.OPENROUTER_API_KEY?.trim() ? "openrouter" : "anthropic";
}
