/**
 * The sign-in service's side of single sign-on (Clerk's Backend API, enterprise connections). Everything asked of it goes
 * through `ask`, so a refusal is always one of a few kinds and never a raw message on someone's screen.
 */
import { environment } from "../environment";
import type { SsoProvider } from "./schema";

const API = "https://api.clerk.com/v1";
const KIND: Record<SsoProvider, string> = { google: "saml_google", microsoft: "saml_microsoft", okta: "saml_okta", other: "saml_custom" };

/** `again`: worth asking again later. `gone`: the service no longer has it. */
export type Refusal = { ok: false; kind: "again" | "gone" | "plan" | "setup" | "refused"; code: string | null; words: string };
export type Asked<T> = { ok: true; value: T } | Refusal;

export type RemoteConnection = {
  id: string;
  active: boolean;
  domains?: string[];
  saml_connection?: { acs_url?: string | null; sp_entity_id?: string | null; idp_sso_url?: string | null; idp_entity_id?: string | null; idp_certificate_expires_at?: number | null; idp_certificates?: { expires_at?: number | null }[] } | null;
};
export type TestRun = { id: string; status: "pending" | "success" | "failed"; parsed_user_info?: { email_address?: string } | null; logs?: { level: string; code?: string; short_message?: string; message: string }[]; created_at: number };

/** The key, or null when this backend has none it may use. A live key never works off production: it would change real sign-ins. */
function key(): string | null {
  const secret = process.env.CLERK_SECRET_KEY?.trim();
  if (!secret) return null;
  return secret.startsWith("sk_live_") && environment() === "non_production" ? null : secret;
}

const NOT_SET_UP = "Single sign-on isn't available right now. Selestial has to finish setting it up.";

async function ask<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<Asked<T>> {
  const secret = key();
  if (!secret) return { ok: false, kind: "setup", code: null, words: NOT_SET_UP };
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${secret}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000) });
  } catch {
    return { ok: false, kind: "again", code: null, words: "The sign-in service didn't answer. Try again in a minute." };
  }
  const read = (await response.json().catch(() => null)) as (T & { errors?: { code?: string; message?: string; long_message?: string }[] }) | null;
  if (response.ok) return { ok: true, value: read as T };
  const code = read?.errors?.[0]?.code ?? null;
  // Ids and codes only: the message can carry what was sent.
  console.warn(`single sign-on: ${method} ${path.split("?")[0]} answered ${response.status} ${code ?? ""}`);
  if (response.status === 404) return { ok: false, kind: "gone", code, words: "The sign-in service no longer has this connection." };
  if (response.status === 402 || response.status === 403) return { ok: false, kind: "plan", code, words: NOT_SET_UP };
  if (response.status === 401) return { ok: false, kind: "setup", code, words: NOT_SET_UP };
  if (response.status === 429 || response.status >= 500) return { ok: false, kind: "again", code, words: "The sign-in service is busy. Try again in a minute." };
  return { ok: false, kind: "refused", code, words: "The sign-in service didn't accept that. Check what you entered and try again." };
}

const at = (id: string) => `/enterprise_connections/${encodeURIComponent(id)}`;

/** Made switched off: it affects nobody until it is turned on. */
export const createConnection = (input: { name: string; domain: string; provider: SsoProvider }) => ask<RemoteConnection>("POST", "/enterprise_connections", { name: input.name, provider: KIND[input.provider], domains: [input.domain], active: false });
export const readConnection = (id: string) => ask<RemoteConnection>("GET", at(id));
export const listConnections = () => ask<{ data: RemoteConnection[]; total_count: number }>("GET", "/enterprise_connections?limit=500");
export const setIdentity = (id: string, identity: { url: string } | { xml: string }) => ask<RemoteConnection>("PATCH", at(id), { saml: "url" in identity ? { idp_metadata_url: identity.url } : { idp_metadata: identity.xml } });
export const setActive = (id: string, active: boolean) => ask<RemoteConnection>("PATCH", at(id), { active });
export const deleteConnection = (id: string) => ask<unknown>("DELETE", at(id));
export const startTest = (id: string) => ask<{ url: string }>("POST", `${at(id)}/test_runs`);
export const testRuns = (id: string) => ask<{ data: TestRun[] }>("GET", `${at(id)}/test_runs?limit=10`);
export const letBypass = (userId: string) => ask<unknown>("POST", "/sso_bypass_allowlist_users", { user_id: userId });
export const endBypass = (userId: string) => ask<unknown>("DELETE", `/sso_bypass_allowlist_users/${encodeURIComponent(userId)}`);

/** The earliest end among the certificates the connection trusts. */
export function certificateEnd(remote: RemoteConnection): number | undefined {
  const saml = remote.saml_connection;
  const ends = [...(saml?.idp_certificates ?? []).map((row) => row.expires_at), saml?.idp_certificate_expires_at].filter((end): end is number => typeof end === "number");
  // With several, the last one good is what matters: a response signed by any of them is accepted.
  return ends.length ? Math.max(...ends) : undefined;
}

/** What went wrong in a failed test, in words an Owner can act on. */
export function testProblem(run: TestRun): string {
  const said = (run.logs ?? []).filter((row) => row.level === "error").map((row) => `${row.code ?? ""} ${row.message}`.toLowerCase()).join(" ");
  if (/email/.test(said)) return "The test reached your identity provider, but it didn't send an email address. Check the attribute mapping there.";
  if (/audience|entity/.test(said)) return "Your identity provider answered for a different app. Check the Entity ID you copied there.";
  if (/certificate|signature/.test(said)) return "The answer from your identity provider wasn't signed with the certificate it gave us. Copy its metadata again.";
  if (/domain/.test(said)) return "The test signed in with an address that isn't on your domain. Try again with a company address.";
  return "The test sign-in didn't work. Check the two addresses in your identity provider, then test again.";
}
