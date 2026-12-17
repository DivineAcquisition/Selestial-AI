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
export const MODEL_HOSTS: readonly string[] = ["api.anthropic.com", "openrouter.ai", "api.openai.com", "generativelanguage.googleapis.com", "gateway.ai.cloudflare.com", "api.elevenlabs.io", "fal.run", "queue.fal.run"];

/** What a call whose usage could not be read is charged, in cents. Deliberately high: an unknown is never free. */
export const UNMEASURED_CALL_CENTS = 5;

export const SANDBOX_AI_OFF = "Refused: live AI is off on the sandbox (SANDBOX_LIVE_AI is not on). Agents use their prepared responses.";
export const SANDBOX_AI_UNCONFIGURED = "Refused: live AI on the sandbox needs SANDBOX_AI_SECRET (32+ characters) and the deployment's own site address.";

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

export function liveAiSwitch(env: Env = process.env): boolean {
  return env.SANDBOX_LIVE_AI?.trim().toLowerCase() === "on";
}

/** The model and max_tokens a request names, read from its JSON body. Nothing else is read. */
export function requestFacts(init: Parameters<typeof fetch>[1]): { model: string; maxTokens: number | null } {
  if (typeof init?.body !== "string") return { model: "unknown", maxTokens: null };
  try {
    const body = JSON.parse(init.body) as { model?: unknown; max_tokens?: unknown; max_completion_tokens?: unknown };
    const max = typeof body.max_tokens === "number" ? body.max_tokens : typeof body.max_completion_tokens === "number" ? body.max_completion_tokens : null;
    return { model: typeof body.model === "string" ? body.model.slice(0, 100) : "unknown", maxTokens: max };
  } catch {
    return { model: "unknown", maxTokens: null };
  }
}

/** Usage from an Anthropic- or OpenAI-shaped JSON answer. */
function measured(body: unknown): { model: string | null; inputTokens: number; outputTokens: number } | null {
  const anthropic = usageOf(body);
  if (anthropic) return { model: anthropic.model, inputTokens: anthropic.inputTokens + anthropic.cacheReadTokens + anthropic.cacheWriteTokens, outputTokens: anthropic.outputTokens };
  const usage = (body as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }; model?: unknown } | null)?.usage;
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
  const check = await inner(`${site}/sandbox/ai/check`, { method: "POST", headers, body: JSON.stringify({ host, model: facts.model, maxTokens: facts.maxTokens }) });
  const verdict = (await check.json().catch(() => null)) as { ok?: boolean; words?: string } | null;
  if (!check.ok || verdict?.ok !== true) throw new Error(`Refused by the sandbox's live-AI limits: ${verdict?.words ?? `the budget check answered ${check.status}`}`);
  const response = await inner(input, init);
  let usage: ReturnType<typeof measured> = null;
  if ((response.headers.get("content-type") ?? "").includes("application/json")) usage = measured(await response.clone().json().catch(() => null));
  // A record that fails to land is retried by nobody: the spend shows a call short, so the cap is the backstop.
  await inner(`${site}/sandbox/ai/record`, { method: "POST", headers, body: JSON.stringify({ host, model: usage?.model ?? facts.model, measured: usage !== null, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 }) }).catch(() => null);
  return response;
}
