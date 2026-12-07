/**
 * When Prospector may send: weekdays, inside the strategy's hours, in the recipient's own time zone
 * (decision 4). The recipient's zone comes from the business's state; a business that can't be placed falls back
 * to the company's own zone, never to UTC.
 */
const MINUTE = 60_000;

/** The usual zone of each state. A state that spans two zones uses the one most of its people live in. */
const STATE_ZONES: Record<string, string> = {
  AL: "America/Chicago", AK: "America/Anchorage", AZ: "America/Phoenix", AR: "America/Chicago", CA: "America/Los_Angeles", CO: "America/Denver", CT: "America/New_York",
  DE: "America/New_York", DC: "America/New_York", FL: "America/New_York", GA: "America/New_York", HI: "Pacific/Honolulu", ID: "America/Boise", IL: "America/Chicago",
  IN: "America/Indiana/Indianapolis", IA: "America/Chicago", KS: "America/Chicago", KY: "America/New_York", LA: "America/Chicago", ME: "America/New_York", MD: "America/New_York",
  MA: "America/New_York", MI: "America/Detroit", MN: "America/Chicago", MS: "America/Chicago", MO: "America/Chicago", MT: "America/Denver", NE: "America/Chicago",
  NV: "America/Los_Angeles", NH: "America/New_York", NJ: "America/New_York", NM: "America/Denver", NY: "America/New_York", NC: "America/New_York", ND: "America/Chicago",
  OH: "America/New_York", OK: "America/Chicago", OR: "America/Los_Angeles", PA: "America/New_York", RI: "America/New_York", SC: "America/New_York", SD: "America/Chicago",
  TN: "America/Chicago", TX: "America/Chicago", UT: "America/Denver", VT: "America/New_York", VA: "America/New_York", WA: "America/Los_Angeles", WV: "America/New_York",
  WI: "America/Chicago", WY: "America/Denver", PR: "America/Puerto_Rico",
};

export const STATE_NAMES: Record<string, string> = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming" };

/** "TX" from "TX", "tx" or "Texas"; null when it is not a US state. */
export function stateCode(value: string | undefined | null): string | null {
  const text = value?.trim();
  if (!text) return null;
  if (text.length === 2 && STATE_NAMES[text.toUpperCase()]) return text.toUpperCase();
  const lower = text.toLowerCase();
  return Object.entries(STATE_NAMES).find(([, name]) => name.toLowerCase() === lower)?.[0] ?? null;
}

export function zoneFor(state: string | undefined | null, fallback: string): string {
  const code = stateCode(state);
  return (code && STATE_ZONES[code]) || fallback || "America/New_York";
}

/** The local weekday (0 Sunday) and minutes past midnight at `at` in `zone`. */
export function localClock(at: number, zone: string): { weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { weekday, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

const isWeekday = (weekday: number) => weekday >= 1 && weekday <= 5;

/** Whether `at` is inside the sending hours on a weekday where the recipient is. */
export function insideWindow(at: number, zone: string, startHour: number, endHour: number): boolean {
  const clock = localClock(at, zone);
  return isWeekday(clock.weekday) && clock.minutes >= startHour * 60 && clock.minutes < endHour * 60;
}

/**
 * The first moment at or after `at` inside the window, to the minute. Walked in 15-minute steps (at most a week),
 * which is exact enough for email and needs no daylight-saving arithmetic.
 */
export function nextWindow(at: number, zone: string, startHour: number, endHour: number): number {
  let probe = Math.ceil(at / MINUTE) * MINUTE;
  for (let i = 0; i < 4 * 24 * 8; i += 1) {
    if (insideWindow(probe, zone, startHour, endHour)) return probe;
    const clock = localClock(probe, zone);
    // Jump straight to the next quarter hour.
    probe += (15 - (clock.minutes % 15)) * MINUTE;
  }
  return probe;
}

/** `days` business days after `at`, then the next moment inside the window. */
export function afterBusinessDays(at: number, days: number, zone: string, startHour: number, endHour: number): number {
  let probe = at;
  let counted = 0;
  while (counted < days) {
    probe += 24 * 60 * MINUTE;
    if (isWeekday(localClock(probe, zone).weekday)) counted += 1;
  }
  return nextWindow(probe, zone, startHour, endHour);
}
