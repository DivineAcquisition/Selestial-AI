/**
 * Live AI on the sandbox (docs/environments/04-live-ai.md): a real model, inside a budget nothing can go around.
 *
 * On the sandbox the backend's global fetch (installFirewall, lib/presenter/identity.ts) sends every request to a model
 * provider through sandboxModelFetch:
 *  1. SANDBOX_LIVE_AI=on must be set on the deployment (a switch only someone with the Convex dashboard can turn on);
 *  2. the backend's own budget check must say yes (convex/sandboxAi.ts: switched on by a Founder, not paused, the
 *     model allowed, the call's max_tokens within its limit, today's and this month's spend under their caps);
 *  3. the call goes out, and what it used is recorded; a call whose usage cannot be read (a stream, an error) is
 *     charged at a conservative estimate, never as free.
 * The check and the record are the deployment's own HTTP routes, called with SANDBOX_AI_SECRET, because fetch has no
 * database. Every agent, chat, scheduled job and retry passes this one door. On every other backend this is never
 * called. Live AI never changes what leaves for anyone else: texts and email still go only to TEST_RECIPIENTS.
 */
import { usageOf } from "../ai/meter";

type Env = Record<string, string | undefined>;

/** Hosts that bill per model call. A request to any of them is a live-AI call. */
export const MODEL_HOSTS: readonly string[] = ["api.anthropic.com", "openrouter.ai", "api.openai.com", "generativelanguage.googleapis.com", "gateway.ai.cloudflare.com", "api.elevenlabs.io", "fal.run", "queue.fal.run", "api.higgsfield.ai"];

/** What a call whose usage could not be read is charged, in cents. Deliberately high: an unknown is never free. */
export const UNMEASURED_CALL_CENTS = 5;

export const SANDBOX_AI_OFF = "Refused: live AI is off on the sandbox (SANDBOX_LIVE_AI is not on). Agents use their prepared responses.";
const REFUSED_BY_LIMITS = "Refused by the sandbox's live-AI limits:";
export const SANDBOX_AI_UNCONFIGURED = "Refused: live AI on the sandbox needs SANDBOX_AI_SECRET (32+ characters) and the deployment's own site address.";

/**
 * What the sandbox said when it refused a call before it left, found through whatever wrapped it: a client library reports
 * it as a lost connection. Null: the call wasn't refused here.
 */
export function sandboxRefusal(error: unknown): string | null {
  for (let at = error, depth = 0; at instanceof Error && depth < 5; at = at.cause, depth += 1) {
    if (at.message.startsWith(REFUSED_BY_LIMITS)) return `The sandbox's live-AI limits refused this. ${at.message.slice(REFUSED_BY_LIMITS.length).trim()}`;
    if (at.message === SANDBOX_AI_OFF || at.message === SANDBOX_AI_UNCONFIGURED) return "Live AI is off on the sandbox.";
  }
  return null;
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function modelHostOf(input: Parameters<typeof fetch>[0]): string | null {
  try {
    const host = new URL(urlOf(input)).hostname.toLowerCase();
    return MODEL_HOSTS.includes(host) ? host : null;
  } catch {
    return null;
  }
}

/** Hosts that bill for AI work, with the ones only production reaches. */
const PAID_HOSTS: readonly string[] = [...MODEL_HOSTS, "api.x.ai", "api.grok.com"];
/** What these hosts do for nothing: reads, a token count, a price, a file upload, dropping queued work. */
const FREE_PATHS = /\/(count_tokens|v1\/user|v1\/user\/subscription)$|^\/(estimate|files|upload)\/|^\/requests\/[\w-]+\/(status|cancel)$/;

/** Whether this request may cost Selestial money at an AI provider. */
export function bills(input: Parameters<typeof fetch>[0], init: Parameters<typeof fetch>[1]): boolean {
  try {
    const url = new URL(urlOf(input));
    if (!PAID_HOSTS.includes(url.hostname.toLowerCase())) return false;
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    return method !== "GET" && method !== "HEAD" && !FREE_PATHS.test(url.pathname);
  } catch {
    return false;
  }
}

export const NOT_AUTHORIZED = "Refused: this AI request wasn't allowed by the monthly ceiling (convex/lib/aiBudget/paid.ts). Nothing was sent.";
const AUTHORIZED = Symbol.for("selestial.ai.authorized");
export const isAuthorized = (init: Parameters<typeof fetch>[1]): boolean => typeof (init as Record<symbol, unknown> | undefined)?.[AUTHORIZED] === "string";

export function liveAiSwitch(env: Env = process.env): boolean {
  return env.SANDBOX_LIVE_AI?.trim().toLowerCase() === "on";
}

/** The model and max_tokens a request names, read from its JSON body, and the body's length. Nothing else is read. */
export function requestFacts(init: Parameters<typeof fetch>[1]): { model: string; maxTokens: number | null; bodyLength: number } {
  if (typeof init?.body !== "string") return { model: "unknown", maxTokens: null, bodyLength: 0 };
  const bodyLength = init.body.length;
  try {
    const body = JSON.parse(init.body) as { model?: unknown; max_tokens?: unknown; max_completion_tokens?: unknown };
    const max = typeof body.max_tokens === "number" ? body.max_tokens : typeof body.max_completion_tokens === "number" ? body.max_completion_tokens : null;
    return { model: typeof body.model === "string" ? body.model.slice(0, 100) : "unknown", maxTokens: max, bodyLength };
  } catch {
    return { model: "unknown", maxTokens: null, bodyLength };
  }
}

/** Usage from an Anthropic- or OpenAI-shaped JSON answer. */
function measured(body: unknown): { model: string | null; inputTokens: number; outputTokens: number } | null {
  // usageOf answers for any body with usage, and reads the other shape as no tokens at all.
  const anthropic = typeof (body as { usage?: { input_tokens?: unknown } } | null)?.usage?.input_tokens === "number" ? usageOf(body) : null;
  if (anthropic) return { model: anthropic.model, inputTokens: anthropic.inputTokens + anthropic.cacheReadTokens + anthropic.cacheWriteTokens, outputTokens: anthropic.outputTokens };
  const usage = (body as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }; model?: unknown } | null)?.usage;
  // An embedding writes nothing, so its usage names only what it read.
  if (usage && usage.completion_tokens === undefined && (body as { object?: unknown }).object === "list") usage.completion_tokens = 0;
  if (usage && typeof usage.prompt_tokens === "number" && typeof usage.completion_tokens === "number") return { model: typeof (body as { model?: unknown }).model === "string" ? String((body as { model: string }).model).slice(0, 100) : null, inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens };
  return null;
}

export async function sandboxModelFetch(inner: typeof fetch, input: Parameters<typeof fetch>[0], init: Parameters<typeof fetch>[1], env: Env = process.env): Promise<Response> {
  const host = modelHostOf(input)!;
  if (!liveAiSwitch(env)) throw new Error(SANDBOX_AI_OFF);
  const secret = env.SANDBOX_AI_SECRET?.trim() ?? "";
  const site = env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "") ?? "";
  if (secret.length < 32 || !/^https?:\/\//.test(site)) throw new Error(SANDBOX_AI_UNCONFIGURED);
  const facts = requestFacts(init);
  const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  const check = await inner(`${site}/sandbox/ai/check`, { method: "POST", headers, body: JSON.stringify({ host, model: facts.model, maxTokens: facts.maxTokens, bodyLength: facts.bodyLength }) });
  const verdict = (await check.json().catch(() => null)) as { ok?: boolean; words?: string; hold?: string } | null;
  if (!check.ok || verdict?.ok !== true) throw new Error(`${REFUSED_BY_LIMITS} ${verdict?.words ?? `the budget check answered ${check.status}`}`);
  // The check set aside what this call may cost. Its record puts the real cost in its place, whatever became of the call.
  const settle = (usage: ReturnType<typeof measured>) =>
    inner(`${site}/sandbox/ai/record`, { method: "POST", headers, body: JSON.stringify({ hold: verdict.hold, host, model: usage?.model ?? facts.model, measured: usage !== null, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 }) }).catch(() => null);
  let response: Response;
  try {
    response = await inner(input, init);
  } catch (error) {
    await settle(null);
    throw error;
  }
  let usage: ReturnType<typeof measured> = null;
  if ((response.headers.get("content-type") ?? "").includes("application/json")) usage = measured(await response.clone().json().catch(() => null));
  // A record that fails to land is retried by nobody: what was set aside then stands as the call's cost.
  await settle(usage);
  return response;
}
