/**
 * A development-only pilot of Cloudflare AI Gateway in front of Anthropic, for one text task
 * (docs/website/03-cloudflare-rollout.md §5). Off unless every setting below is present, and refused outright on the
 * production backend. The direct route to Anthropic stays the default for everything, including this task.
 *
 *   CF_AI_GATEWAY_ENABLED  "true" to allow the pilot on this (non-production) deployment
 *   CF_AI_GATEWAY_TASKS    tasks that may use it, comma-separated; only those in PILOT_TASKS are honoured
 *   CF_ACCOUNT_ID          the Cloudflare account id (32 hex characters)
 *   CF_AI_GATEWAY_ID       the gateway's name
 *   CF_AI_GATEWAY_TOKEN    an AI Gateway token, sent only to the gateway as cf-aig-authorization. Never the provider key,
 *                          never a global Cloudflare API key.
 *
 * Only requests to https://api.anthropic.com are moved onto the gateway, path and query unchanged; every other request
 * (the OpenRouter stand-in included) passes through untouched and never carries the gateway token. The Anthropic key
 * still goes as x-api-key, to Anthropic through the gateway. Each moved request asks the gateway:
 *   - not to read from or write to its cache          cf-aig-skip-cache: true
 *   - not to store the request or response bodies     cf-aig-collect-log-payload: false (metadata only)
 *   - not to retry; the SDK is the one owner of retries cf-aig-max-attempts: 1
 *   - never to bill through Cloudflare instead          cf-aig-no-wholesale: true
 * and nothing that names a company, person or case is added: no cf-aig-metadata, no custom cache key. A redirect is
 * an error, so neither key ever follows one.
 */
import { deploymentName, PRODUCTION_DEPLOYMENTS } from "../environment";

type Env = Record<string, string | undefined>;

/** The only tasks the pilot may carry: short, text-only, no tools, with a rules fallback and a usage meter. */
export const PILOT_TASKS = ["retention.assessment"] as const;
export type PilotTask = (typeof PILOT_TASKS)[number];

export const GATEWAY_ORIGIN = "https://gateway.ai.cloudflare.com";
const ANTHROPIC_HOST = "api.anthropic.com";

export type GatewayRoute = { base: string; token: string };
export type GatewaySettings = { ok: true; route: GatewayRoute } | { ok: false; why: string };

/** A Convex deployment's own name, such as happy-otter-123. */
const DEPLOYMENT = /^[a-z]+-[a-z]+-\d+$/;
const ACCOUNT = /^[0-9a-f]{32}$/;
const GATEWAY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const TOKEN = /^[A-Za-z0-9_.-]{20,200}$/;

/** Whether this task may go through the gateway on this deployment, and where. The reason never holds a value. */
export function gatewaySettings(task: string, env: Env = process.env): GatewaySettings {
  if (env.CF_AI_GATEWAY_ENABLED?.trim().toLowerCase() !== "true") return { ok: false, why: "The AI Gateway pilot is off (CF_AI_GATEWAY_ENABLED)." };
  const name = deploymentName(env);
  if (name && PRODUCTION_DEPLOYMENTS.includes(name)) return { ok: false, why: "The AI Gateway pilot never runs on the production backend." };
  // A backend that can't be named (no address, or a custom domain nobody listed) could be the live one, so it is refused.
  if (!name || !DEPLOYMENT.test(name)) return { ok: false, why: "The AI Gateway pilot runs only on a named development backend, and this one's name isn't known." };
  if (!(PILOT_TASKS as readonly string[]).includes(task)) return { ok: false, why: "This task is not part of the AI Gateway pilot." };
  const listed = (env.CF_AI_GATEWAY_TASKS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!listed.includes(task)) return { ok: false, why: "This task is not listed in CF_AI_GATEWAY_TASKS." };
  const account = env.CF_ACCOUNT_ID?.trim().toLowerCase() ?? "";
  const gateway = env.CF_AI_GATEWAY_ID?.trim() ?? "";
  const token = env.CF_AI_GATEWAY_TOKEN?.trim() ?? "";
  if (!ACCOUNT.test(account)) return { ok: false, why: "CF_ACCOUNT_ID is missing or not an account id." };
  if (!GATEWAY.test(gateway)) return { ok: false, why: "CF_AI_GATEWAY_ID is missing or not a gateway name." };
  if (!TOKEN.test(token)) return { ok: false, why: "CF_AI_GATEWAY_TOKEN is missing or malformed." };
  return { ok: true, route: { base: `${GATEWAY_ORIGIN}/v1/${account}/${gateway}/anthropic`, token } };
}

/** What one gateway answer said about itself, for the pilot's comparison. Never a body or a header value beyond these. */
export type GatewayAnswer = { status: number; cacheStatus: string | null };

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * The SDK's fetch with Anthropic requests moved onto the gateway (see the top of this file). `inner` is the fetch the
 * request would otherwise use (a usage meter, in practice), so the meter still sees every attempt.
 */
export function gatewayFetch(route: GatewayRoute, inner?: typeof fetch, onAnswer?: (answer: GatewayAnswer) => void): typeof fetch {
  const send = inner ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  return async (input, init) => {
    let url: URL;
    try {
      url = new URL(urlOf(input));
    } catch {
      return send(input, init);
    }
    if (url.protocol !== "https:" || url.hostname !== ANTHROPIC_HOST || url.username || url.password) return send(input, init);
    // The SDK calls fetch(url, init). A prepared Request would carry its own body and headers past this rewrite.
    if (typeof input !== "string" && !(input instanceof URL)) throw new Error("The AI Gateway pilot expects a URL and options, not a prepared request.");
    const headers = new Headers(init?.headers);
    // The gateway is authenticated on its own header; any bearer header is dropped so it can't be mistaken for one.
    headers.delete("authorization");
    const stray: string[] = [];
    headers.forEach((_value, name) => {
      if (name.startsWith("cf-aig-")) stray.push(name);
    });
    for (const name of stray) headers.delete(name);
    headers.set("cf-aig-authorization", `Bearer ${route.token}`);
    headers.set("cf-aig-skip-cache", "true");
    headers.set("cf-aig-collect-log-payload", "false");
    headers.set("cf-aig-max-attempts", "1");
    // Never Cloudflare's Unified Billing: the request carries its own Anthropic key, and a fallback to billing through
    // Cloudflare would be a second paid route whose requests are always logged.
    headers.set("cf-aig-no-wholesale", "true");
    const target = `${route.base}${url.pathname}${url.search}`;
    const response = await send(target, { ...init, headers, redirect: "error" });
    onAnswer?.({ status: response.status, cacheStatus: response.headers.get("cf-aig-cache-status")?.slice(0, 20) ?? null });
    return response;
  };
}
