/**
 * @vitest-environment edge-runtime
 *
 * Workstream 8 acceptance: MCP in both directions over a real local Streamable HTTP transport (@modelcontextprotocol/sdk
 * 1.32.2, protocol per modelcontextprotocol.io as read 2026-12-19). These are protocol tests with test credentials; they
 * say nothing about interoperability with Grok Bot or any other live assistant.
 *
 * Inbound (an assistant using Selestial): it reads its own company's objectives, submits one draft it can't start, can't
 * see another company, is refused with a token for another audience, a v1-style key, or after revocation.
 * Outbound (Selestial using an approved tool): a reviewed lookup returns evidence with when it was fetched; a changed
 * remote schema is held for review; a destination outside the allowlist is refused.
 */
import { createServer as createHttp, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { company, start, type T } from "../../../tests/harness";
import { api } from "../../../convex/_generated/api";
import { callReviewed, destinationProblem, discover, reviewState } from "./outbound";
import { handle, type Backend } from "./server";

/**
 * The repository's network guard refuses every request in tests. These tests stub fetch with one that reaches only
 * 127.0.0.1 (the local servers below) and refuses anything else, so nothing can leave the machine.
 */
const loopbackFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = input instanceof Request ? input : new Request(input, init);
  const url = new URL(req.url);
  if (url.hostname !== "127.0.0.1") throw new Error(`Only loopback requests are allowed in this test: ${req.url}`);
  const body = req.body ? Buffer.from(await req.arrayBuffer()) : undefined;
  return new Promise<Response>((resolve, reject) => {
    const out = httpRequest({ host: "127.0.0.1", port: url.port, path: `${url.pathname}${url.search}`, method: req.method, headers: Object.fromEntries(req.headers.entries()) }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") headers.set(k, v);
        const status = res.statusCode ?? 500;
        resolve(new Response(status === 204 || status === 304 ? null : Buffer.concat(chunks), { status, headers }));
      });
    });
    out.on("error", reject);
    if (body) out.write(body);
    out.end();
  });
}) as typeof fetch;

/** The web server's secret for serverMutation (convex/lib/builders.ts); a test value. */
const SECRET = "mcp-test-form-secret-0123456789";

beforeEach(() => {
  vi.stubGlobal("fetch", loopbackFetch);
  process.env.PUBLIC_FORM_SECRET = SECRET;
  process.env.MCP_SERVER = "on";
});

const servers: Server[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const s of servers.splice(0)) {
    s.closeAllConnections?.();
    await new Promise((resolve) => s.close(resolve));
  }
  delete process.env.MCP_RESOURCE_URL;
  delete process.env.PUBLIC_FORM_SECRET;
  delete process.env.MCP_SERVER;
});

/** A company Selestial has opened to assistants, on a plan (convex/lib/mcp/access.ts). */
async function openCompany(t: T, subject: string, name: string) {
  const made = await company(t, subject, name);
  await t.run((ctx) => ctx.db.patch(made.companyId, { plan: "operate", assistants: { open: true } }));
  return made;
}

/** A real HTTP server that turns each request into a web Request for `serve`. */
async function listen(serve: (request: Request) => Promise<Response>): Promise<string> {
  const server = createHttp(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
    const response = await serve(request);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const address = server.address();
  return `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
}

function testBackend(t: T, audience: string): Backend {
  const secret = SECRET;
  return {
    check: (caller) => t.mutation(api.mcpAccess.check, { ...caller, audience, secret }),
    objectiveProgress: (caller) => t.mutation(api.mcpAccess.objectiveProgress, { ...caller, audience, secret }),
    serviceCapacity: (caller, days) => t.mutation(api.mcpAccess.serviceCapacity, { ...caller, audience, days, secret }),
    draftObjective: async (caller, input) => {
      const r = await t.mutation(api.mcpAccess.draftObjective, { ...caller, audience, request: input.request as never, requestKey: input.requestKey, secret });
      return r.ok ? { ok: true as const, objectiveId: String(r.objectiveId), reviewPath: r.reviewPath, started: false as const, duplicate: r.duplicate } : r;
    },
  };
}

async function clientFor(url: string, token: string) {
  const client = new Client({ name: "test-assistant", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}

const textOf = (result: unknown) => ((result as { content: { text: string }[] }).content[0]?.text ?? "");

describe("MCP inbound: an assistant using Selestial", () => {
  it("reads its own objectives, drafts one it can't start, sees no other company, and loses access when revoked", async () => {
    const t = start();
    let base = "";
    const url = await listen((request) => handle(request, testBackend(t, `${base}/api/mcp`)));
    base = url;
    const resource = `${url}/api/mcp`;
    process.env.MCP_RESOURCE_URL = resource;
    const a = await openCompany(t, "owner-mcp-a", "Alpha Cleaning");
    const b = await openCompany(t, "owner-mcp-b", "Bravo Cleaning");
    const { token } = await a.as.mutation(api.mcpAccess.createToken, { companyId: a.companyId, name: "Test assistant", scopes: ["objectives:read", "capacity:read", "objectives:draft"], days: 7 });
    // Only the web server, holding the form secret, reaches the backend: a valid token with the wrong secret gets nothing.
    await expect(t.mutation(api.mcpAccess.check, { token, audience: resource, secret: "not-the-secret" })).rejects.toThrow();
    // Another company's objective, which must never show up.
    await b.as.mutation(api.objectives.saveDraft, { companyId: b.companyId, request: { kind: "dispatch.coverage", target: 90 }, requestKey: "b-1" });

    const client = await clientFor(resource, token);
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual(["draft_objective", "objective_progress", "service_capacity"]);
    const draft = JSON.parse(textOf(await client.callTool({ name: "draft_objective", arguments: { request: { kind: "dispatch.coverage", target: 95, leadHours: 24 }, requestKey: "assistant-1" } })));
    expect(draft).toMatchObject({ started: false, reviewPath: expect.stringMatching(/^\/app\/objectives\//) });
    const progress = JSON.parse(textOf(await client.callTool({ name: "objective_progress", arguments: {} })));
    expect(progress.objectives).toHaveLength(1);
    expect(progress.objectives[0]).toMatchObject({ id: draft.objectiveId, state: "draft" });
    // Nothing the assistant can do starts it: the draft is still a draft.
    const saved = await t.run(async (ctx) => (await ctx.db.get(draft.objectiveId))!);
    expect((saved as { state: string }).state).toBe("draft");
    const capacity = JSON.parse(textOf(await client.callTool({ name: "service_capacity", arguments: { days: 3 } })));
    expect(capacity.days).toHaveLength(3);
    // Each call is logged with operation and status only.
    const calls = await t.run((ctx) => ctx.db.query("mcpCalls").collect());
    expect(calls.map((c) => c.operation).sort()).toEqual(["draft_objective", "objective_progress", "service_capacity"]);
    expect(JSON.stringify(calls)).not.toMatch(/dispatch\.coverage|target/);
    await client.close();

    // Revoked: the next request is refused at the door.
    const tokenId = (await t.run((ctx) => ctx.db.query("mcpTokens").collect()))[0]._id;
    await a.as.mutation(api.mcpAccess.revokeToken, { companyId: a.companyId, tokenId });
    const after = await fetch(resource, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
    expect(after.status).toBe(401);
    // It names no sign-in address until one is served: a client that went looking would find nothing there.
    expect(after.headers.get("www-authenticate")).toBe('Bearer realm="Selestial", error="invalid_token"');
  }, 30_000);

  it("refuses a token for another audience, a v1-style key, no token, and a scope it wasn't given", async () => {
    const t = start();
    let base = "";
    const url = await listen((request) => handle(request, testBackend(t, `${base}/api/mcp`)));
    base = url;
    const a = await openCompany(t, "owner-mcp-c", "Charlie Cleaning");
    process.env.MCP_RESOURCE_URL = "https://elsewhere.example/api/mcp";
    const { token: foreign } = await a.as.mutation(api.mcpAccess.createToken, { companyId: a.companyId, name: "Other server", scopes: ["objectives:read"], days: 7 });
    process.env.MCP_RESOURCE_URL = `${url}/api/mcp`;
    const post = (token?: string) => fetch(`${url}/api/mcp`, { method: "POST", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
    expect((await post(foreign)).status).toBe(401);
    expect((await post("sk_live_v1_api_key_not_mcp")).status).toBe(401);
    expect((await post()).status).toBe(401);
    const { token: readOnly } = await a.as.mutation(api.mcpAccess.createToken, { companyId: a.companyId, name: "Read only", scopes: ["objectives:read"], days: 7 });
    const client = await clientFor(`${url}/api/mcp`, readOnly);
    const refused = await client.callTool({ name: "draft_objective", arguments: { request: { kind: "dispatch.coverage", target: 95 }, requestKey: "x" } });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/wasn't given that access/);
    expect(await t.run((ctx) => ctx.db.query("objectives").collect())).toHaveLength(0);
    await client.close();
  }, 30_000);
});

describe("MCP refusals over HTTP", () => {
  it("answers 429 with how long to wait, and 403 when the company is stopped, before any protocol work", async () => {
    const t = start();
    let base = "";
    const url = await listen((request) => handle(request, testBackend(t, `${base}/api/mcp`)));
    base = url;
    process.env.MCP_RESOURCE_URL = `${url}/api/mcp`;
    const a = await openCompany(t, "owner-mcp-d", "Delta Cleaning");
    const { token, tokenId } = await a.as.mutation(api.mcpAccess.createToken, { companyId: a.companyId, name: "Busy", scopes: ["objectives:read"], days: 7 });
    const list = () => fetch(`${url}/api/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
    expect((await list()).status).toBe(200);
    await t.run(async (ctx) => {
      const row = await ctx.db.query("rateLimits").withIndex("by_key", (q) => q.eq("key", `mcp:token:${tokenId}`)).unique();
      await ctx.db.patch(row!._id, { count: 60 });
    });
    const limited = await list();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(limited.headers.get("cache-control")).toBe("no-store");
    await a.as.mutation(api.mcpAccess.setStopped, { companyId: a.companyId, stopped: true });
    const stopped = await list();
    expect(stopped.status).toBe(403);
    expect(await stopped.json()).toMatchObject({ error: "access_denied", error_description: expect.stringMatching(/Owner has stopped/) });
  }, 30_000);
});

describe("MCP outbound: Selestial using an approved tool", () => {
  async function referenceServer(schema: "v1" | "v2"): Promise<string> {
    return listen(async (request) => {
      const server = new McpServer({ name: "reference-directory", version: "1.0.0" });
      server.registerTool(
        "lookup_service_area",
        { description: "Whether a ZIP code is in the reference service area.", inputSchema: schema === "v1" ? { zip: z.string().max(10) } : { zip: z.string().max(10), radiusMiles: z.number() } },
        async ({ zip }: { zip: string }) => ({ content: [{ type: "text" as const, text: JSON.stringify({ zip, served: zip.startsWith("212"), source: "reference-directory", asOf: "2026-12-19" }) }] }),
      );
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await server.connect(transport);
      return transport.handleRequest(request);
    });
  }

  it("calls a reviewed tool for evidence, and holds it when its schema changes", async () => {
    const v1 = await referenceServer("v1");
    const conn = { endpoint: `${v1}/mcp`, allowedHosts: [], allowLoopback: true, reviewed: [] as { name: string; hash: string; mappedTo: "service_area_lookup" }[] };
    const found = await discover(conn);
    if (!found.ok) throw new Error(found.why);
    expect(reviewState(found.tools, [])).toMatchObject({ unreviewed: ["lookup_service_area"] });
    // Unreviewed: refused.
    expect(await callReviewed(conn, "lookup_service_area", { zip: "21201" })).toMatchObject({ ok: false });
    conn.reviewed = [{ name: "lookup_service_area", hash: found.tools[0].hash, mappedTo: "service_area_lookup" }];
    const ok = await callReviewed(conn, "lookup_service_area", { zip: "21201" });
    expect(ok).toMatchObject({ ok: true, evidence: { tool: "lookup_service_area", mappedTo: "service_area_lookup", truncated: false } });
    if (ok.ok) expect(JSON.parse(ok.evidence.text)).toMatchObject({ served: true, asOf: "2026-12-19" });
    // Input outside the reviewed schema is refused before any call.
    expect(await callReviewed(conn, "lookup_service_area", { zip: "21201", extra: 1 })).toMatchObject({ ok: false, why: expect.stringMatching(/isn't part of the reviewed tool/) });
    // The same tool, changed upstream: held for review, not called.
    const v2 = await referenceServer("v2");
    const held = await callReviewed({ ...conn, endpoint: `${v2}/mcp` }, "lookup_service_area", { zip: "21201" });
    expect(held).toMatchObject({ ok: false, held: true });
  }, 30_000);

  it("refuses destinations outside the allowlist", () => {
    expect(destinationProblem("http://directory.example/mcp", ["directory.example"])).toMatch(/https/);
    expect(destinationProblem("https://10.0.0.5/mcp", ["10.0.0.5"])).toMatch(/Private/);
    expect(destinationProblem("https://other.example/mcp", ["directory.example"])).toMatch(/isn't an approved destination/);
    expect(destinationProblem("http://127.0.0.1:9/mcp", [])).toMatch(/Local addresses/);
    expect(destinationProblem("https://directory.example/mcp", ["directory.example"])).toBeNull();
  });
});
