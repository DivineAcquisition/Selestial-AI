/**
 * The way out to one provider's test system. Everything the app sends goes through here: to that one host and no other,
 * with this run's own request keys (convex-test counts its record ids from the start each time, so a second run would
 * otherwise be answered with the first run's payments).
 */
import { vi } from "vitest";

export type Sent = { method: string; path: string; status: number | "lost"; key: string | null };

/** `bearer`: the key to send instead of the one the app holds, for a connection made with a stand-in authorization. */
export function wayOut(host: string, bearer?: string) {
  const outside = globalThis.fetch;
  const run = `run${Date.now().toString(36)}`;
  const sent: Sent[] = [];
  /** Requests whose answer is lost after the provider acted, once each. */
  const lose: RegExp[] = [];
  const fetchOut = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.protocol !== "https:" || url.host !== host) throw new Error(`This run may only reach ${host}, not ${url.host}.`);
    const headers = new Headers(init?.headers);
    const key = headers.get("Idempotency-Key");
    if (key) headers.set("Idempotency-Key", `${run}-${key}`);
    if (bearer && headers.has("Authorization")) headers.set("Authorization", `Bearer ${bearer}`);
    let body = init?.body;
    if (typeof body === "string" && body.startsWith("{")) {
      const json = JSON.parse(body) as Record<string, unknown>;
      // Square's keys are in the body, 45 characters at most.
      if (typeof json.idempotency_key === "string") body = JSON.stringify({ ...json, idempotency_key: `${run}-${json.idempotency_key}`.slice(0, 45) });
    }
    const method = (init?.method ?? "GET").toUpperCase();
    const answer = await outside(url, { ...init, headers, body });
    const at = lose.findIndex((path) => path.test(`${method} ${url.pathname}`));
    sent.push({ method, path: url.pathname, status: at >= 0 ? "lost" : answer.status, key });
    if (at >= 0) {
      lose.splice(at, 1);
      throw new TypeError("The answer was lost.");
    }
    return answer;
  }) as typeof fetch;
  // Nothing else in the app may reach the internet from here.
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    throw new Error(`Blocked: ${input instanceof Request ? input.url : String(input)}`);
  });
  return { fetch: fetchOut, sent, lose, run };
}

export type TestAccount = { id: string; charges_enabled: boolean; capabilities?: { card_payments?: string } | null };
/** A connected test account a customer can pay by card on. Accounts made for cleaners' payouts say they can charge and can't take one. */
export const takesCards = (row: TestAccount) => row.charges_enabled && row.capabilities?.card_payments === "active";

/** Lets the app's scheduled work run in real time until `done` answers something. */
export async function until<R>(t: { finishInProgressScheduledFunctions: () => Promise<void> }, what: string, done: () => Promise<R | null | undefined | false>, seconds = 30): Promise<R> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    await t.finishInProgressScheduledFunctions();
    const value = await done();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited ${seconds}s for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
