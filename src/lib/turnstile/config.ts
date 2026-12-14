/**
 * Cloudflare Turnstile on Selestial's own public forms (docs/website/03-cloudflare-rollout.md). Which forms ask for
 * it, in which mode, and whether the settings are complete enough to do so. Pure, with no request and no Next.js:
 * next.config.ts runs it at build time (a build with broken settings fails, so it is never promoted) and the server
 * actions run it again on every submission.
 *
 *   TURNSTILE_MODE                  off (the default) | observe | enforce
 *   TURNSTILE_FORMS                 the forms that take part, by id, comma-separated (empty: none)
 *   NEXT_PUBLIC_TURNSTILE_SITE_KEY  the widget's public site key (built into the page's script)
 *   TURNSTILE_SECRET_KEY            the server's secret, for Siteverify. Server only.
 *   TURNSTILE_HOSTNAMES             optional: the host names a token may have been solved on. Default: the public
 *                                   site's host (NEXT_PUBLIC_SITE_ORIGIN), which is where both forms are served.
 *
 * off      nothing changes: no widget, no script, no Siteverify call. The forms work exactly as before.
 * observe  the widget runs and the server verifies whatever token arrives, and records the outcome, but nothing is
 *          refused for it: a visitor whose check fails or never finishes is still saved.
 * enforce  a submission without a token that Siteverify accepts, for this exact form and host, is refused before
 *          anything is written, sent, scheduled or counted.
 *
 * A mode other than off with settings missing or wrong is "misconfigured". It is never quietly treated as off: the
 * build refuses it (assertTurnstileBuild), and a server that somehow runs with it refuses enforced submissions.
 */
// Relative, not "@/": next.config.ts imports this file at build time.
import { hostMap, hostName } from "../hosts";

/** The form field the browser fills with a fresh token just before it submits. Not Cloudflare's default name, on purpose. */
export const TOKEN_FIELD = "turnstileToken";

export const TURNSTILE_MODES = ["off", "observe", "enforce"] as const;
export type TurnstileMode = (typeof TURNSTILE_MODES)[number];

/**
 * The forms that can take part. The id is also the widget's `action`, which Siteverify returns and the server checks
 * exactly (Cloudflare allows letters, digits, "_" and "-", at most 32 characters).
 *
 *   waitlist      the Expand and Enterprise waitlists (/waitlist/<plan>), src/app/waitlist/actions.ts
 *   early_access  the operations-assessment request, src/app/actions.ts. Its server side is live and protected; no
 *                 page renders its form today (December 14, 2026), so it takes part only if one returns.
 *
 * The other public forms (founding claim, applications, booking, texting sign-up, trust requests) are the second
 * rollout, assessed in the doc above. They are not listed here, so they can't be switched on by a setting alone.
 */
export const TURNSTILE_FORMS = ["waitlist", "early_access"] as const;
export type TurnstileForm = (typeof TURNSTILE_FORMS)[number];

/** Cloudflare's published test keys (developers.cloudflare.com/turnstile/troubleshooting/testing). Never in production. */
export const TEST_SITE_KEYS = ["1x00000000000000000000AA", "2x00000000000000000000AB", "1x00000000000000000000BB", "2x00000000000000000000BB", "3x00000000000000000000FF"] as const;
export const TEST_SECRET_KEYS = ["1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA", "3x0000000000000000000000000000000AA"] as const;

/**
 * A site key's shape. Site keys are short (24 characters today); secrets are longer. Anything 30 characters or more
 * is refused as a site key, so a secret pasted into the public setting never reaches a browser.
 */
const SITE_KEY = /^[0-3]x[0-9A-Za-z_-]{18,26}$/;
const SECRET_KEY = /^[0-3]x[0-9A-Za-z_-]{28,80}$/;
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

type Env = Record<string, string | undefined>;

export type TurnstileConfig = {
  /** What the settings ask for. */
  mode: TurnstileMode;
  /** The forms listed in TURNSTILE_FORMS. */
  forms: readonly TurnstileForm[];
  siteKey: string | null;
  /** Present only on the server. Never logged, never sent anywhere but Siteverify. */
  secret: string | null;
  hostnames: readonly string[];
  /** Cloudflare's test keys: accepted outside production only, where the dummy token is all Siteverify accepts. */
  testKeys: boolean;
  /** Why the settings can't be used as they are. Empty when they can. Names only: never a value. */
  problems: readonly string[];
};

export function isTestSecret(secret: string | null | undefined): boolean {
  return (TEST_SECRET_KEYS as readonly string[]).includes(secret?.trim() ?? "");
}

/** Vercel's production environment: the one place test keys are refused. Previews and local builds may use them. */
const production = (env: Env) => env.VERCEL_ENV?.trim() === "production";

export function turnstileConfig(env: Env): TurnstileConfig {
  const problems: string[] = [];
  const rawMode = env.TURNSTILE_MODE?.trim().toLowerCase() || "off";
  const mode: TurnstileMode = (TURNSTILE_MODES as readonly string[]).includes(rawMode) ? (rawMode as TurnstileMode) : "enforce";
  if (mode !== rawMode) problems.push(`TURNSTILE_MODE is not one of ${TURNSTILE_MODES.join(", ")}.`);

  const listed = (env.TURNSTILE_FORMS ?? "")
    .split(",")
    .map((form) => form.trim())
    .filter(Boolean);
  const unknown = listed.filter((form) => !(TURNSTILE_FORMS as readonly string[]).includes(form));
  if (unknown.length) problems.push(`TURNSTILE_FORMS names forms that can't take part: ${unknown.join(", ")}.`);
  const forms = TURNSTILE_FORMS.filter((form) => listed.includes(form));

  const siteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || null;
  const secret = env.TURNSTILE_SECRET_KEY?.trim() || null;
  if (siteKey && !SITE_KEY.test(siteKey)) problems.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY doesn't look like a site key (a secret must never be put there).");
  if (siteKey && secret && siteKey === secret) problems.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY holds the secret key.");
  if (secret && !SECRET_KEY.test(secret)) problems.push("TURNSTILE_SECRET_KEY doesn't look like a Turnstile secret key.");

  const testKeys = isTestSecret(secret) || (TEST_SITE_KEYS as readonly string[]).includes(siteKey ?? "");
  if (testKeys && production(env)) problems.push("Cloudflare's test keys are set on production.");
  if (testKeys && secret && siteKey && isTestSecret(secret) !== (TEST_SITE_KEYS as readonly string[]).includes(siteKey)) problems.push("One Turnstile key is a test key and the other is not.");

  const named = (env.TURNSTILE_HOSTNAMES ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  const badHosts = named.filter((host) => !HOST.test(host) || host.includes("*"));
  if (badHosts.length) problems.push("TURNSTILE_HOSTNAMES holds something that isn't a plain host name (no wildcards).");
  const publicOrigin = hostMap(env).public;
  const hostnames = named.length ? named.filter((host) => !badHosts.includes(host)) : publicOrigin ? [hostName(publicOrigin)] : [];

  if (mode !== "off") {
    if (!forms.length) problems.push("TURNSTILE_FORMS names no form.");
    if (!siteKey) problems.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set.");
    if (!secret) problems.push("TURNSTILE_SECRET_KEY is not set.");
    if (!testKeys && !hostnames.length) problems.push("No host name to check tokens against: set NEXT_PUBLIC_SITE_ORIGIN or TURNSTILE_HOSTNAMES.");
  }
  return { mode, forms, siteKey, secret, hostnames, testKeys, problems };
}

/** What one form does, given the settings. "misconfigured" is never treated as off. */
export type FormMode = "off" | "observe" | "enforce" | "misconfigured";

export function formMode(config: TurnstileConfig, form: TurnstileForm): FormMode {
  if (config.mode === "off") return "off";
  if (config.problems.length) return "misconfigured";
  if (!config.forms.includes(form)) return "off";
  return config.mode;
}

/**
 * What the page sends the browser for one form: the public site key and the form's action, or null when the form
 * shows no widget. Never the secret. A misconfigured enforced form gets no widget either: the server refuses its
 * submissions, and the visitor is told so.
 */
export type TurnstileWidget = { siteKey: string; action: TurnstileForm; mode: "observe" | "enforce" };

export function widgetFor(config: TurnstileConfig, form: TurnstileForm): TurnstileWidget | null {
  const mode = formMode(config, form);
  if ((mode !== "observe" && mode !== "enforce") || !config.siteKey) return null;
  return { siteKey: config.siteKey, action: form, mode };
}

/**
 * The build-time check (next.config.ts). Throws, naming each problem but never a value, when Turnstile is switched on
 * with settings it can't use, so a broken configuration fails the deployment instead of reaching visitors. With
 * TURNSTILE_MODE off or unset it checks only that no secret sits in the public setting.
 */
export function assertTurnstileBuild(env: Env): void {
  const config = turnstileConfig(env);
  const problems = config.mode === "off" ? config.problems.filter((problem) => problem.startsWith("NEXT_PUBLIC_TURNSTILE_SITE_KEY")) : config.problems;
  if (problems.length) throw new Error(`Turnstile settings can't be used (${config.mode}): ${problems.join(" ")} See docs/website/03-cloudflare-rollout.md.`);
}
