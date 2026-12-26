/**
 * Assistants that connect by signing in: which sign-in service issues their tokens, and checking one. The token must be an
 * OAuth access token from our own sign-in service, in date, and issued for exactly this server (its audience): Clerk warns
 * that without that last check any token it ever issued for any purpose would pass. What the person may do is not in the
 * token; the backend decides it from Selestial's own connection record on every call (convex/lib/mcp/access.ts).
 */
import { createClerkClient } from "@clerk/nextjs/server";

import { clerkPublishableKey } from "@/lib/app/config";

import { signInOrigin } from "./sign-in-request";

/** Its own switch, off until the sign-in service is set up for assistants (docs/mcp/00-architecture.md). */
export function assistantSignInOn(env: Record<string, string | undefined> = process.env): boolean {
  const on = (value: string | undefined) => value?.trim().toLowerCase() === "on";
  return on(env.MCP_SERVER) && on(env.MCP_SIGN_IN) && signInOrigin() !== null;
}

/** The least the sign-in service lets a client ask for. Selestial reads only who the person is. */
export const SIGN_IN_SCOPES = ["profile"] as const;

/** This server's address, exactly as tokens name it. */
export function mcpResource(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.MCP_RESOURCE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  return `${(env.APP_ORIGIN?.trim() || env.SITE_ORIGIN?.trim() || "https://app.selestial.io").replace(/\/+$/, "")}/api/mcp`;
}

/** Where a client learns how to sign in (RFC 9728): the well-known name, then the server's own path. */
export function metadataUrl(resource: string): string {
  const url = new URL(resource);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname}`;
}

export function resourceMetadata(resource: string, issuer: string) {
  return { resource, authorization_servers: [issuer], scopes_supported: [...SIGN_IN_SCOPES], bearer_methods_supported: ["header"], resource_name: "Selestial" };
}

export type Person = { userId: string; clientId: string };

/** The person and assistant this token names, or null when it isn't a good token for this server. */
export async function verifySignIn(token: string, resource: string): Promise<Person | null> {
  const publishableKey = clerkPublishableKey();
  if (!publishableKey) return null;
  const clerk = createClerkClient({ publishableKey, secretKey: process.env.CLERK_SECRET_KEY, jwtKey: process.env.CLERK_JWT_KEY, telemetry: { disabled: true } });
  try {
    // Only the bearer token is looked at: no cookie or other header of the request takes part.
    const state = await clerk.authenticateRequest(new Request(resource, { headers: { authorization: `Bearer ${token}` } }), { acceptsToken: "oauth_token", audience: resource });
    if (!state.isAuthenticated) return null;
    const { userId, clientId } = state.toAuth();
    return userId && clientId ? { userId, clientId } : null;
  } catch {
    return null;
  }
}
