/**
 * Booking a visit for today, when the Owner allows it (booking rules, `scheduling.sameDay`): which services, until what
 * time of day, how much notice today needs, and the words a customer accepts. The charge is the service's own rush charge
 * in Services, added once by the engine; nothing here sets an amount.
 *
 * Today is only ever sold as a time that is really kept. With nobody to hold it for, today isn't offered at all: an extra
 * charge is never asked for a request to look for somebody.
 *
 * A time is a same-day one because of when it was chosen (`schedule.sameDay`), not because the clock passed midnight while
 * the customer was finishing. Pure: the caller gives the company's rules and the time now.
 */
import { localParts } from "../availability";
import type { BookingSettings } from "./settings";

export type SameDay = NonNullable<BookingSettings["scheduling"]["sameDay"]>;
type Rules = { settings: Pick<BookingSettings, "scheduling">; company: { timezone: string } };

const HOUR = 60 * 60_000;

export const todayOf = (L: Rules, now: number) => localParts(now, L.company.timezone).day;

/** Whether today can be chosen for this service right now: allowed for it, and before the cutoff on the company's clock. */
export function sameDayOpen(L: Rules, serviceKey: string, now: number): boolean {
  const rule = L.settings.scheduling.sameDay;
  return Boolean(rule && rule.serviceKeys.includes(serviceKey) && localParts(now, L.company.timezone).minute < rule.cutoffMinute);
}

/**
 * The earliest start a customer may choose on a date, or null when nothing on it may be. Without a same-day rule every
 * date follows the ordinary notice, as it always did. With one, today follows it alone.
 */
export function earliestOn(L: Rules, serviceKey: string | null, date: string, now: number): { at: number; sameDay: boolean } | null {
  const { scheduling } = L.settings;
  const rule = scheduling.sameDay;
  if (!rule || date !== todayOf(L, now)) return { at: now + scheduling.noticeHours * HOUR, sameDay: false };
  if (serviceKey === null || !sameDayOpen(L, serviceKey, now)) return null;
  // Its own shorter notice only when the Owner set one; otherwise today needs as much as any day.
  return { at: now + (rule.noticeHours ?? scheduling.noticeHours) * HOUR, sameDay: true };
}

export type SameDayAccepted = { version: number; date: string; at: number };

/** Whether the words for this very visit were accepted, as they read now. */
export function termsAccepted(L: Rules, schedule: { date: string } | undefined, accepted: SameDayAccepted | undefined): boolean {
  const rule = L.settings.scheduling.sameDay;
  return Boolean(rule && schedule && accepted && accepted.version === rule.termsVersion && accepted.date === schedule.date);
}
