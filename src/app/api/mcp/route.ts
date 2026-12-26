import { ConvexHttpClient } from "convex/browser";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { handle, type Backend, type SignIn } from "@/lib/mcp/server";
import { assistantSignInOn, mcpResource, metadataUrl, SIGN_IN_SCOPES, verifySignIn } from "@/lib/mcp/sign-in";

import { api } from "../../../../convex/_generated/api";

/**
 * Selestial's MCP endpoint (agent autonomy brief, workstream 8): a separate, opt-in resource for outside assistants,
 * apart from the invite-only v1 API. Off unless MCP_SERVER=on. An access token made in Settings goes only to Selestial's
 * own backend; a sign-in token is verified here and only who it names goes on. The backend then checks the company, the
 * person and the scope on every call. Neither token is passed to anyone else.
 */
export const dynamic = "force-dynamic";

function backend(): Backend | null {
  // Never the live backend from a preview (src/lib/app/server-backend.ts).
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return null;
  const client = new ConvexHttpClient(url);
  const audience = mcpResource();
  return {
    check: (caller) => client.mutation(api.mcpAccess.check, { ...caller, audience, secret }),
    objectiveProgress: (caller) => client.mutation(api.mcpAccess.objectiveProgress, { ...caller, audience, secret }),
    serviceCapacity: (caller, days) => client.mutation(api.mcpAccess.serviceCapacity, { ...caller, audience, days, secret }),
    draftObjective: async (caller, input) => {
      const r = await client.mutation(api.mcpAccess.draftObjective, { ...caller, audience, request: input.request as never, requestKey: input.requestKey, secret });
      return r.ok ? { ok: true as const, objectiveId: String(r.objectiveId), reviewPath: r.reviewPath, started: false as const, duplicate: r.duplicate } : r;
    },
  };
}

/** Null while assistants can't sign in: then only access tokens made in Settings work. */
function signIn(): SignIn | null {
  if (!assistantSignInOn()) return null;
  const resource = mcpResource();
  return { metadataUrl: metadataUrl(resource), scopes: SIGN_IN_SCOPES, verify: (token) => verifySignIn(token, resource) };
}

async function serve(request: Request): Promise<Response> {
  if (process.env.MCP_SERVER?.trim().toLowerCase() !== "on") return new Response("Not found.", { status: 404 });
  const b = backend();
  if (!b) return new Response("Not configured.", { status: 503 });
  return handle(request, b, signIn());
}

export const POST = serve;
export const GET = serve;
export const DELETE = serve;
