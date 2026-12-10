/**
 * Which provider the agent runtime uses on this deployment. It lives apart from providers/index.ts and imports nothing,
 * because the intelligence router reads it and the router is reachable from convex/schema.ts: anything imported here is
 * evaluated with the schema, and Convex refuses a schema that pulls in the provider clients (NoImportModuleInSchema).
 *
 * AGENT_LLM_PROVIDER names it; unset, it is OpenRouter when OPENROUTER_API_KEY is set (production's choice,
 * December 10, 2026), else Anthropic.
 */
export function agentProviderName(env: Record<string, string | undefined> = process.env): string {
  const named = env.AGENT_LLM_PROVIDER?.trim().toLowerCase();
  if (named) return named;
  return env.OPENROUTER_API_KEY?.trim() ? "openrouter" : "anthropic";
}
