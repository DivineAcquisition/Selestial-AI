/**
 * Which way Selestial reaches Claude, with no SDK in it: the schema's import graph reaches this file (through the AI
 * registry and the intelligence router), and Convex refuses a schema that pulls in a package like Anthropic's SDK.
 * The client itself is built in lib/ai/claude.ts.
 */
export type ClaudeRoute = "anthropic" | "openrouter";

type Env = Record<string, string | undefined>;

/** Which way Claude is reached on this deployment, or null when neither key is set. */
export function claudeRoute(env: Env = process.env): ClaudeRoute | null {
  const named = env.CLAUDE_PROVIDER?.trim().toLowerCase();
  const anthropic = Boolean(env.ANTHROPIC_API_KEY?.trim());
  const openrouter = Boolean(env.OPENROUTER_API_KEY?.trim());
  if (named === "anthropic") return anthropic ? "anthropic" : null;
  if (named === "openrouter") return openrouter ? "openrouter" : null;
  if (anthropic) return "anthropic";
  if (openrouter) return "openrouter";
  return null;
}

/** The key for the route in use, or undefined when Claude can't be reached. */
export function claudeKey(env: Env = process.env): string | undefined {
  const route = claudeRoute(env);
  if (route === "openrouter") return env.OPENROUTER_API_KEY?.trim();
  if (route === "anthropic") return env.ANTHROPIC_API_KEY?.trim();
  return undefined;
}

/** "claude-sonnet-5-5" → "anthropic/claude-sonnet-5.5"; an id that already names its vendor is kept. */
export function openRouterModelId(model: string): string {
  const id = model.trim();
  if (id.includes("/")) return id;
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(id);
  if (claude) return `anthropic/claude-${claude[1]}-${claude[2]}.${claude[3]}`;
  return id;
}

/** "anthropic/claude-sonnet-5.5" → "claude-sonnet-5-5", so a model OpenRouter served is recorded under the registry's id. */
export function nativeClaudeId(model: string): string {
  const match = /^(?:openrouter:)?anthropic\/claude-([a-z]+)-(\d+)\.(\d+)$/.exec(model.trim());
  return match ? `claude-${match[1]}-${match[2]}-${match[3]}` : model;
}

/**
 * The agent runtime's provider. AGENT_LLM_PROVIDER names it; unset, Anthropic when its key is set, else OpenRouter when
 * OPENROUTER_API_KEY is (December 10, 2026: Anthropic first, OpenRouter as the stand-in).
 */
export function agentProviderName(env: Env = process.env): string {
  const named = env.AGENT_LLM_PROVIDER?.trim().toLowerCase();
  if (named) return named;
  if ((env.AGENT_LLM_API_KEY ?? env.ANTHROPIC_API_KEY)?.trim()) return "anthropic";
  return env.OPENROUTER_API_KEY?.trim() ? "openrouter" : "anthropic";
}
