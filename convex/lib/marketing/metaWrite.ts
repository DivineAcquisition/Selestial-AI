/**
 * The one place Marketing sends Meta anything other than a read (docs/marketing/04-meta-ads.md). It is small on purpose:
 * convex/marketingBoundaries.test.ts names the few files that may import it, and what each may use it for:
 *
 *  - metaLeads.ts: a Page's subscription to its own lead notices, and nothing else;
 *  - metaDataset.ts: a conversion event to the company's own dataset;
 *  - metaAds.ts: the gated campaign adapter.
 *
 * The token travels in the body, never in the address. An answer that never arrived is a "server" failure: the caller must
 * find out what happened before it tries again.
 */
import { metaFailure, MetaError, proof, type Fetch, type GraphFailure, type MetaApp } from "./meta";

export async function graphWrite<T>(app: MetaApp, method: "POST" | "DELETE", path: string, params: Record<string, string>, token: string, options: { fetcher?: Fetch; idempotencyKey?: string } = {}): Promise<T> {
  const body = new URLSearchParams(params);
  body.set("access_token", token);
  body.set("appsecret_proof", await proof(app, token));
  let response: Response;
  try {
    response = await (options.fetcher ?? fetch)(`https://graph.facebook.com/${app.version}${path}`, {
      method,
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", ...(options.idempotencyKey ? { "X-Client-Idempotent-Key": options.idempotencyKey } : {}) },
      body: body.toString(),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new MetaError("server", "Meta could not be reached.");
  }
  const answer = (await response.json().catch(() => null)) as GraphFailure;
  if (!response.ok || answer?.error) throw metaFailure(response.status, answer);
  // A 200 whose body can't be read says nothing about what happened.
  if (answer === null) throw new MetaError("server", "Meta's answer could not be read.");
  return answer as T;
}
