/**
 * Browser events for the Meta Pixel. The Pixel itself is loaded only by src/components/consent/trackers.tsx,
 * and only after the visitor allowed advertising, on a page where tracking may run (src/lib/consent/pages.ts).
 * Every function here does nothing when it isn't loaded, so calling one is never a way around a choice.
 *
 * Each event is sent at most once per page load for the same key, so React re-renders, Strict Mode's double
 * effects and client-side route changes can't repeat it. Events carry only fixed words and numbers: never a
 * name, an email, an applicant's details or an address with a query string.
 */
type Fbq = (...args: unknown[]) => void;
type Win = Window & { fbq?: Fbq };

const sent = new Set<string>();

function fbq(): Fbq | null {
  if (typeof window === "undefined") return null;
  const f = (window as Win).fbq;
  return typeof f === "function" ? f : null;
}

export function pixelLoaded(): boolean {
  return fbq() !== null;
}

/** Fixed, safe words only: letters, digits, dashes and underscores. */
type Data = Record<string, string | number | string[]>;
const word = (value: string) => value.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60);
function safe(data: Data | undefined): Data {
  const out: Data = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    // Anything that looks like an email or phone number is never passed on, not even cleaned up.
    if ((typeof value === "string" && /@|\d{7,}/.test(value)) || (Array.isArray(value) && value.some((item) => /@|\d{7,}/.test(item)))) continue;
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "string") out[key] = key === "currency" ? value.toUpperCase().slice(0, 3) : word(value);
    else if (Array.isArray(value)) out[key] = value.slice(0, 5).map(word);
  }
  return out;
}

/**
 * A standard event, once per `once` key per page load. `eventId` is the business event's own id, shared with
 * the server copy so Meta keeps one (event name + event id, within 48 hours).
 */
export function trackPixel(event: "PageView" | "ViewContent" | "CompleteRegistration" | "InitiateCheckout" | "Purchase" | "Schedule", input: { once: string; data?: Data; eventId?: string }): boolean {
  const f = fbq();
  if (!f) return false;
  const key = `${event}:${input.once}`;
  if (sent.has(key)) return false;
  sent.add(key);
  try {
    if (input.eventId) f("track", event, safe(input.data), { eventID: input.eventId });
    else f("track", event, safe(input.data));
  } catch {
    // Measurement never breaks the page.
  }
  return true;
}

/**
 * Selestial's own custom events (Meta's trackCustom), never a standard conversion. Only "CalendarEngaged": the
 * visitor started using the booking calendar. It is engagement, not an appointment: Schedule comes only from a
 * booking the calendar's webhook confirmed.
 */
export function trackPixelCustom(event: "CalendarEngaged", input: { once: string; data?: Data }): boolean {
  const f = fbq();
  if (!f) return false;
  const key = `custom:${event}:${input.once}`;
  if (sent.has(key)) return false;
  sent.add(key);
  try {
    f("trackCustom", event, safe(input.data));
  } catch {
    // Measurement never breaks the page.
  }
  return true;
}

/** Tests only. */
export function resetPixelForTests() {
  sent.clear();
}
