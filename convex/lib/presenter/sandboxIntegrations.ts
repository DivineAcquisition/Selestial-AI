/**
 * The sandbox's integration controls (docs/environments/02-sandbox.md). On the sandbox every outside service is off
 * until a Founder deliberately turns its host on: the backend's fetch refuses any host that is not listed in
 * SANDBOX_ALLOWED_HOSTS (exact host names, set on the sandbox backend in the Convex dashboard, never copied from
 * production). Model hosts are the one exception, and they have their own switch and budget (sandboxAi.ts).
 *
 * Billing is simulated on the sandbox (the demo's stateless stand-in for Autumn, demoAutumn.ts) unless Autumn's host
 * is listed, and then only with an Autumn test key: lib/billing/autumn.ts never uses a live key off production.
 * Texts and email stay under the non-production rules too (lib/environment.ts: only to TEST_RECIPIENTS).
 *
 * This file imports nothing from identity.ts, which imports it for the firewall.
 */
import { modelHostOf } from "./sandboxAi";

type Env = Record<string, string | undefined>;

export const SANDBOX_NO_NETWORK =
  "Refused: on the sandbox an outside service is off until a Founder lists its host in SANDBOX_ALLOWED_HOSTS on the sandbox backend (docs/environments/02-sandbox.md).";

const HOST = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** The exact hosts a Founder turned on. A wildcard, a scheme, a path or a port is not a host and is ignored. */
export function sandboxAllowedHosts(env: Env = process.env): string[] {
  return [
    ...new Set(
      (env.SANDBOX_ALLOWED_HOSTS ?? "")
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter((item) => HOST.test(item)),
    ),
  ];
}

export function hostOfRequest(input: Parameters<typeof fetch>[0]): string | null {
  try {
    const url = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL(input.url);
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The published keys of the sign-in service this backend already trusts (convex/auth.config.ts), and nothing else there.
 * Without them no one could confirm a sign-in on the sandbox (convex/signInFactors.ts). They are public, and reading them
 * sends nothing.
 */
function ownSignInKeys(input: Parameters<typeof fetch>[0], env: Env): boolean {
  const issuer = env.CLERK_JWT_ISSUER_DOMAIN?.trim().replace(/\/+$/, "");
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.method === "GET" ? input.url : null;
  return Boolean(issuer?.startsWith("https://") && url === `${issuer}/.well-known/jwks.json`);
}

/** Whether a request may leave the sandbox: a listed host. Model hosts are decided by the live-AI switch instead. */
export function sandboxMayReach(input: Parameters<typeof fetch>[0], env: Env = process.env): boolean {
  const host = hostOfRequest(input);
  if (!host) return false;
  if (ownSignInKeys(input, env)) return true;
  return sandboxAllowedHosts(env).includes(host);
}

/** The integrations the health panel reports on, with the hosts each one needs. Not a list of what is connected. */
export const INTEGRATIONS: readonly { key: string; label: string; hosts: readonly string[] }[] = [
  { key: "texting", label: "Texting (Telnyx)", hosts: ["api.telnyx.com"] },
  { key: "quo", label: "Quo phone system", hosts: ["api.quo.com"] },
  { key: "email", label: "Email (Resend)", hosts: ["api.resend.com"] },
  { key: "billing", label: "Billing (Autumn test environment)", hosts: ["api.useautumn.com"] },
  { key: "stripe", label: "Stripe", hosts: ["api.stripe.com"] },
  { key: "stripe_sign_in", label: "Stripe sign-in (a company's own account)", hosts: ["connect.stripe.com"] },
  { key: "google", label: "Google (Calendar, Gmail, Sheets, Ads)", hosts: ["oauth2.googleapis.com", "www.googleapis.com", "gmail.googleapis.com", "sheets.googleapis.com", "googleads.googleapis.com", "routes.googleapis.com"] },
  { key: "meta", label: "Meta (ads and conversions)", hosts: ["graph.facebook.com"] },
  { key: "highlevel", label: "HighLevel", hosts: ["services.leadconnectorhq.com"] },
  { key: "jobber", label: "Jobber", hosts: ["api.getjobber.com"] },
  { key: "housecall_pro", label: "Housecall Pro", hosts: ["api.housecallpro.com"] },
  { key: "quickbooks", label: "QuickBooks", hosts: ["oauth.platform.intuit.com", "sandbox-quickbooks.api.intuit.com", "quickbooks.api.intuit.com"] },
  { key: "square", label: "Square", hosts: ["connect.squareupsandbox.com", "connect.squareup.com"] },
  { key: "iclosed", label: "iClosed", hosts: ["public.api.iclosed.io"] },
  { key: "geocoder", label: "Address lookup (US Census)", hosts: ["geocoding.geo.census.gov"] },
];

export type IntegrationState = { key: string; label: string; state: "off" | "on" | "partly"; hostsOn: string[]; hostsOff: string[] };

/** Each integration, on or off on the sandbox, from SANDBOX_ALLOWED_HOSTS alone. "On" means reachable, not tested. */
export function sandboxIntegrationStates(env: Env = process.env): { integrations: IntegrationState[]; otherHosts: string[] } {
  const allowed = new Set(sandboxAllowedHosts(env));
  const known = new Set(INTEGRATIONS.flatMap((row) => row.hosts));
  const integrations = INTEGRATIONS.map((row) => {
    const hostsOn = row.hosts.filter((host) => allowed.has(host));
    const hostsOff = row.hosts.filter((host) => !allowed.has(host));
    return { key: row.key, label: row.label, state: hostsOn.length === 0 ? ("off" as const) : hostsOff.length === 0 ? ("on" as const) : ("partly" as const), hostsOn, hostsOff };
  });
  // A model host listed here changes nothing: models go through the live-AI switch and budget.
  return { integrations, otherHosts: [...allowed].filter((host) => !known.has(host) && !modelHostOf(`https://${host}/`)) };
}
