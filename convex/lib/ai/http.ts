/**
 * The one way the AI layer reaches the network. Only the providers' own hosts, over HTTPS, with a time
 * limit, a size limit and bounded retries. A model's output can never choose a URL to fetch: anything a
 * provider returns as a link is checked against the same list before it is downloaded.
 */
import type { Bound } from "../aiBudget/bounds";
import { budgetDenial, markAuthorized, parsed, whole, type PaidAi, type Ticket } from "../aiBudget/paid";
import { turnedAway, type Used } from "../aiBudget/settle";
import { sandboxRefusal } from "../presenter/sandboxAi";
import { aiError, kindForAnswer } from "./errors";
import { PROVIDER_HOSTS, type Provider } from "./registry";

export const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

export function allowedUrl(provider: Provider, url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw aiError("rejected_input", "The provider returned an address that is not valid.");
  }
  if (parsed.protocol !== "https:" || !PROVIDER_HOSTS[provider].includes(parsed.hostname) || parsed.username || parsed.password) {
    throw aiError("rejected_input", "The provider returned an address outside its own service, so it was not opened.");
  }
  return parsed;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The longest a refused generation waits in all before it is reported as busy. */
const BUSY_WAIT_MS = 60_000;
const BUSY_ATTEMPTS = 3;

/** How long the provider asked us to wait, or null when it did not say. */
function askedWait(headers: Headers): number | null {
  const ms = Number(headers.get("retry-after-ms") || NaN);
  if (Number.isFinite(ms) && ms >= 0) return ms;
  const after = headers.get("retry-after");
  if (!after) return null;
  const seconds = Number(after);
  const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(after) - Date.now();
  return Number.isFinite(wait) ? Math.max(0, wait) : null;
}

/**
 * The short machine codes in a provider's error answer (`error.code`, `error.type`, Google's `error.status`). Its
 * message is never kept: it can repeat the prompt or name the account.
 */
async function errorCodes(response: Response): Promise<string[]> {
  try {
    const body = JSON.parse((await response.text()).slice(0, 64_000)) as { error?: Record<string, unknown> };
    return [body.error?.code, body.error?.type, body.error?.status].filter((code): code is string => typeof code === "string" && /^[\w.-]{1,64}$/.test(code));
  } catch {
    return [];
  }
}

/** What a request that bills must bring: who pays, the most it can cost, and how to read what it did cost from the answer. */
export type Charge = {
  spend: PaidAi;
  bound: Bound;
  /** From the provider's own answer. Null: it didn't say, so everything it could have cost stays set aside. */
  cost: (body: unknown) => { micros: number; used?: Partial<Used> & { seconds?: number; characters?: number } } | null;
};

async function settleAnswer(pass: Ticket, charge: Charge, response: Response, bytes: ArrayBuffer): Promise<void> {
  const requestId = response.headers.get("request-id") ?? response.headers.get("x-request-id") ?? undefined;
  const cost = charge.cost(parsed(new TextDecoder().decode(bytes)));
  if (cost) await pass.settle(cost.micros, "usage_reported", { ...(cost.used ? { used: cost.used } : {}), requestId });
  else await pass.leave("no_usage_reported", { requestId });
}

/**
 * A request to a provider. One that bills carries its `charge`, and every attempt asks the monthly ceiling again before it
 * leaves (lib/aiBudget/paid.ts). One without a charge is a read or an upload that costs nothing; the backend's own fetch
 * refuses anything else (lib/presenter/identity.ts). Retries only what is safe to retry: a connection that failed before the
 * provider answered, and 429 or 5xx answers to requests marked `idempotent` (reads and polls). A
 * generation request whose answer was lost is never retried here: its outcome must be reconciled instead.
 * `waitWhenBusy` lets a generation wait and ask again after a 429, which the provider sends instead of
 * starting the work, so nothing can be made or billed twice.
 */
export async function providerFetch(provider: Provider, url: string, init: RequestInit & { timeoutMs: number; idempotent?: boolean; retries?: number; waitWhenBusy?: boolean; charge?: Charge }): Promise<Response> {
  const target = allowedUrl(provider, url);
  const attempts = init.idempotent ? Math.max(1, (init.retries ?? 2) + 1) : init.waitWhenBusy ? BUSY_ATTEMPTS : 1;
  let last: unknown;
  let busyLeft = BUSY_WAIT_MS;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0 && init.idempotent) await sleep(Math.min(8000, 500 * 2 ** attempt));
    let pass: Ticket | null = null;
    if (init.charge) {
      try {
        pass = await init.charge.spend.attempt(init.charge.bound, { leaseMs: init.timeoutMs + 60_000 });
      } catch (error) {
        const denied = budgetDenial(error);
        throw denied ? aiError("budget", denied.words) : error;
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs);
    const outer = init.signal;
    const onAbort = () => controller.abort();
    outer?.addEventListener("abort", onAbort);
    try {
      const request: RequestInit = { ...init, signal: controller.signal, redirect: "error" };
      const response = await fetch(target, pass ? markAuthorized(request, pass.attemptId) : request);
      if (response.ok) {
        if (!pass || !init.charge) return response;
        // Read whole first: it is paid for by now, so our own clock running out while the cost is written down must not lose it.
        const bytes = await response.arrayBuffer();
        clearTimeout(timer);
        await settleAnswer(pass, init.charge, response, bytes);
        return whole(bytes, response);
      }
      if (pass) await (turnedAway(response.status) ? pass.release(`http_${response.status}`) : pass.leave(`http_${response.status}`));
      const codes = await errorCodes(response);
      const kind = kindForAnswer(response.status, codes);
      // The customer sees plain words; the cause has to be in the backend logs, or nobody can fix it.
      console.error(`AI provider refused a request: ${provider} ${response.status} ${codes.join(" ") || "no code"} (${kind})`);
      if (init.idempotent && (kind === "rate_limited" || kind === "outage" || kind === "timeout") && attempt < attempts - 1) {
        last = aiError(kind, undefined, response.status);
        continue;
      }
      if (init.waitWhenBusy && !init.idempotent && kind === "rate_limited" && attempt < attempts - 1) {
        const wait = askedWait(response.headers) ?? 5_000 * 2 ** attempt + Math.random() * 1_000;
        if (wait <= busyLeft && !outer?.aborted) {
          busyLeft -= wait;
          last = aiError(kind, undefined, response.status);
          clearTimeout(timer);
          await sleep(wait);
          continue;
        }
      }
      throw aiError(kind, undefined, response.status);
    } catch (error) {
      if ((error as { kind?: string }).kind) throw error;
      // Sent, with no answer: it may have been billed. Leaving it twice changes nothing.
      const stopped = sandboxRefusal(error);
      if (pass) await (stopped ? pass.release("refused_by_sandbox") : pass.leave("no_answer"));
      if (outer?.aborted) throw aiError("cancelled");
      const refused = stopped;
      if (refused) throw aiError("business_refusal", refused);
      // Aborted by our own timer, or the connection dropped. For a request that is not idempotent the
      // provider may have received it: that is uncertain, not a failure to retry.
      const timedOut = controller.signal.aborted;
      last = aiError(init.idempotent ? (timedOut ? "timeout" : "outage") : "uncertain");
      if (!init.idempotent) throw last;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onAbort);
    }
  }
  throw last ?? aiError("outage");
}

/** Reads a JSON body, refusing anything absurdly large. */
export async function readJson<T>(response: Response, maxBytes = 64 * 1024 * 1024): Promise<T> {
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > maxBytes) throw aiError("rejected_input", "The provider's answer was too large to read.");
  try {
    return (await response.json()) as T;
  } catch {
    throw aiError("invalid_output");
  }
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  return btoa(binary);
}
