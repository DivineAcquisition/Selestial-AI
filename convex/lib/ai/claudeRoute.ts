/**
 * Which way Claude is reached, and its model ids on each route: the pure half of claude.ts. It imports nothing because
 * lib/ai/registry.ts reads it and the registry is evaluated with convex/schema.ts, which must not load the Anthropic SDK
 * (Convex refuses such a schema with NoImportModuleInSchema). claude.ts re-exports all of it.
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
  if (openrouter) return "openrouter";
  if (anthropic) return "anthropic";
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
