/**
 * How Selestial reaches Claude: Anthropic's own API, or OpenRouter. Every feature that calls Claude through Anthropic's SDK builds its client here, so one setting
 * moves them all.
 *
 *   CLAUDE_PROVIDER  "anthropic" | "openrouter". Unset: Anthropic when ANTHROPIC_API_KEY is set, else OpenRouter.
 *
 * Anthropic first, OpenRouter as the stand-in (the Owner's decision of December 10, 2026): on the Anthropic route, when
 * OPENROUTER_API_KEY is also set, a request Anthropic can't answer now (rate limited, overloaded, down, unreachable) is
 * sent once more through OpenRouter. A refusal or a bad request is never sent elsewhere.
 *
 * On OpenRouter the SDK talks to OpenRouter's Anthropic-compatible Messages endpoint (https://openrouter.ai/api/v1/messages),
 * so each feature's own requests, tools, images and streaming stay as they are. On the way out:
 *   - the model id becomes OpenRouter's ("claude-sonnet-5-5" → "anthropic/claude-sonnet-5.5");
 *   - Anthropic-only extras are left out: beta headers, and the `fallbacks` field of Anthropic's server-side fallback;
 *   - the key goes as a bearer token, never as Anthropic's x-api-key.
 * Usage records read the answer's model back as the registry's id (lib/ai/meter.ts), so costs keep their known rates.
 */
import Anthropic from "@anthropic-ai/sdk";

export type ClaudeRoute = "anthropic" | "openrouter";

export const OPENROUTER_ANTHROPIC_BASE = "https://openrouter.ai/api";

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

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** The SDK's requests, adjusted for OpenRouter's Messages endpoint (see the top of this file). */
export function openRouterMessagesFetch(inner?: typeof fetch): typeof fetch {
  const send = inner ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  return async (input, init) => {
    const url = new URL(urlOf(input));
    url.search = "";
    const headers = new Headers(init?.headers);
    headers.delete("x-api-key");
    headers.delete("anthropic-beta");
    headers.set("X-Title", "Selestial");
    let body = init?.body;
    if (typeof body === "string") {
      try {
        const json = JSON.parse(body) as Record<string, unknown>;
        if (typeof json.model === "string") json.model = openRouterModelId(json.model);
        delete json.fallbacks;
        body = JSON.stringify(json);
      } catch {
        // Not JSON: sent as it is.
      }
    }
    return send(url.toString(), { ...init, headers, body });
  };
}

/** Statuses that mean Anthropic can't answer right now: rate limited, overloaded or down. */
const STAND_IN_STATUSES = new Set([408, 429, 500, 502, 503, 504, 529]);

/**
 * Anthropic first; when it can't answer now, the same request once more through OpenRouter (see the top of this file).
 * A model call writes nothing, so asking a second host is safe.
 */
export function anthropicWithStandIn(openRouterKey: string, inner?: typeof fetch): typeof fetch {
  const send = inner ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const standIn = openRouterMessagesFetch(inner);
  return async (input, init) => {
    const viaOpenRouter = () => {
      const url = new URL(urlOf(input));
      const headers = new Headers(init?.headers);
      headers.set("Authorization", `Bearer ${openRouterKey}`);
      return standIn(`${OPENROUTER_ANTHROPIC_BASE}${url.pathname}`, { ...init, headers });
    };
    let response: Response;
    try {
      response = await send(input, init);
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      return viaOpenRouter();
    }
    if (!STAND_IN_STATUSES.has(response.status)) return response;
    return viaOpenRouter();
  };
}

type ClientOptions = NonNullable<ConstructorParameters<typeof Anthropic>[0]> & { apiKey: string };

/** An Anthropic SDK client for the route in use. Callers pass the key `claudeKey()` gave them. */
export function claudeClient(options: ClientOptions, env: Env = process.env): Anthropic {
  if (claudeRoute(env) !== "openrouter") {
    const standIn = env.OPENROUTER_API_KEY?.trim();
    return new Anthropic(standIn ? { ...options, fetch: anthropicWithStandIn(standIn, options.fetch) } : options);
  }
  const { apiKey, fetch: inner, ...rest } = options;
  return new Anthropic({ ...rest, apiKey: null, authToken: apiKey, baseURL: OPENROUTER_ANTHROPIC_BASE, fetch: openRouterMessagesFetch(inner) });
}
