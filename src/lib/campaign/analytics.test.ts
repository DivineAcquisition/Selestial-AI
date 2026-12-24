/** Campaign measurement (src/lib/campaign/analytics.ts): a confirmed booking counts once and never without the Pixel, and clicks say how much of the video was watched. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetPixelForTests } from "@/lib/meta/pixel";

import { trackBookingClick, trackCalendarEngaged, trackConfirmedBooking, trackVideoWatched } from "./analytics";

type Win = { fbq?: (...args: unknown[]) => void; va?: (...args: unknown[]) => void; localStorage?: Storage };
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = globalThis;
(globalThis as unknown as Win).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;

afterEach(() => {
  delete (globalThis as unknown as Win).fbq;
  delete (globalThis as unknown as Win).va;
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

describe("watch time", () => {
  it("goes with each booking click and the first move into the calendar", () => {
    const va = vi.fn();
    (globalThis as unknown as Win).va = va;
    (globalThis as unknown as { location: unknown }).location = { pathname: "/ai-team" };
    trackBookingClick("header");
    trackVideoWatched("started");
    trackBookingClick("hero");
    trackVideoWatched(25);
    trackVideoWatched(50);
    trackVideoWatched("started"); // a replay never lowers it
    trackBookingClick("sticky");
    trackCalendarEngaged("cal");
    expect(va.mock.calls.map(([, event]) => event)).toEqual([
      { name: "ai_team_cta_clicked", data: { position: "header", watched: "none" } },
      { name: "ai_team_video_started", data: { video: "film" } },
      { name: "ai_team_cta_clicked", data: { position: "hero", watched: "started" } },
      { name: "ai_team_video_progress", data: { video: "film", percent: "25" } },
      { name: "ai_team_video_progress", data: { video: "film", percent: "50" } },
      { name: "ai_team_video_started", data: { video: "film" } },
      { name: "ai_team_cta_clicked", data: { position: "sticky", watched: "50" } },
      { name: "calendar_engaged", data: { provider: "cal", watched: "50" } },
    ]);
  });
});
