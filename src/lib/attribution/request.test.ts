import { describe, expect, it } from "vitest";

import { serializeChoice } from "@/lib/consent/model";

import { serializeAttribution } from "../../../convex/lib/attribution/model";
import { journeyFromRequest } from "./request";

const NOW = Date.UTC(2027, 0, 10, 12, 0);
const DAY = 86_400_000;
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";

const landingTouch = { source: "fb", medium: "paid_social", campaign: "platform_calls", campaignId: "120200000000001", term: "120200000000002", content: "120200000000003", placement: "Facebook_Mobile_Feed", fbclid: "IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX", landing: "/ai-team", at: NOW - DAY };
const attr = (ads: boolean, at = NOW - DAY) => `selestial_attr=${serializeAttribution({ v: 1, first: landingTouch, last: landingTouch, consent: { ads, at } })}`;
const choice = (advertising: boolean, at: number) => `selestial_consent=${encodeURIComponent(serializeChoice({ v: 1, a: true, d: advertising, t: at, g: false }))}`;
const META = "_fbp=fb.1.1700000000000.1234567890; _fbc=fb.1.1700000000000.IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX";

describe("the confirmation page's request", () => {
  it("carries the landing host's campaign and advertising yes across subdomains, with Meta's cookies", () => {
    const journey = journeyFromRequest({ cookieHeader: `${attr(true)}; ${META}`, gpc: false, userAgent: UA, now: NOW });
    expect(journey.first).toMatchObject({ campaignId: "120200000000001", term: "120200000000002", content: "120200000000003", placement: "Facebook_Mobile_Feed", fbclid: landingTouch.fbclid });
    expect(journey.consent).toEqual({ ads: true, at: NOW - DAY });
    expect(journey.fbp).toBe("fb.1.1700000000000.1234567890");
    expect(journey.fbc).toBe("fb.1.1700000000000.IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX");
    expect(journey.userAgent).toBe(UA);
  });

  it("lets a newer choice on this host win, either way", () => {
    const no = journeyFromRequest({ cookieHeader: `${attr(true)}; ${choice(false, NOW - 60_000)}; ${META}`, gpc: false, userAgent: UA, now: NOW });
    expect(no.consent).toEqual({ ads: false, at: NOW - 60_000 });
    expect(no.fbp).toBeUndefined();
    expect(no.first?.fbclid).toBeUndefined();
    const yes = journeyFromRequest({ cookieHeader: `${attr(false)}; ${choice(true, NOW - 60_000)}; ${META}`, gpc: false, userAgent: UA, now: NOW });
    expect(yes.consent).toEqual({ ads: true, at: NOW - 60_000 });
    expect(yes.fbp).toBeDefined();
  });

  it("treats Global Privacy Control as no advertising, whatever was accepted", () => {
    const journey = journeyFromRequest({ cookieHeader: `${attr(true)}; ${choice(true, NOW - 60_000)}; ${META}`, gpc: true, userAgent: UA, now: NOW });
    expect(journey.consent?.ads).toBe(false);
    expect(journey.fbp).toBeUndefined();
    expect(journey.fbc).toBeUndefined();
    expect(journey.first?.fbclid).toBeUndefined();
  });

  it("has no choice and no Meta cookies when the visitor never chose", () => {
    const journey = journeyFromRequest({ cookieHeader: META, gpc: false, userAgent: UA, now: NOW });
    expect(journey.consent).toBeUndefined();
    expect(journey.fbp).toBeUndefined();
    expect(journey.first).toBeUndefined();
  });

  it("adds the campaign the calendar's redirect carried, keeping the first visit", () => {
    const journey = journeyFromRequest({ cookieHeader: attr(true), gpc: false, userAgent: UA, now: NOW, search: "utm_source=ig&utm_medium=paid_social&utm_campaign=retarget&utm_id=120200000000009&placement=Instagram_Reels" });
    expect(journey.first?.campaign).toBe("platform_calls");
    expect(journey.last).toMatchObject({ source: "ig", campaign: "retarget", campaignId: "120200000000009", placement: "Instagram_Reels", landing: "/demo/confirmed" });
  });

  it("ignores Meta's unfilled placeholders and anything that looks personal", () => {
    const journey = journeyFromRequest({ cookieHeader: null, gpc: false, userAgent: UA, now: NOW, search: "utm_source={{site_source_name}}&utm_campaign=lena@example.com&utm_id={{campaign.id}}" });
    expect(journey.first).toBeUndefined();
  });
});
