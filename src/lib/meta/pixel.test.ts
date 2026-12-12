import { afterEach, describe, expect, it, vi } from "vitest";

import { trackingAllowedOn } from "@/lib/consent/pages";
import { trackingTools } from "@/lib/consent/tools";

import { metaConfig } from "../../../convex/lib/meta/capi";
import { resetPixelForTests, trackPixel, trackPixelCustom } from "./pixel";

type Win = { fbq?: (...args: unknown[]) => void };
// No browser here: a bare global stands in for `window`, which is all the Pixel helper reads.
(globalThis as unknown as { window: unknown }).window = globalThis;

afterEach(() => {
  delete (globalThis as unknown as Win).fbq;
  resetPixelForTests();
});

describe("browser Pixel events", () => {
  it("do nothing when the Pixel isn't loaded (no advertising choice)", () => {
    expect(trackPixel("PageView", { once: "/" })).toBe(false);
  });

  it("send each page view once, however often React renders or the route re-runs", () => {
    const fbq = vi.fn();
    (globalThis as unknown as Win).fbq = fbq;
    expect(trackPixel("PageView", { once: "/recruiter" })).toBe(true);
    trackPixel("PageView", { once: "/recruiter" });
    trackPixel("PageView", { once: "/recruiter" });
    trackPixel("PageView", { once: "/" });
    expect(fbq.mock.calls.map((call) => call[0] + ":" + call[1])).toEqual(["track:PageView", "track:PageView"]);
  });

  it("carry only fixed words, and the business event's own id when there is one", () => {
    const fbq = vi.fn();
    (globalThis as unknown as Win).fbq = fbq;
    trackPixel("ViewContent", { once: "/recruiter:recruiter", data: { content_type: "product", content_ids: ["recruiter"], content_name: "<b>owner@example.com</b>" } });
    expect(fbq.mock.calls[0]).toEqual(["track", "ViewContent", { content_type: "product", content_ids: ["recruiter"] }]);
    trackPixel("Purchase", { once: "p1", data: { value: 29, currency: "usd" }, eventId: "purchase_abc" });
    expect(fbq.mock.calls[1]).toEqual(["track", "Purchase", { value: 29, currency: "USD" }, { eventID: "purchase_abc" }]);
  });
});

describe("calendar engagement", () => {
  it("is a custom event, once per page, never a standard conversion", () => {
    const fbq = vi.fn();
    (globalThis as unknown as Win).fbq = fbq;
    expect(trackPixelCustom("CalendarEngaged", { once: "/book-a-call", data: { content_category: "cal" } })).toBe(true);
    expect(trackPixelCustom("CalendarEngaged", { once: "/book-a-call", data: { content_category: "cal" } })).toBe(false);
    expect(fbq.mock.calls).toEqual([["trackCustom", "CalendarEngaged", { content_category: "cal" }]]);
    expect(fbq.mock.calls.some((call) => call[1] === "Schedule")).toBe(false);
  });

  it("does nothing without the Pixel", () => {
    expect(trackPixelCustom("CalendarEngaged", { once: "/book-a-call" })).toBe(false);
  });
});

describe("Selestial's dataset 1177194188060448", () => {
  it("is accepted by the browser Pixel and the Conversions API alike, and only one Pixel is ever configured", () => {
    const tools = trackingTools({ NEXT_PUBLIC_META_PIXEL_ID: "1177194188060448" });
    const meta = tools.filter((tool) => tool.key === "meta-pixel");
    expect(meta).toHaveLength(1);
    expect(meta[0]).toMatchObject({ id: "1177194188060448", category: "advertising" });
    expect(metaConfig({ META_PIXEL_ID: "1177194188060448" }).pixelId).toBe("1177194188060448");
    // Anything that isn't a dataset id loads nothing.
    expect(trackingTools({ NEXT_PUBLIC_META_PIXEL_ID: "<script>" }).find((tool) => tool.key === "meta-pixel")?.id).toBeNull();
  });
});

describe("where advertising may run", () => {
  it("covers the acquisition pages, including Recruiter", () => {
    for (const path of ["/", "/recruiter", "/founding", "/book-a-call", "/agents", "/agents/recruiter", "/integrations"]) expect(trackingAllowedOn(path)).toBe(true);
    expect(trackingAllowedOn("/recruiter", "?utm_source=fb&fbclid=abc")).toBe(true);
  });

  it("never covers applicant forms, tokenized links, sign-in, staff tools or the workspace", () => {
    for (const path of ["/apply/alpha-cleaning", "/c/abc123", "/b/alpha", "/n/xyz", "/signup", "/login", "/invite/tok", "/app", "/app/recruiter-start", "/staff/tracking", "/privacy/requests", "/agents/../app"]) expect(trackingAllowedOn(path)).toBe(false);
    for (const query of ["?token=x", "?handoff=x", "?claim=x", "?email=a%40b.c", "?__clerk_ticket=x"]) expect(trackingAllowedOn("/recruiter", query)).toBe(false);
  });
});
