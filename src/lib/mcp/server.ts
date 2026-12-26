/**
 * Selestial's MCP surface (agent autonomy brief, workstream 8), on @modelcontextprotocol/sdk 1.32.2 with the
 * Streamable HTTP transport, stateless (one server and transport per request, JSON responses).
 *
 * Three tools, each checked again by the backend on every call (convex/mcpAccess.ts: token, audience, the person's
 * role, the scope): two reads and one write that only creates a reviewable objective draft. The backend is injected,
 * so the Next.js route uses Convex and the tests use the test backend through the same server.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

export const SERVER_INFO = { name: "selestial", version: "1.0.0" } as const;

/** `retryAfterSeconds` comes with a 429: how long until the limit opens again. */
type Refused = { ok: false; status: 401 | 403 | 429; why: string; retryAfterSeconds?: number };
export type Backend = {
  check(token: string): Promise<{ ok: true; scopes: string[] } | Refused>;
  objectiveProgress(token: string): Promise<{ ok: true; objectives: unknown[]; asOf: number } | Refused>;
  serviceCapacity(token: string, days: number): Promise<{ ok: true; days: unknown[]; cleaners: number; complete: boolean; asOf: number } | Refused>;
  draftObjective(token: string, input: { request: Record<string, unknown>; requestKey: string }): Promise<{ ok: true; objectiveId: string; reviewPath: string; started: false; duplicate: boolean } | Refused>;
};

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
const refusal = (why: string) => ({ content: [{ type: "text" as const, text: why }], isError: true });

/** The request shapes an outside assistant may draft. The backend validates them again, fully. */
const deadline = z.union([z.object({ kind: z.literal("days"), days: z.number().int().min(1).max(366) }), z.object({ kind: z.literal("date"), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })]);
const draftable = z.union([
  z.object({ kind: z.literal("sales.net_recurring"), mode: z.enum(["add", "reach"]), amountCents: z.number().int().positive(), deadline, team: z.boolean().optional(), area: z.string().max(80).optional(), request: z.string().max(400).optional() }),
  z.object({ kind: z.literal("dispatch.coverage"), target: z.number().min(50).max(100), leadHours: z.number().int().min(1).max(168).optional(), request: z.string().max(400).optional() }),
  z.object({ kind: z.literal("research.assessment"), topic: z.string().max(160), location: z.string().max(80), questions: z.array(z.string().max(200)).max(8).optional(), deadline, request: z.string().max(400).optional() }),
]);

export function createServer(backend: Backend, token: string): McpServer {
  const server = new McpServer(SERVER_INFO);
  server.registerTool(
    "objective_progress",
    { title: "Objective progress", description: "Where each of the company's objectives stands: state, health, progress (amounts only for the Owner), blocker and its review link.", annotations: { readOnlyHint: true } },
    async () => {
      const r = await backend.objectiveProgress(token);
      return r.ok ? text({ objectives: r.objectives, asOf: r.asOf }) : refusal(r.why);
    },
  );
  server.registerTool(
    "service_capacity",
    { title: "Service capacity", description: "Open and committed cleaner minutes per day ahead, from the company's schedule.", inputSchema: { days: z.number().int().min(1).max(14) }, annotations: { readOnlyHint: true } },
    async ({ days }) => {
      const r = await backend.serviceCapacity(token, days);
      return r.ok ? text({ days: r.days, cleaners: r.cleaners, complete: r.complete, asOf: r.asOf }) : refusal(r.why);
    },
  );
  server.registerTool(
    "draft_objective",
    { title: "Draft an objective", description: "Save a reviewable objective draft for a person to review in Selestial. It runs nothing and can't be started from here; the answer has the review link.", inputSchema: { request: draftable, requestKey: z.string().min(1).max(60) }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
    async ({ request, requestKey }) => {
      const r = await backend.draftObjective(token, { request: request as Record<string, unknown>, requestKey });
      return r.ok ? text({ objectiveId: r.objectiveId, reviewPath: r.reviewPath, started: false, duplicate: r.duplicate }) : refusal(r.why);
    },
  );
  return server;
}

/** The bearer token, from the Authorization header only (never a query string). */
export function bearerOf(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

const ERROR_CODE = { 401: "invalid_token", 403: "access_denied", 429: "rate_limited" } as const;

/**
 * A refused request. A 401 asks for a bearer token and nothing more: Selestial has no OAuth sign-in for assistants yet,
 * so it names no metadata address (RFC 9728) until one is really served (docs/mcp/ledger.md, phase 3).
 */
export function refusedResponse(refused: { status: 401 | 403 | 429; why: string; retryAfterSeconds?: number }): Response {
  const code = ERROR_CODE[refused.status];
  return new Response(JSON.stringify({ error: code, error_description: refused.why }), {
    status: refused.status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...(refused.status === 401 ? { "www-authenticate": `Bearer realm="Selestial", error="${code}"` } : {}),
      ...(refused.retryAfterSeconds !== undefined ? { "retry-after": String(refused.retryAfterSeconds) } : {}),
    },
  });
}

/** One request, start to finish: token checked first, then the protocol, stateless. */
export async function handle(request: Request, backend: Backend): Promise<Response> {
  const token = bearerOf(request);
  if (!token) return refusedResponse({ status: 401, why: "A bearer token is required." });
  const checked = await backend.check(token);
  if (!checked.ok) return refusedResponse(checked);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = createServer(backend, token);
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    void server.close();
  }
}
