/** The confirmed-booking conversion (src/lib/campaign/analytics.ts): once per booking, never without the Pixel. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetPixelForTests } from "@/lib/meta/pixel";

import { trackConfirmedBooking } from "./analytics";

type Win = { fbq?: (...args: unknown[]) => void; localStorage?: Storage };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = globalThis;
(globalThis as unknown as Win).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;

afterEach(() => {
  delete (globalThis as unknown as Win).fbq;
  store.clear();
  resetPixelForTests();
});

const REF = "0123456789abcdef01234567";

describe("a confirmed booking", () => {
  it("is not counted (or remembered) while the Pixel isn't loaded", () => {
    expect(trackConfirmedBooking({ ref: REF, provider: "iclosed" })).toBe(false);
    expect(store.size).toBe(0);
  });

  it("is sent once as Schedule with a stable event id, even across page loads", () => {
    const fbq = vi.fn();
    (globalThis as unknown as Win).fbq = fbq;
    expect(trackConfirmedBooking({ ref: REF, provider: "iclosed" })).toBe(true);
    expect(trackConfirmedBooking({ ref: REF, provider: "iclosed" })).toBe(false);
    resetPixelForTests(); // a refresh: the in-memory guard is gone, the browser's memory isn't
    expect(trackConfirmedBooking({ ref: REF, provider: "iclosed" })).toBe(false);
    expect(fbq).toHaveBeenCalledTimes(1);
    expect(fbq.mock.calls[0]).toEqual(["track", "Schedule", { content_name: "selestial_call", content_category: "sales_call", content_type: "product", content_ids: ["platform"], booking_provider: "iclosed" }, { eventID: `schedule_${REF}` }]);
  });

  it("ignores anything that isn't an opaque reference", () => {
    (globalThis as unknown as Win).fbq = vi.fn();
    expect(trackConfirmedBooking({ ref: "pat@example.com", provider: "ghl" })).toBe(false);
  });
});
