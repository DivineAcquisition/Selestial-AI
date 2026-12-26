/**
 * Assistants signing in: only a token our own sign-in service signed, still in date, for exactly this server, names a
 * person; and an assistant's request comes back through our sign-in page to that service and nowhere else. The tokens here
 * are signed with a key made for the test, in the shape Clerk documents (at+jwt).
 */
import { createSign, generateKeyPairSync } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { safeNext, withNext, AUTH } from "@/lib/auth/routes";

import { handle, type Backend, type Caller } from "./server";
import { assistantSignInOn, mcpResource, metadataUrl, resourceMetadata, verifySignIn } from "./sign-in";
import { assistantRequestIn, authorizeUrl, continuePath, signInOrigin } from "./sign-in-request";

const HOST = "clerk.selestial.test";
const KEY = `pk_test_${btoa(`${HOST}$`)}`;
const RESOURCE = "https://app.selestial.test/api/mcp";
const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const ours = generateKeyPairSync("rsa", { modulusLength: 2048 });
const theirs = generateKeyPairSync("rsa", { modulusLength: 2048 });
const NAMES = ["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "CLERK_JWT_KEY", "CLERK_SECRET_KEY", "APP_ORIGIN", "MCP_SERVER", "MCP_SIGN_IN", "MCP_RESOURCE_URL"] as const;
const before = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));

beforeEach(() => {
  Object.assign(process.env, { NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: KEY, CLERK_JWT_KEY: ours.publicKey.export({ type: "spki", format: "pem" }).toString(), CLERK_SECRET_KEY: "sk_test_not_a_real_key", APP_ORIGIN: "https://app.selestial.test", MCP_SERVER: "on", MCP_SIGN_IN: "on" });
  delete process.env.MCP_RESOURCE_URL;
});
afterEach(() => {
  for (const name of NAMES) if (before[name] === undefined) delete process.env[name];
  else process.env[name] = before[name];
});

function token(over: Record<string, unknown> = {}, header: Record<string, unknown> = {}, key = ours.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${encode({ alg: "RS256", typ: "at+jwt", kid: "ins_test", ...header })}.${encode({ iss: `https://${HOST}`, sub: "user_1", client_id: CLAUDE, aud: [RESOURCE], scope: "profile", iat: now - 5, nbf: now - 5, exp: now + 3600, jti: "oat_1", ...over })}`;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(key).toString("base64url")}`;
}

describe("a sign-in token", () => {
  it("names the person and the assistant when it's ours, in date and for this server", async () => {
    expect(await verifySignIn(token(), RESOURCE)).toEqual({ userId: "user_1", clientId: CLAUDE });
    expect(await verifySignIn(token({ aud: RESOURCE }), RESOURCE)).toEqual({ userId: "user_1", clientId: CLAUDE });
  });

  const now = Math.floor(Date.now() / 1000);
  it.each([
    ["for another server", () => token({ aud: ["https://elsewhere.example/api/mcp"] })],
    ["for no server in particular", () => token({ aud: undefined })],
    ["for this host but another path", () => token({ aud: ["https://app.selestial.test/"] })],
    ["out of date", () => token({ iat: now - 7200, nbf: now - 7200, exp: now - 3600 })],
    ["signed by someone else", () => token({}, {}, theirs.privateKey)],
    ["unsigned", () => token({}, { alg: "none" })],
    ["a browser session, not an assistant's", () => token({ sid: "sess_1", client_id: undefined }, { typ: "JWT" })],
    ["not a token", () => "nonsense"],
  ])("names nobody when it's %s", async (_, make) => {
    expect(await verifySignIn(make(), RESOURCE)).toBeNull();
  });
});

describe("the endpoint", () => {
  const seen: Caller[] = [];
  const backend = { check: async (caller: Caller) => (seen.push(caller), { ok: true as const, scopes: [] }) } as unknown as Backend;
  const signIn = { metadataUrl: metadataUrl(RESOURCE), scopes: ["profile"], verify: (value: string) => verifySignIn(value, RESOURCE) };
  const post = (value?: string) => new Request(RESOURCE, { method: "POST", headers: { ...(value ? { authorization: `Bearer ${value}` } : {}), "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
  beforeEach(() => void (seen.length = 0));

  it("tells an assistant without a good token where to sign in, and never asks the backend about it", async () => {
    for (const value of [undefined, token({ aud: undefined })]) {
      const answer = await handle(post(value), backend, signIn);
      expect(answer.status).toBe(401);
      expect(answer.headers.get("www-authenticate")).toBe('Bearer realm="Selestial", error="invalid_token", resource_metadata="https://app.selestial.test/.well-known/oauth-protected-resource/api/mcp", scope="profile"');
    }
    expect(seen).toEqual([]);
  });

  it("passes on who signed in, and never the token", async () => {
    const value = token();
    expect((await handle(post(value), backend, signIn)).status).toBe(200);
    expect(seen).toEqual([{ person: { userId: "user_1", clientId: CLAUDE } }]);
    // Selestial's own access tokens still go to the backend, which knows them by hash.
    await handle(post("smcp_abc"), backend, signIn);
    expect(seen[1]).toEqual({ token: "smcp_abc" });
  });

  it("offers no sign-in while it's off", async () => {
    const answer = await handle(post(), backend);
    expect(answer.headers.get("www-authenticate")).toBe('Bearer realm="Selestial", error="invalid_token"');
    for (const name of ["MCP_SERVER", "MCP_SIGN_IN"]) {
      process.env[name] = "";
      expect(assistantSignInOn()).toBe(false);
      process.env[name] = "on";
    }
    expect(assistantSignInOn()).toBe(true);
  });

  it("describes itself at the address its 401 names", () => {
    expect(mcpResource()).toBe(RESOURCE);
    expect(resourceMetadata(RESOURCE, signInOrigin()!)).toEqual({ resource: RESOURCE, authorization_servers: [`https://${HOST}`], scopes_supported: ["profile"], bearer_methods_supported: ["header"], resource_name: "Selestial" });
  });
});

describe("coming back from our own sign-in page", () => {
  const request = new URLSearchParams({ response_type: "code", client_id: CLAUDE, redirect_uri: "https://claude.ai/api/mcp/auth_callback", scope: "profile", state: "s".repeat(300), code_challenge: "c".repeat(43), code_challenge_method: "S256", resource: RESOURCE });

  it("keeps the request through sign-in and hands it back to the sign-in service unchanged", () => {
    const waiting = assistantRequestIn(`https://${HOST}/oauth/authorize-with-immediate-redirect?${request}`)!;
    const next = continuePath(waiting);
    expect(next.length).toBeGreaterThan(512);
    expect(safeNext(next)).toBe(next);
    const login = new URL(withNext(AUTH.login, next), "https://app.selestial.test");
    const back = new URL(safeNext(login.searchParams.get("next"))!, "https://app.selestial.test");
    const url = new URL(authorizeUrl(back.searchParams)!);
    expect(url.origin + url.pathname).toBe(`https://${HOST}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual(Object.fromEntries(request));
  });

  it("also takes the request from the address of our approval page, and still goes only to the sign-in service", () => {
    for (const origin of ["https://app.selestial.test", "https://evil.example"]) {
      const waiting = assistantRequestIn(`${origin}/connect-assistant?__clerk_db_jwt=dvb_secret&${request}`)!;
      expect(continuePath(waiting)).not.toMatch(/dvb_secret|evil/);
      expect(new URL(authorizeUrl(waiting)!).origin).toBe(`https://${HOST}`);
    }
  });

  it("goes only to our sign-in service, carrying only the request's own fields", () => {
    for (const bad of [`https://evil.example/oauth/authorize?${request}`, `https://${HOST}.evil.example/oauth/authorize?${request}`, `https://${HOST}/v1/client?${request}`, `https://${HOST}/oauth/authorize`, "javascript:alert(1)", "", null]) expect(assistantRequestIn(bad)).toBeNull();
    const url = authorizeUrl(new URLSearchParams([...request, ["redirect_url", "https://evil.example"], ["consented", "true"], ["organization_id", "org_1"]]))!;
    expect(url).not.toMatch(/evil|consented|organization_id/);
    expect(authorizeUrl(new URLSearchParams({ client_id: CLAUDE }))).toBeNull();
    expect(signInOrigin("pk_live_" + btoa("evil.example/path$"))).toBeNull();
    // The long allowance is for that one address: any other "next" keeps its limit.
    expect(safeNext(`/app?x=${"y".repeat(600)}`)).toBeNull();
    expect(safeNext(`/connect-assistant/continue?x=${"y".repeat(5000)}`)).toBeNull();
  });
});
