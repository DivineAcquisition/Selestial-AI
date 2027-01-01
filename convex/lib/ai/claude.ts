/**
 * How Selestial reaches Claude: Anthropic's own API, or OpenRouter. Every feature that calls Claude through Anthropic's SDK builds its client here, so one setting
 * moves them all.
 *
 *   CLAUDE_PROVIDER  "anthropic" | "openrouter". Unset: Anthropic when ANTHROPIC_API_KEY is set, else OpenRouter.
 *
 * Anthropic first, OpenRouter as the stand-in (the Owner's decision of December 10, 2026): on the Anthropic route, when
 * OPENROUTER_API_KEY is also set, a request Anthropic can't answer now (rate limited, overloaded, down, unreachable, or
 * refusing the account: a key it rejects, no credit left) is sent once more through OpenRouter. A refusal or a bad
 * request is never sent elsewhere.
 *
 * On OpenRouter the SDK talks to OpenRouter's Anthropic-compatible Messages endpoint (https://openrouter.ai/api/v1/messages),
 * so each feature's own requests, tools, images and streaming stay as they are. On the way out:
 *   - the model id becomes OpenRouter's ("claude-sonnet-5-5" → "anthropic/claude-sonnet-5.5");
 *   - Anthropic-only extras are left out: beta headers, and the `fallbacks` field of Anthropic's server-side fallback;
 *   - the key goes as a bearer token, never as Anthropic's x-api-key;
 *   - the request asks for hosts that do not collect data (`provider.data_collection: "deny"`).
 * Usage records read the answer's model back as the registry's id (lib/ai/meter.ts), so costs keep their known rates.
 */
import Anthropic from "@anthropic-ai/sdk";

import { DENIED_HEADER, LEDGER_WAIT_MS, type PaidAi } from "../aiBudget/paid";
import { openRouterMaxPrice } from "../aiBudget/tariffs";
import { claudeRoute, openRouterKey, openRouterModelId } from "./claudeRoute";

export { anthropicKey, claudeKey, claudeRoute, isOpenRouterKey, openRouterKey, nativeClaudeId, openRouterModelId, type ClaudeRoute } from "./claudeRoute";

export const OPENROUTER_ANTHROPIC_BASE = "https://openrouter.ai/api";

type Env = Record<string, string | undefined>;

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
        // Only hosts that do not keep or train on the data, as every other OpenRouter request here asks (docs/ai/00-architecture.md).
        const provider = json.provider && typeof json.provider === "object" ? (json.provider as Record<string, unknown>) : {};
        const cap = typeof json.model === "string" ? openRouterMaxPrice(json.model) : null;
        // And only hosts at the price on record: a dearer one is refused by OpenRouter itself (lib/aiBudget/tariffs.ts).
        json.provider = { ...provider, data_collection: "deny", ...(cap ? { max_price: cap } : {}) };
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
      // Not allowed by the monthly ceiling. Another provider would be paid from the same room, so it isn't asked.
      if (response.headers.has(DENIED_HEADER)) return response;
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      return viaOpenRouter();
    }
    // Anthropic refusing this account (a key it doesn't accept, no credit left) is Anthropic unable to serve, not a
    // problem with the request: OpenRouter answers instead. Any other 400 is the request's own and is returned.
    // A model Anthropic doesn't serve to this account (404) is the same: OpenRouter may.
    let accountProblem = response.status === 401 || response.status === 402 || response.status === 403 || response.status === 404;
    if (response.status === 400) {
      const text = await response.clone().text().catch(() => "");
      accountProblem = /credit balance|billing|purchase credits/i.test(text);
    }
    if (!STAND_IN_STATUSES.has(response.status) && !accountProblem) return response;
    // Anthropic's error body is not read: let its connection go before asking OpenRouter.
    void response.body?.cancel().catch(() => undefined);
    return viaOpenRouter();
  };
}

type ClientOptions = NonNullable<ConstructorParameters<typeof Anthropic>[0]> & {
  apiKey: string;
  /** Who pays, and the ceiling that says whether they may (lib/aiBudget/paid.ts). Every attempt this client makes asks it. */
  spend: PaidAi;
};

/** An Anthropic SDK client for the route in use. Callers pass the key `claudeKey()` gave them. */
export function claudeClient(options: ClientOptions, env: Env = process.env): Anthropic {
  const { spend, ...sdk } = options;
  // Closest to the network, so the SDK's retries and the stand-in each ask for their own permission.
  const paid = spend.messagesFetch(sdk.fetch, { timeoutMs: sdk.timeout ?? undefined });
  // `timeout` is the provider's time to answer, and is kept by the send itself. The SDK's own clock starts earlier, before
  // the ledger has been asked, so it is given that much longer.
  if (sdk.timeout) sdk.timeout += LEDGER_WAIT_MS;
  if (claudeRoute(env) !== "openrouter") {
    const standIn = openRouterKey(env);
    return new Anthropic({ ...sdk, fetch: standIn ? anthropicWithStandIn(standIn, paid) : paid });
  }
  const { apiKey, ...rest } = sdk;
  return new Anthropic({ ...rest, apiKey: null, authToken: apiKey, baseURL: OPENROUTER_ANTHROPIC_BASE, fetch: openRouterMessagesFetch(paid) });
}
