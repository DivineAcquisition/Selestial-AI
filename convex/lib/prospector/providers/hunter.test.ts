/**
 * Hunter's adapter (convex/lib/prospector/providers/hunter.ts): what each answer becomes, what is charged, and that a
 * person who asked Hunter to remove their data is never treated as found. Every answer is a fixture on a `.example`
 * domain; nothing here reaches Hunter.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { splitName } from "../contacts";
import { hunterAccount, hunterCombinedEnrich, hunterEmailFinder, hunterPersonEnrich } from "./hunter";
import { setProspectorTransportForTests } from "./transport";

type Seen = { url: URL; headers: Headers };

function answer(status: number, body: unknown, credits?: string) {
  const seen: Seen[] = [];
  setProspectorTransportForTests(async (url, init) => {
    seen.push({ url: new URL(url), headers: new Headers(init.headers) });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...(credits ? { "X-Credits-Used": credits } : {}) } });
  });
  return seen;
}

describe("Hunter adapter", () => {
  beforeEach(() => {
    process.env.HUNTER_API_KEY = "hunter-fixture-key";
    process.env.HUNTER_PLATFORM_USE = "approved";
  });
  afterEach(() => {
    setProspectorTransportForTests(null);
    delete process.env.HUNTER_API_KEY;
    delete process.env.HUNTER_PLATFORM_USE;
    delete process.env.HUNTER_CREDIT_COST_MICROS;
  });

  it("Email Finder: a found address, its provenance and Hunter's own check, with the key in a header", async () => {
    process.env.HUNTER_CREDIT_COST_MICROS = "50000";
    const seen = answer(200, { data: { email: "Dana.Wells@Birch-Offices.example", first_name: "Dana", last_name: "Wells", position: "Office Manager", score: 91, provenance: "found", verification: { status: "valid", date: "2026-12-01" } } }, "1");
    const result = await hunterEmailFinder("birch-offices.example", "Dana", "Wells");
    expect(result).toEqual({
      kind: "ok",
      person: { firstName: "Dana", lastName: "Wells", email: "dana.wells@birch-offices.example", position: "Office Manager", confidence: 91, provenance: "found", verification: { status: "valid", date: "2026-12-01" } },
      providerUnits: 1,
      costMicros: 50000,
    });
    expect(seen[0]!.url.pathname).toBe("/v2/email-finder");
    expect(Object.fromEntries(seen[0]!.url.searchParams)).toEqual({ domain: "birch-offices.example", first_name: "Dana", last_name: "Wells" });
    expect(seen[0]!.url.search).not.toContain("hunter-fixture-key");
    expect(seen[0]!.headers.get("X-API-KEY")).toBe("hunter-fixture-key");
  });

  it("Email Finder: an address built from the pattern is inferred; no address costs nothing; a claimed person is never found", async () => {
    answer(200, { data: { email: "lee@elm-suites.example", score: 40, sources: [] } }, "1");
    expect(await hunterEmailFinder("elm-suites.example", "Lee", "Park")).toMatchObject({ kind: "ok", person: { provenance: "inferred" } });
    answer(200, { data: { email: "lee@elm-suites.example", sources: [{ uri: "https://elm-suites.example/team" }] } }, "1");
    expect(await hunterEmailFinder("elm-suites.example", "Lee", "Park")).toMatchObject({ kind: "ok", person: { provenance: "found" } });
    answer(200, { data: { email: null } });
    expect(await hunterEmailFinder("elm-suites.example", "Lee", "Park")).toMatchObject({ kind: "none", providerUnits: 0 });
    answer(451, { errors: [{ id: "claimed_email" }] });
    expect(await hunterEmailFinder("willow-hall.example", "Robin", "Hale")).toEqual({ kind: "claimed" });
    answer(429, { errors: [{ id: "too_many_requests" }] });
    expect(await hunterEmailFinder("elm-suites.example", "Lee", "Park")).toMatchObject({ kind: "failure", retry: true });
  });

  it("makes no call before Selestial's platform use is approved", async () => {
    delete process.env.HUNTER_PLATFORM_USE;
    const seen = answer(200, { data: {} });
    expect(await hunterEmailFinder("birch-offices.example", "Dana", "Wells")).toMatchObject({ kind: "failure" });
    expect(await hunterPersonEnrich("dana.wells@birch-offices.example")).toMatchObject({ kind: "failure" });
    expect(seen).toHaveLength(0);
  });

  it("Person and Combined Enrichment: who an address belongs to and where they work", async () => {
    const person = { name: { givenName: "Chris", familyName: "Moss" }, employment: { domain: "Oak-Center.example", name: "Oak Center", title: "Facilities Director", role: "operations", seniority: "director" } };
    answer(200, { data: person }, "0.2");
    expect(await hunterPersonEnrich("chris@oak-center.example")).toMatchObject({
      kind: "ok",
      person: { firstName: "Chris", lastName: "Moss", title: "Facilities Director", role: "operations", seniority: "director", domain: "oak-center.example", company: "Oak Center" },
      providerUnits: 0.2,
    });
    answer(404, { errors: [{ id: "not_found" }] });
    expect(await hunterPersonEnrich("nobody@oak-center.example")).toEqual({ kind: "not_found", providerUnits: 0 });
    answer(451, { errors: [{ id: "claimed_email" }] });
    expect(await hunterPersonEnrich("robin.hale@willow-hall.example")).toEqual({ kind: "claimed" });

    answer(200, { data: { person, company: { name: "Oak Center", geo: { city: "Austin", stateCode: "TX", postalCode: "78702" }, metrics: { employeesCount: 30 } } } }, "0.2");
    expect(await hunterCombinedEnrich("chris@oak-center.example")).toMatchObject({ kind: "ok", person: { title: "Facilities Director" }, company: { name: "Oak Center", domain: "oak-center.example", employees: 30 } });
  });

  it("Account: free, readable before platform approval, and says what's left", async () => {
    delete process.env.HUNTER_PLATFORM_USE;
    const seen = answer(200, { data: { plan_name: "Free", reset_date: "2027-01-08", requests: { credits: { used: 2, available: 50 } } } });
    expect(await hunterAccount()).toMatchObject({ kind: "ok", plan: "Free", resetDate: "2027-01-08", credits: { used: 2, available: 50 } });
    expect(seen[0]!.url.pathname).toBe("/v2/account");
    delete process.env.HUNTER_API_KEY;
    expect(await hunterAccount()).toMatchObject({ kind: "failure", state: "not_configured" });
  });
});

describe("splitName", () => {
  it("reads a person's first and last name from how lists write them", () => {
    expect(splitName("Dana Wells")).toEqual({ firstName: "Dana", lastName: "Wells" });
    expect(splitName("Wells, Dana")).toEqual({ firstName: "Dana", lastName: "Wells" });
    expect(splitName("Dr. Dana  M. Wells Jr.")).toEqual({ firstName: "Dana", lastName: "Wells" });
    expect(splitName("María O'Neil-Ruiz")).toEqual({ firstName: "María", lastName: "O'Neil-Ruiz" });
  });

  it("looks up no one from a name it can't read as a person", () => {
    for (const text of [undefined, "", "Dana", "Front Desk 2", "info@birch-offices.example", "Ops / Facilities"]) expect(splitName(text)).toBeNull();
  });
});
