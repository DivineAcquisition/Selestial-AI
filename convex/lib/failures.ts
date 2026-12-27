/**
 * One vocabulary for what went wrong, shared by the browser and the server (docs/reliability/04-errors.md).
 *
 * A failure is described by its kind, never by its words: the words of an exception can hold a person's data,
 * a provider's answer or a stack, and none of that leaves the browser. The browser reports a kind, the area of
 * the screen and the page's route with every identifier replaced, so Selestial can see the same failure
 * happening to several people (convex/clientFailures.ts) without learning anything about them.
 *
 * Pure: no database, no network.
 */

export const FAILURE_KINDS = ["network", "signed_out", "not_allowed", "not_found", "invalid", "limit", "plan", "conflict", "server", "unknown"] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/**
 * What a person can do about each kind, and whether trying again can help. Only "now" and "later" are ever
 * retried, and only where the request is safe to repeat (src/lib/app/retry-policy.ts).
 */
export const FAILURE_RULES: Record<FailureKind, { retry: "now" | "later" | "never"; severity: "info" | "warning" | "error" }> = {
  network: { retry: "now", severity: "warning" },
  signed_out: { retry: "never", severity: "warning" },
  not_allowed: { retry: "never", severity: "info" },
  not_found: { retry: "never", severity: "info" },
  invalid: { retry: "never", severity: "info" },
  limit: { retry: "later", severity: "info" },
  plan: { retry: "never", severity: "info" },
  conflict: { retry: "never", severity: "warning" },
  server: { retry: "later", severity: "error" },
  unknown: { retry: "never", severity: "error" },
};

/**
 * The kinds worth watching for repeats: the service's own faults and failed connections. The rest are refusals
 * working as intended (a rate limit, a missing permission), which a person is told about on the screen.
 */
export const WATCHED_KINDS: ReadonlySet<FailureKind> = new Set<FailureKind>(["server", "unknown", "network"]);

/**
 * Where one person's failure is enough. Someone who can't save setup, press a setup button, create their company, open
 * a screen or send a public form is stopped, and at launch there may be nobody else to hit the same thing. A server
 * or unnamed failure here is looked at by staff at the next check (lib/operations/detectors.ts); everywhere else, and
 * for a lost connection, it still takes several people. A report is a reason to look and never permission to act.
 */
export const BLOCKING_AREAS: ReadonlySet<string> = new Set(["setup.save", "setup.action", "app.render", "signup.company", "form.booking", "form.booking_agreement", "form.booking_send", "form.application", "form.application_send", "form.texts"]);
const BLOCKING_KINDS: ReadonlySet<FailureKind> = new Set<FailureKind>(["server", "unknown"]);

export const blocksOnePerson = (area: string, kind: FailureKind): boolean => BLOCKING_AREAS.has(area) && BLOCKING_KINDS.has(kind);

/** The stable codes a refusal carries (`userError(message, code)`), as kinds. */
const CODE_KINDS: Record<string, FailureKind> = {
  not_allowed: "not_allowed",
  not_found: "not_found",
  gone: "not_found",
  invalid: "invalid",
  limit: "limit",
  plan: "plan",
  billing_locked: "plan",
  recent_sign_in: "not_allowed",
  conflict: "conflict",
};

export function kindOfCode(code: string | null | undefined): FailureKind | null {
  return code ? (CODE_KINDS[code] ?? null) : null;
}

export const isFailureKind = (value: string): value is FailureKind => (FAILURE_KINDS as readonly string[]).includes(value);

/** An area of the product, as the screen names it: lowercase words joined by dots, like "billing.refresh". */
const AREA = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+){0,3}$/;

export function cleanArea(area: string): string | null {
  const trimmed = area.trim().toLowerCase();
  return trimmed.length >= 2 && trimmed.length <= 48 && AREA.test(trimmed) ? trimmed : null;
}

/** A plain path word: letters and hyphens only, short. Anything else in a path may be a record id or a token. */
const PLAIN_SEGMENT = /^[a-z][a-z-]{0,29}$/;

/**
 * A page's route with every segment that could identify a record or carry a secret replaced by ":id": ids,
 * tokens, numbers, emails. No query string and no fragment, which is where checkout and sign-in put theirs.
 */
export function routePattern(path: string): string {
  const bare = (path.split(/[?#]/)[0] ?? "").slice(0, 400);
  const route = bare
    .split("/")
    .map((segment) => (segment === "" || PLAIN_SEGMENT.test(segment) ? segment : ":id"))
    .join("/")
    .slice(0, 120);
  return route.startsWith("/") ? route : "/";
}

/** The same failure, wherever and whoever it happens to. */
export function fingerprintOf(area: string, kind: FailureKind, route: string): string {
  return `${area}|${kind}|${route}`;
}

export function parseFingerprint(fingerprint: string): { area: string; kind: FailureKind; route: string } | null {
  const [area, kind, route] = fingerprint.split("|");
  if (!area || !kind || !route || !isFailureKind(kind)) return null;
  return { area, kind, route };
}
