/** Days and clock times in the company's timezone. A clock change never moves a visit's hour or its day. */
const formats = new Map();
function parts(at, timezone) {
  if (!formats.has(timezone)) formats.set(timezone, new Intl.DateTimeFormat("en-CA", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }));
  return Object.fromEntries(formats.get(timezone).formatToParts(new Date(at)).map((part) => [part.type, part.value]));
}
export function localDay(at, timezone) {
  const p = parts(at, timezone);
  return `${p.year}-${p.month}-${p.day}`;
}
/** Minutes after midnight on the company's clock. */
export function localClock(at, timezone) {
  const p = parts(at, timezone);
  return Number(p.hour) * 60 + Number(p.minute);
}
/** The instant that day's clock reads `minute`. An hour the clocks skip is read as the hour after it. */
export function atLocal(day, minute, timezone) {
  const wanted = Date.parse(`${day}T00:00:00Z`) + minute * 60_000;
  let at = wanted;
  for (let i = 0; i < 3; i += 1) {
    const reads = Date.parse(`${localDay(at, timezone)}T00:00:00Z`) + localClock(at, timezone) * 60_000;
    if (reads === wanted) return at;
    at += wanted - reads;
  }
  const reads = Date.parse(`${localDay(at, timezone)}T00:00:00Z`) + localClock(at, timezone) * 60_000;
  return reads < wanted ? at + 3_600_000 : at;
}
export const plusDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
