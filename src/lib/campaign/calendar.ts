/**
 * Which scheduler the /ai-team booking section shows (docs/marketing/ai-team-campaign.md). Pure: no React, no
 * browser, so the server, the browser and tests decide the same way.
 *
 *   - iClosed serves new booking sessions for the first seven days after the PRODUCTION launch, then the existing
 *     GoHighLevel calendar does. The page's address and its booking section stay the same.
 *   - The launch is a configured UTC instant (AI_TEAM_LAUNCH_AT, e.g. "2026-12-07T14:00:00Z"), never a visitor's
 *     first visit, local storage, a preview deployment or the day this code was written. The cutover is launch + 7
 *     days unless AI_TEAM_CALENDAR_CUTOVER_AT sets it explicitly.
 *   - Until AI_TEAM_LAUNCH_AT is set, iClosed is shown and NO timer runs: the cutover never happens by itself.
 *     The page reports this as a launch dependency (staff can see it in the deployment's settings).
 *   - AI_TEAM_CALENDAR_PROVIDER=iclosed|ghl forces one provider for everyone (rollback). `auto` or unset follows
 *     the schedule. Outside production, `?calendar=iclosed|ghl` on the page forces one for that visit (testing).
 *   - A booking already under way is never switched: the server decides once per page load, the browser keeps
 *     that decision for the tab, and a tab that started on iClosed before the cutover keeps iClosed for up to
 *     STICKY_MS after it (stickyProvider). New visits after the cutover get GoHighLevel.
 *   - Only one provider is ever mounted.
 */

export const CALENDAR_PROVIDERS = ["iclosed", "ghl"] as const;
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number];

export const INITIAL_PERIOD_MS = 7 * 86_400_000;
/** How long after the cutover a tab that began on iClosed keeps it, so an open booking can be finished. */
export const STICKY_MS = 2 * 3_600_000;

export type CalendarConfig = {
  launchAt: number | null;
  cutoverAt: number | null;
  override: CalendarProvider | null;
  /** Previews and local development: `?calendar=` may force a provider. */
  previewOverrides: boolean;
  /** Settings that were present but couldn't be read. They are ignored, never guessed. */
  problems: string[];
};

export type CalendarReason = "override" | "preview" | "launch_not_set" | "before_cutover" | "after_cutover";
export type CalendarDecision = { provider: CalendarProvider; reason: CalendarReason; cutoverAt: number | null };

/** A UTC instant written unambiguously: ISO 8601 with "Z" or an explicit offset. Anything else is refused. */
export function utcInstant(value: string | undefined): number | null | "invalid" {
  const text = value?.trim();
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(text)) return "invalid";
  const at = Date.parse(text);
  return Number.isFinite(at) ? at : "invalid";
}

const provider = (value: string | null | undefined): CalendarProvider | null => (CALENDAR_PROVIDERS as readonly string[]).includes(value?.trim().toLowerCase() ?? "") ? (value!.trim().toLowerCase() as CalendarProvider) : null;

export function calendarConfig(env: Record<string, string | undefined> = process.env): CalendarConfig {
  const problems: string[] = [];
  const launch = utcInstant(env.AI_TEAM_LAUNCH_AT);
  const cutover = utcInstant(env.AI_TEAM_CALENDAR_CUTOVER_AT);
  if (launch === "invalid") problems.push("AI_TEAM_LAUNCH_AT is not an ISO 8601 UTC time (e.g. 2026-12-07T14:00:00Z); ignored.");
  if (cutover === "invalid") problems.push("AI_TEAM_CALENDAR_CUTOVER_AT is not an ISO 8601 UTC time; ignored.");
  const launchAt = typeof launch === "number" ? launch : null;
  let cutoverAt = typeof cutover === "number" ? cutover : launchAt !== null ? launchAt + INITIAL_PERIOD_MS : null;
  if (launchAt !== null && cutoverAt !== null && cutoverAt < launchAt) {
    problems.push("AI_TEAM_CALENDAR_CUTOVER_AT is before AI_TEAM_LAUNCH_AT; launch + 7 days is used instead.");
    cutoverAt = launchAt + INITIAL_PERIOD_MS;
  }
  const raw = env.AI_TEAM_CALENDAR_PROVIDER?.trim().toLowerCase();
  const override = provider(raw);
  if (raw && raw !== "auto" && !override) problems.push(`AI_TEAM_CALENDAR_PROVIDER must be iclosed, ghl or auto; "${raw.slice(0, 20)}" ignored.`);
  const production = env.VERCEL_ENV ? env.VERCEL_ENV === "production" : env.NODE_ENV === "production";
  return { launchAt, cutoverAt, override, previewOverrides: !production, problems };
}

/** The provider for a new page load at `now`. */
export function calendarFor(config: CalendarConfig, now: number, preview?: string | null): CalendarDecision {
  if (config.override) return { provider: config.override, reason: "override", cutoverAt: config.cutoverAt };
  const forced = config.previewOverrides ? provider(preview) : null;
  if (forced) return { provider: forced, reason: "preview", cutoverAt: config.cutoverAt };
  if (config.launchAt === null || config.cutoverAt === null) return { provider: "iclosed", reason: "launch_not_set", cutoverAt: null };
  return now < config.cutoverAt ? { provider: "iclosed", reason: "before_cutover", cutoverAt: config.cutoverAt } : { provider: "ghl", reason: "after_cutover", cutoverAt: config.cutoverAt };
}

/** What a tab remembers: the provider it started with and when. */
export type StoredChoice = { provider: CalendarProvider; at: number };

export function parseStoredChoice(raw: string | null): StoredChoice | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { provider?: unknown; at?: unknown };
    const p = provider(typeof value.provider === "string" ? value.provider : null);
    return p && typeof value.at === "number" && Number.isFinite(value.at) ? { provider: p, at: value.at } : null;
  } catch {
    return null;
  }
}

/**
 * The provider a tab should show. The server's decision, except that a tab which started on iClosed before the
 * cutover keeps it until STICKY_MS after the cutover, so a refresh mid-booking doesn't swap the calendar. An
 * override or preview choice always wins (rollback and testing).
 */
export function stickyProvider(decision: CalendarDecision, stored: StoredChoice | null, now: number): CalendarProvider {
  if (!stored || decision.reason !== "after_cutover" || decision.cutoverAt === null) return decision.provider;
  if (stored.provider === "iclosed" && stored.at < decision.cutoverAt && now - decision.cutoverAt < STICKY_MS) return "iclosed";
  return decision.provider;
}
