/** @vitest-environment edge-runtime */
/** Prospector on the sandbox (convex/lib/presenter/prospectorSandbox.ts): contacts can be tried with nothing spent and nobody real involved. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { simulatesHunter } from "./lib/presenter/identity";
import { hunterDiscover, hunterDomainSearch, hunterEmailFinder, hunterEnrichCompany, hunterStatus, hunterVerify } from "./lib/prospector/providers/hunter";

const SANDBOX = { CONVEX_CLOUD_URL: "https://quiet-sandbox-456.convex.cloud", SANDBOX: "on", SANDBOX_DEPLOYMENT: "quiet-sandbox-456" };

describe("Hunter on the sandbox", () => {
  const reached: string[] = [];
  beforeEach(() => {
    reached.length = 0;
    for (const [name, value] of Object.entries(SANDBOX)) vi.stubEnv(name, value);
    vi.stubEnv("HUNTER_API_KEY", "a-real-looking-key");
    vi.stubGlobal("fetch", async (input: string) => (reached.push(input), new Response("{}", { status: 500 })));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("finds invented people, each case on request, and reaches nothing", async () => {
    expect(hunterStatus()).toMatchObject({ state: "available", words: expect.stringContaining("Simulated on the sandbox") });
    const found = await hunterDiscover({ keywords: ["dental offices"], places: [{ state: "MD", city: "Rockville" }], limit: 5 } as never);
    expect(found).toMatchObject({ kind: "ok" });
    const domains = (found as { companies: { domain: string }[] }).companies.map((row) => row.domain);
    expect(domains).toHaveLength(5);
    expect(domains.every((domain) => domain.endsWith("-rockville.example"))).toBe(true);
    expect(await hunterEnrichCompany(domains[0]!)).toMatchObject({ kind: "ok", company: { name: "Maple Dental Offices", address: { city: "Rockville", state: "MD", postalCode: "20850" } } });
    const people = (await hunterDomainSearch(domains[0]!)) as { people: { email: string }[] };
    expect(people.people[0]!.email).toMatch(/@maple-dental-offices-rockville\.example$/);
    expect(await hunterVerify(people.people[0]!.email)).toMatchObject({ status: "valid" });
    expect(await hunterDomainSearch("nobody-here.example")).toMatchObject({ kind: "none" });
    expect(await hunterVerify("a@unsure.example")).toMatchObject({ status: "unknown" });
    expect(await hunterVerify("a@invalid.example")).toMatchObject({ status: "invalid" });
    expect(await hunterDomainSearch("busy.example")).toMatchObject({ kind: "failure", state: "quota_exhausted" });
    expect(await hunterDomainSearch("down.example")).toMatchObject({ kind: "failure", state: "temporarily_unavailable", retry: true });
    expect(reached).toEqual([]);
  });

  it("never invents a person at a real business", async () => {
    expect(await hunterDomainSearch("harbordental.com")).toMatchObject({ kind: "none" });
    expect(await hunterEmailFinder("harbordental.com", "Jordan", "Reyes")).toMatchObject({ kind: "none" });
    expect(await hunterVerify("jordan@harbordental.com")).toMatchObject({ status: "unknown" });
    expect(await hunterEnrichCompany("harbordental.com")).toMatchObject({ kind: "not_found" });
    expect(reached).toEqual([]);
  });

  it("is only ever the sandbox's, and stops when a Founder turns Hunter's host on", async () => {
    vi.stubEnv("SANDBOX_ALLOWED_HOSTS", "api.hunter.io");
    expect(simulatesHunter()).toBe(false);
    expect(hunterStatus()).toMatchObject({ state: "awaiting_access" });
    vi.stubEnv("SANDBOX_ALLOWED_HOSTS", "");
    expect(simulatesHunter()).toBe(true);
    for (const name of Object.keys(SANDBOX).slice(1)) vi.stubEnv(name, "");
    expect(simulatesHunter()).toBe(false);
    expect(hunterStatus()).toMatchObject({ state: "awaiting_access" });
  });
});
