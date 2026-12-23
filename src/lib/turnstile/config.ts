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
 *   TURNSTILE_HOSTNAMES             optional: the host names a token may have been solved on, for the forms on the
 *                                   public site. Default: the public site's host (NEXT_PUBLIC_SITE_ORIGIN).
 *   TURNSTILE_FORM_MODES            optional: a mode of its own for a listed form, "waitlist=enforce,texts=observe".
 *                                   A listed form not named here keeps TURNSTILE_MODE.
 *   TURNSTILE_FORM_HOSTNAMES        optional: host names of its own for a form, "texts=link.selestial.io". Several are
 *                                   separated by "|". Default: the host the form is served on (FORM_HOST below).
 *
 * TURNSTILE_MODE=off is the one switch that turns every form off, whatever the per-form settings say, so turning
 * Turnstile off never needs more than one change. Per-form modes with no TURNSTILE_MODE at all are refused as ambiguous.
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
import { HOST_ROLES, HOST_SETTINGS, hostMap, hostName, type HostRole } from "../hosts";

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
 *   texts         a company's text sign-up page on the link host (/b/<handle>/texts), src/app/b/actions.ts
 *   founding_claim  the claim on the access host's /founding, src/app/founding/actions.ts. Never the sign-up after it.
 *
 * Applications, booking and the trust requests are not listed, so no setting (and no company) can switch them on.
 */
export const TURNSTILE_FORMS = ["waitlist", "early_access", "texts", "founding_claim"] as const;
export type TurnstileForm = (typeof TURNSTILE_FORMS)[number];

/** The host each form is served on. Its tokens are accepted from there, and never from another role's host. */
export const FORM_HOST: Record<TurnstileForm, HostRole> = { waitlist: "public", early_access: "public", texts: "link", founding_claim: "founding" };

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
  /** What TURNSTILE_MODE asks for: the mode of every listed form without one of its own. */
  mode: TurnstileMode;
  /** Each form's own mode, once the lists and overrides are applied. A form that isn't listed is off. */
  modes: Readonly<Record<TurnstileForm, TurnstileMode>>;
  /** The forms listed in TURNSTILE_FORMS. */
  forms: readonly TurnstileForm[];
  siteKey: string | null;
  /** Present only on the server. Never logged, never sent anywhere but Siteverify. */
  secret: string | null;
  /** The public site's forms' host names. */
  hostnames: readonly string[];
  /** The host names each form's tokens may have been solved on. */
  formHostnames: Readonly<Record<TurnstileForm, readonly string[]>>;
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

/** A name from a setting, as an error may repeat it: only if it looks like a form's name, never a key pasted by mistake. */
const printable = (name: string) => (/^[a-z][a-z_]{0,31}$/.test(name) ? name : "(not a form name)");
const isForm = (value: string): value is TurnstileForm => (TURNSTILE_FORMS as readonly string[]).includes(value);

/** "form=value,form=value" as a map. A malformed entry, an unknown form or a form named twice is a problem, never a guess. */
function perForm(name: string, value: string | undefined, problems: string[]): Map<TurnstileForm, string> {
  const out = new Map<TurnstileForm, string>();
  for (const entry of (value ?? "").split(",").map((part) => part.trim()).filter(Boolean)) {
    const [form, setting, ...rest] = entry.split("=").map((part) => part.trim());
    if (!form || !setting || rest.length) problems.push(`${name} holds an entry that isn't form=value.`);
    else if (!isForm(form)) problems.push(`${name} names a form that can't take part: ${printable(form)}.`);
    else if (out.has(form)) problems.push(`${name} names ${form} more than once.`);
    else out.set(form, setting.toLowerCase());
  }
  return out;
}

/** Hosts no production token may come from: a preview, or somebody's own machine. */
const notProduction = (host: string) => /(^|\.)(vercel\.app|localhost|local|test)$/.test(host) || /^\d+(\.\d+){3}$/.test(host);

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
  if (unknown.length) problems.push(`TURNSTILE_FORMS names forms that can't take part: ${unknown.map(printable).join(", ")}.`);
  const forms = TURNSTILE_FORMS.filter((form) => listed.includes(form));

  const ownModes = perForm("TURNSTILE_FORM_MODES", env.TURNSTILE_FORM_MODES, problems);
  if (ownModes.size && !env.TURNSTILE_MODE?.trim()) problems.push("TURNSTILE_FORM_MODES is set but TURNSTILE_MODE is not.");
  const modes = Object.fromEntries(TURNSTILE_FORMS.map((form) => [form, "off"])) as Record<TurnstileForm, TurnstileMode>;
  for (const form of forms) modes[form] = mode;
  for (const [form, wanted] of ownModes) {
    if (!(TURNSTILE_MODES as readonly string[]).includes(wanted)) problems.push(`TURNSTILE_FORM_MODES gives ${form} a mode that is not one of ${TURNSTILE_MODES.join(", ")}.`);
    // Kept strict: TURNSTILE_FORMS stays the one list of what takes part.
    else if (wanted !== "off" && !forms.includes(form)) problems.push(`TURNSTILE_FORM_MODES names ${form}, which TURNSTILE_FORMS doesn't list.`);
    else modes[form] = wanted as TurnstileMode;
  }
  if (mode === "off") for (const form of TURNSTILE_FORMS) modes[form] = "off";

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
  const origins = hostMap(env);
  const roleHost = (role: HostRole) => (origins[role] ? [hostName(origins[role])] : []);
  const hostnames = named.length ? named.filter((host) => !badHosts.includes(host)) : roleHost("public");
  const ownHosts = perForm("TURNSTILE_FORM_HOSTNAMES", env.TURNSTILE_FORM_HOSTNAMES, problems);
  const formHostnames = {} as Record<TurnstileForm, readonly string[]>;
  for (const form of TURNSTILE_FORMS) {
    const role = FORM_HOST[form];
    const own = ownHosts.get(form)?.split("|").map((host) => host.trim());
    if (!own) {
      formHostnames[form] = role === "public" ? hostnames : roleHost(role);
      continue;
    }
    if (own.some((host) => !HOST.test(host))) problems.push(`TURNSTILE_FORM_HOSTNAMES gives ${form} something that isn't a plain host name (no wildcards).`);
    const foreign = HOST_ROLES.find((other) => other !== role && roleHost(other).some((host) => own.includes(host) && !roleHost(role).includes(host)));
    if (foreign) problems.push(`TURNSTILE_FORM_HOSTNAMES gives ${form} the ${foreign} host, which doesn't serve it.`);
    formHostnames[form] = own.filter((host) => HOST.test(host));
  }
  const active = TURNSTILE_FORMS.filter((form) => modes[form] !== "off");

  if (mode !== "off") {
    if (!forms.length) problems.push("TURNSTILE_FORMS names no form.");
    if (!siteKey) problems.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set.");
    if (!secret) problems.push("TURNSTILE_SECRET_KEY is not set.");
    for (const form of testKeys ? [] : active) if (!formHostnames[form].length) problems.push(`No host name to check ${form} tokens against: set ${HOST_SETTINGS[FORM_HOST[form]]} or ${FORM_HOST[form] === "public" ? "TURNSTILE_HOSTNAMES" : "TURNSTILE_FORM_HOSTNAMES"}.`);
    if (production(env) && active.some((form) => formHostnames[form].some(notProduction))) problems.push("A preview or local host name is accepted on production.");
  }
  return { mode, modes, forms, siteKey, secret, hostnames, formHostnames, testKeys, problems };
}

/** What one form does, given the settings. "misconfigured" is never treated as off. */
export type FormMode = "off" | "observe" | "enforce" | "misconfigured";

export function formMode(config: TurnstileConfig, form: TurnstileForm): FormMode {
  if (config.mode === "off") return "off";
  if (config.problems.length) return "misconfigured";
  return config.modes[form];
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
