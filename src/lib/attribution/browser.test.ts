import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { attributionCookieOn, cookieDomainFor, journeyArgs, readAttribution, rememberCampaign } from "./browser";

/** A tiny cookie jar standing in for `document.cookie`: name=value pairs, Max-Age=0 removes. */
function jar() {
  const cookies = new Map<string, string>();
  return {
    writes: [] as string[],
    get cookie() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(text: string) {
      this.writes.push(text);
      const [pair, ...attrs] = text.split(/;\s*/);
      const [name, value] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
      if (attrs.some((attr) => /^max-age=0$/i.test(attr))) cookies.delete(name);
      else cookies.set(name, value);
    },
  };
}

const g = globalThis as unknown as { window?: unknown; document?: ReturnType<typeof jar>; navigator?: unknown };
let doc: ReturnType<typeof jar>;
const CAMPAIGN = "?utm_source=fb&utm_medium=paid_social&utm_campaign=selestial_recruiter_39&fbclid=IwAR2F4-dbP0l7Mn1IawQQ";

beforeEach(() => {
  process.env.NEXT_PUBLIC_ATTRIBUTION_COOKIE = "1";
  doc = jar();
  g.document = doc;
  g.window = { location: { protocol: "https:", hostname: "www.selestial.io" } };
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 Test", globalPrivacyControl: false }, configurable: true });
});
afterEach(() => {
  delete process.env.NEXT_PUBLIC_ATTRIBUTION_COOKIE;
  delete g.document;
  delete g.window;
});

describe("the campaign cookie", () => {
  it("is shared across Selestial's hosts and nowhere else", () => {
    expect(cookieDomainFor("www.selestial.io")).toBe("; domain=.selestial.io");
    expect(cookieDomainFor("app.selestial.io")).toBe("; domain=.selestial.io");
    expect(cookieDomainFor("selestial-git-x.vercel.app")).toBe("");
    expect(cookieDomainFor("evilselestial.io")).toBe("");
  });

  it("is off until the setting is on", () => {
    expect(attributionCookieOn({})).toBe(false);
    delete process.env.NEXT_PUBLIC_ATTRIBUTION_COOKIE;
    rememberCampaign({ pathname: "/recruiter", search: CAMPAIGN, analytics: true, advertising: true, trackable: true });
    expect(doc.writes).toHaveLength(0);
  });

  it("stores nothing without a choice that allows it, and clears what was there when withdrawn", () => {
    rememberCampaign({ pathname: "/recruiter", search: CAMPAIGN, analytics: false, advertising: false, trackable: true });
    expect(doc.cookie).toBe("");
    rememberCampaign({ pathname: "/recruiter", search: CAMPAIGN, analytics: true, advertising: true, trackable: true });
    expect(readAttribution()?.first?.campaign).toBe("selestial_recruiter_39");
    rememberCampaign({ pathname: "/", search: "", analytics: false, advertising: false, trackable: true });
    expect(readAttribution()).toBeNull();
  });

  it("keeps the ad click id only under an advertising choice, and notes the choice for the workspace", () => {
    rememberCampaign({ pathname: "/recruiter", search: CAMPAIGN, analytics: true, advertising: false, trackable: true });
    expect(readAttribution()?.first?.fbclid).toBeUndefined();
    expect(readAttribution()?.consent?.ads).toBe(false);
    rememberCampaign({ pathname: "/recruiter", search: CAMPAIGN, analytics: true, advertising: true, trackable: true });
    expect(readAttribution()?.last?.fbclid).toBe("IwAR2F4-dbP0l7Mn1IawQQ");
    expect(doc.writes.at(-1)).toMatch(/domain=\.selestial\.io/);
    expect(doc.writes.at(-1)).toMatch(/SameSite=Lax; Secure/);
  });

  it("keeps the original source through a later direct visit, and never writes from a page where tracking can't run", () => {
    rememberCampaign({ pathname: "/recruiter", search: CAMPAIGN, analytics: true, advertising: true, trackable: true });
    rememberCampaign({ pathname: "/", search: "", analytics: true, advertising: true, trackable: true });
    rememberCampaign({ pathname: "/app/recruiter-start", search: "?utm_source=other&utm_campaign=x", analytics: true, advertising: true, trackable: false });
    const record = readAttribution();
    expect(record?.first?.campaign).toBe("selestial_recruiter_39");
    expect(record?.last?.campaign).toBe("selestial_recruiter_39");
  });

  it("hands the workspace Meta's ids only when advertising was allowed and no privacy signal is on now", () => {
    doc.cookie = "_fbp=fb.1.1700000000000.1234567890; Path=/";
    rememberCampaign({ pathname: "/recruiter", search: CAMPAIGN, analytics: true, advertising: true, trackable: true });
    expect(journeyArgs()).toMatchObject({ fbp: "fb.1.1700000000000.1234567890", consent: { ads: true }, userAgent: "Mozilla/5.0 Test" });
    Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 Test", globalPrivacyControl: true }, configurable: true });
    const withSignal = journeyArgs();
    expect(withSignal.fbp).toBeUndefined();
    expect(withSignal.first?.fbclid).toBeUndefined();
  });
});
