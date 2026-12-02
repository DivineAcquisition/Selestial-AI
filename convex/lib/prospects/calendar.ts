/**
 * Which calendar a new booking session on the landing page uses (docs/sales/acquisition.md, "Calendar transition").
 * Pure, so the backend, the page and the tests decide it the same way.
 *
 *   iClosed for seven days from an explicitly configured production launch time (ACQUISITION_ICLOSED_LAUNCH_AT on
 *   Convex). After that, the existing GoHighLevel calendar. With no launch time configured nothing switches: the
 *   page stays on iClosed and Staff › Acquisition › Settings says the transition isn't scheduled. A date is never
 *   picked silently.
 *
 *   An authorized staff override (admins) wins over the schedule.
 *
 *   A visitor's booking session is pinned in their browser for SESSION_PIN_MS: a session that started on iClosed
 *   finishes on iClosed even if the cutoff passes in the middle of it.
 */
export const ICLOSED_WINDOW_MS = 7 * 24 * 60 * 60_000;
export const SESSION_PIN_MS = 2 * 60 * 60_000;
export const CALENDAR_PROVIDERS = ["iclosed", "ghl"] as const;
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number];

export const ICLOSED_BOOKING_URL = "https://app.iclosed.io/e/divineacquisitionn/selestial-built-around-your-cleaning-busine";
export const ICLOSED_WIDGET_SCRIPT = "https://app.iclosed.io/assets/widget.js";
export const ICLOSED_CALL_DETAILS_URL = "https://app.iclosed.io/embed";

export type Override = { provider: CalendarProvider; setAt: number; setBy: string; reason: string };

export type CalendarDecision = {
  provider: CalendarProvider;
  /** Why: an override, the schedule, or no schedule configured. */
  basis: "override" | "not_scheduled" | "iclosed_window" | "after_window";
  launchAt: number | null;
  switchAt: number | null;
};

/** Reads the configured launch time: an ISO timestamp with its offset, or epoch milliseconds. Anything else is unset. */
export function parseLaunchAt(raw: string | undefined | null): number | null {
  const text = raw?.trim();
  if (!text) return null;
  if (/^\d{12,14}$/.test(text)) return Number(text);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(text)) return null;
  const at = Date.parse(text);
  return Number.isFinite(at) ? at : null;
}

export function decideCalendar(input: { launchAt: number | null; override: Override | null; now: number }): CalendarDecision {
  const switchAt = input.launchAt === null ? null : input.launchAt + ICLOSED_WINDOW_MS;
  if (input.override) return { provider: input.override.provider, basis: "override", launchAt: input.launchAt, switchAt };
  if (input.launchAt === null || switchAt === null) return { provider: "iclosed", basis: "not_scheduled", launchAt: null, switchAt: null };
  if (input.now < switchAt) return { provider: "iclosed", basis: "iclosed_window", launchAt: input.launchAt, switchAt };
  return { provider: "ghl", basis: "after_window", launchAt: input.launchAt, switchAt };
}

export type Pin = { provider: CalendarProvider; at: number };

/**
 * The provider for this browser's booking session: the pinned one while the pin is fresh, otherwise the current
 * decision (which then becomes the pin). A pin that can't be read is ignored.
 */
export function sessionProvider(pin: unknown, decided: CalendarProvider, now: number): Pin {
  if (pin && typeof pin === "object") {
    const p = pin as Partial<Pin>;
    if ((p.provider === "iclosed" || p.provider === "ghl") && typeof p.at === "number" && p.at <= now && now - p.at < SESSION_PIN_MS) return { provider: p.provider, at: p.at };
  }
  return { provider: decided, at: now };
}
