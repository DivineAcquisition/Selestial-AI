/**
 * Selestial calling an approved outside MCP tool (agent autonomy brief, workstream 8), with @modelcontextprotocol/sdk
 * 1.32.2 over Streamable HTTP. Node only: used from actions and the worker, never inside a transaction.
 *
 *  - Destination: https to an approved host only (a loopback address only when explicitly allowed for tests).
 *  - Review: each tool is pinned by a hash of its name, description and input schema. A tool that changes, or a new one,
 *    is held for a person to review before it is called again; remote descriptions and schemas are untrusted data.
 *  - Calls: only a reviewed tool, mapped to one Selestial action; input checked against the reviewed schema; time and
 *    size bounded; the result returned as evidence with when it was fetched.
 *  - Credentials: the connection's own, sent only to its own endpoint. Selestial's tokens are never forwarded.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export type Mapping = "service_area_lookup" | "business_directory_lookup";
export type Discovered = { name: string; description: string; inputSchema: Record<string, unknown>; hash: string };
export type Reviewed = { name: string; hash: string; mappedTo: Mapping };
export type Connection = { endpoint: string; credential?: string; reviewed: Reviewed[]; allowedHosts: string[]; allowLoopback?: boolean };

export const CLIENT_INFO = { name: "selestial-outbound", version: "1.0.0" } as const;
export const CALL_TIMEOUT_MS = 10_000;
export const MAX_RESULT_CHARS = 20_000;

/** Why a destination isn't allowed, or null. Pure. */
export function destinationProblem(endpoint: string, allowedHosts: readonly string[], allowLoopback = false): string | null {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return "The connection's address isn't valid.";
  }
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (loopback) return allowLoopback && url.protocol === "http:" ? null : "Local addresses aren't allowed.";
  if (url.protocol !== "https:") return "Only https connections are allowed.";
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(url.hostname) || url.hostname.endsWith(".internal") || url.hostname.endsWith(".local")) return "Private network addresses aren't allowed.";
  if (!allowedHosts.map((h) => h.toLowerCase()).includes(url.hostname.toLowerCase())) return `${url.hostname} isn't an approved destination.`;
  return null;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}

export async function toolHash(tool: { name: string; description?: string; inputSchema?: unknown }): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stable({ n: tool.name, d: tool.description ?? "", s: tool.inputSchema ?? {} }))));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function connect(conn: Pick<Connection, "endpoint" | "credential">): Promise<Client> {
  const client = new Client(CLIENT_INFO);
  const transport = new StreamableHTTPClientTransport(new URL(conn.endpoint), conn.credential ? { requestInit: { headers: { authorization: `Bearer ${conn.credential}` } } } : undefined);
  await client.connect(transport);
  return client;
}

/** The tools an endpoint offers now, each with its hash, for a person to review. */
export async function discover(conn: Connection): Promise<{ ok: true; tools: Discovered[] } | { ok: false; why: string }> {
  const problem = destinationProblem(conn.endpoint, conn.allowedHosts, conn.allowLoopback);
  if (problem) return { ok: false, why: problem };
  let client: Client | null = null;
  try {
    client = await connect(conn);
    const listed = await client.listTools(undefined, { timeout: CALL_TIMEOUT_MS });
    const tools: Discovered[] = [];
    for (const t of listed.tools.slice(0, 50)) tools.push({ name: t.name, description: (t.description ?? "").slice(0, 1000), inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>, hash: await toolHash(t) });
    return { ok: true, tools };
  } catch {
    // The remote server's own error text is never shown: it is untrusted and may echo request details.
    return { ok: false, why: "The connection couldn't be read. Check the address and that the server is reachable, then try again." };
  } finally {
    await client?.close().catch(() => undefined);
  }
}

/** Which reviewed tools still match, which changed (held), and which are new (unreviewed). Pure. */
export function reviewState(found: readonly Discovered[], reviewed: readonly Reviewed[]): { current: string[]; held: string[]; unreviewed: string[]; missing: string[] } {
  const byName = new Map(found.map((t) => [t.name, t]));
  const current: string[] = [];
  const held: string[] = [];
  for (const r of reviewed) {
    const now = byName.get(r.name);
    if (now && now.hash === r.hash) current.push(r.name);
    else if (now) held.push(r.name);
  }
  return { current, held, unreviewed: found.filter((t) => !reviewed.some((r) => r.name === t.name)).map((t) => t.name), missing: reviewed.filter((r) => !byName.has(r.name)).map((r) => r.name) };
}

/** Checks input against the reviewed schema's simple shape (types, required, lengths). Pure. */
export function inputProblem(schema: Record<string, unknown>, input: Record<string, unknown>): string | null {
  const properties = (schema.properties ?? {}) as Record<string, { type?: string; maxLength?: number }>;
  for (const key of (schema.required ?? []) as string[]) if (!(key in input)) return `${key} is required.`;
  for (const [key, value] of Object.entries(input)) {
    const def = properties[key];
    if (!def) return `${key} isn't part of the reviewed tool.`;
    if (def.type === "string" && (typeof value !== "string" || (def.maxLength !== undefined && value.length > def.maxLength))) return `${key} must be text${def.maxLength ? ` of at most ${def.maxLength} characters` : ""}.`;
    if ((def.type === "number" || def.type === "integer") && (typeof value !== "number" || (def.type === "integer" && !Number.isInteger(value)))) return `${key} must be a number.`;
    if (def.type === "boolean" && typeof value !== "boolean") return `${key} must be true or false.`;
  }
  return null;
}

export type Evidence = { tool: string; mappedTo: Mapping; text: string; truncated: boolean; fetchedAt: number; endpointHost: string };

/** Calls one reviewed tool after confirming it hasn't changed since review. Never a held or unreviewed one. */
export async function callReviewed(conn: Connection, name: string, input: Record<string, unknown>): Promise<{ ok: true; evidence: Evidence } | { ok: false; why: string; held?: true }> {
  const reviewed = conn.reviewed.find((r) => r.name === name);
  if (!reviewed) return { ok: false, why: "That tool hasn't been reviewed for this connection." };
  const found = await discover(conn);
  if (!found.ok) return found;
  const tool = found.tools.find((t) => t.name === name);
  if (!tool) return { ok: false, why: "The connection no longer offers that tool." };
  if (tool.hash !== reviewed.hash) return { ok: false, held: true, why: "The tool changed since it was reviewed, so it's held until a person reviews it again." };
  const problem = inputProblem(tool.inputSchema, input);
  if (problem) return { ok: false, why: problem };
  let client: Client | null = null;
  try {
    client = await connect(conn);
    const result = await client.callTool({ name, arguments: input }, undefined, { timeout: CALL_TIMEOUT_MS });
    const parts = Array.isArray(result.content) ? (result.content as { type: string; text?: string }[]) : [];
    const text = parts.filter((p) => p.type === "text" && typeof p.text === "string").map((p) => p.text!).join("\n");
    if (result.isError) return { ok: false, why: `The tool answered with an error: ${text.slice(0, 200)}` };
    return { ok: true, evidence: { tool: name, mappedTo: reviewed.mappedTo, text: text.slice(0, MAX_RESULT_CHARS), truncated: text.length > MAX_RESULT_CHARS, fetchedAt: Date.now(), endpointHost: new URL(conn.endpoint).host } };
  } catch {
    return { ok: false, why: "The call didn't finish. Nothing was recorded; try again later." };
  } finally {
    await client?.close().catch(() => undefined);
  }
}
