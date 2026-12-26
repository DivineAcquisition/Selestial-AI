import { assistantSignInOn, mcpResource, resourceMetadata } from "@/lib/mcp/sign-in";
import { signInOrigin } from "@/lib/mcp/sign-in-request";

/** How an assistant signs in to Selestial (RFC 9728). Public by design, and not found until assistants can sign in. */
export const dynamic = "force-dynamic";

const HEADERS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "cache-control": "public, max-age=300" };

export function GET(): Response {
  const issuer = signInOrigin();
  if (!assistantSignInOn() || !issuer) return new Response("Not found.", { status: 404 });
  return Response.json(resourceMetadata(mcpResource(), issuer), { headers: HEADERS });
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: HEADERS });
}
