import { ConvexHttpClient } from "convex/browser";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { handle, type Backend } from "@/lib/mcp/server";

import { api } from "../../../../convex/_generated/api";

/**
 * Selestial's MCP endpoint (agent autonomy brief, workstream 8): a separate, opt-in resource for outside assistants,
 * apart from the invite-only v1 API. Off unless MCP_SERVER=on. The bearer token goes only to Selestial's own backend,
 * which checks it, its audience, its person and its scope on every call; it is never passed to anyone else.
 */
export const dynamic = "force-dynamic";

function resource(): string {
  const explicit = process.env.MCP_RESOURCE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const origin = (process.env.APP_ORIGIN?.trim() || process.env.SITE_ORIGIN?.trim() || "https://app.selestial.io").replace(/\/+$/, "");
  return `${origin}/api/mcp`;
}

function backend(): Backend | null {
  // Never the live backend from a preview (src/lib/app/server-backend.ts).
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return null;
  const client = new ConvexHttpClient(url);
  const audience = resource();
  return {
    check: (token) => client.mutation(api.mcpAccess.check, { token, audience, secret }),
    objectiveProgress: (token) => client.mutation(api.mcpAccess.objectiveProgress, { token, audience, secret }),
    serviceCapacity: (token, days) => client.mutation(api.mcpAccess.serviceCapacity, { token, audience, days, secret }),
    draftObjective: async (token, input) => {
      const r = await client.mutation(api.mcpAccess.draftObjective, { token, audience, request: input.request as never, requestKey: input.requestKey, secret });
      return r.ok ? { ok: true as const, objectiveId: String(r.objectiveId), reviewPath: r.reviewPath, started: false as const, duplicate: r.duplicate } : { ok: false as const, status: r.status, why: r.why };
    },
  };
}

async function serve(request: Request): Promise<Response> {
  if (process.env.MCP_SERVER?.trim().toLowerCase() !== "on") return new Response("Not found.", { status: 404 });
  const b = backend();
  if (!b) return new Response("Not configured.", { status: 503 });
  return handle(request, b, resource());
}

export const POST = serve;
export const GET = serve;
export const DELETE = serve;
