/**
 * An assistant's sign-in request (OAuth), as it passes through Selestial's own pages. The sign-in service starts it, sends
 * a signed-out person to our sign-in page, and shows our approval page; only the request's own fields are ever carried, and
 * only to that service's address, which comes from our publishable key and never from the request.
 */
import { clerkPublishableKey } from "@/lib/app/config";
import { CONNECT_ASSISTANT } from "@/lib/auth/routes";

/** The fields of an authorization request (RFC 6749, 7636, 8707, OpenID Connect). Anything else is dropped. */
const FIELDS = ["response_type", "client_id", "redirect_uri", "scope", "state", "code_challenge", "code_challenge_method", "resource", "nonce", "prompt"] as const;

/** The sign-in service's own address, from the publishable key ("pk_live_" + base64("clerk.example.com$")). */
export function signInOrigin(key: string | null = clerkPublishableKey()): string | null {
  const encoded = /^pk_(?:live|test)_([A-Za-z0-9+/=_-]+)$/.exec(key ?? "")?.[1];
  if (!encoded) return null;
  try {
    const host = atob(encoded).replace(/\$$/, "").toLowerCase();
    return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) ? `https://${host}` : null;
  } catch {
    return null;
  }
}

function fieldsOf(params: URLSearchParams): URLSearchParams {
  const kept = new URLSearchParams();
  for (const field of FIELDS) {
    const value = params.get(field);
    if (value) kept.set(field, value);
  }
  return kept;
}

/**
 * The request inside the address the sign-in service asked to come back to: its own authorize step, or (seen from Clerk's
 * development instance, December 26, 2026) our approval page. Only the request's fields are read from it, never where it
 * points, so whose approval page it names doesn't matter.
 */
export function assistantRequestIn(redirectUrl: string | null | undefined, origin: string | null = signInOrigin()): URLSearchParams | null {
  if (!redirectUrl || !origin || redirectUrl.length > 4096) return null;
  let url: URL;
  try {
    url = new URL(redirectUrl);
  } catch {
    return null;
  }
  const theirs = url.origin === origin && /^\/oauth\/authorize(?:-with-immediate-redirect)?$/.test(url.pathname);
  if (!theirs && !(/^https?:$/.test(url.protocol) && url.pathname === CONNECT_ASSISTANT)) return null;
  const kept = fieldsOf(url.searchParams);
  return kept.has("client_id") ? kept : null;
}

/** Where to go on with a request after signing in: our own address, which sends the person back to the service. */
export function continuePath(params: URLSearchParams): string {
  return `${CONNECT_ASSISTANT}/continue?${fieldsOf(params).toString()}`;
}

/** The service's authorize step for this request, or null when there is no request to go on with. */
export function authorizeUrl(params: URLSearchParams, origin: string | null = signInOrigin()): string | null {
  const kept = fieldsOf(params);
  return origin && kept.has("client_id") && kept.has("redirect_uri") ? `${origin}/oauth/authorize?${kept.toString()}` : null;
}
