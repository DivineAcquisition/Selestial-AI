import { writeFileSync } from "node:fs";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/setup", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null }));

const { EssentialsStep } = await import("./steps");

const form = { priority: "recruiter" as const, secondary: [], deferred: [], answers: {}, facts: { "company.location": "Austin, TX" }, name: "Bright Homes", timezone: "America/Chicago", methods: [], firstRequest: "" };
const site = { read: null, loading: false, saved: "", none: false, reading: false, busy: false, error: null, confirm: null, found: [], answered: false, values: {} };
function render(location: { value: string; state: string } | null, timezone = "America/Chicago", part: "website" | "place" | "kinds" = "place", website: object = {}) {
  const view = { company: { name: "Bright Homes", timezone }, facts: location ? { "company.location": location } : {} };
  return renderToStaticMarkup(<EssentialsStep part={part} view={view as never} form={{ ...form, timezone, facts: location?.state === "confirmed" ? { "company.location": location.value } : {} }} update={() => undefined} website={{ ...site, ...website } as never} />);
}

describe("Setup essentials", () => {
  it("shows the name, time zone and a confirmed location to confirm, not to type again", () => {
    const page = render({ value: "Austin, TX", state: "confirmed" });
    if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/setup-essentials.html`, page);
    expect(page).toContain("Change company name");
    expect(page).toContain("Change time zone");
    expect(page).toContain("Change where you&#x27;re based");
    expect(page).not.toContain('id="setup-timezone"');
    expect(page).not.toContain('placeholder="Austin, TX"');
  });

  it("asks for a location only found elsewhere, and a missing time zone", () => {
    const page = render({ value: "Austin, TX", state: "found" }, "");
    expect(page).toContain('placeholder="Austin, TX"');
    expect(page).toContain('id="setup-timezone"');
  });

  it("offers a website or the answer that there isn't one, and says what a read found in plain words", () => {
    const asked = render(null, undefined, "website");
    expect(asked).toContain("What’s your website?");
    expect(asked).toMatch(/role="checkbox" aria-checked="false"[^>]*>.*I don’t have a website/);
    expect(render(null, undefined, "website", { none: true, answered: true })).toContain('aria-checked="true"');
    const found = [
      { key: "company.location", label: "Where you’re based", value: "Austin, TX", theirs: null },
      { key: "company.areas", label: "Areas", value: "Austin, TX, Round Rock, TX, Cedar Park, TX", theirs: null },
      { key: "services.categories", label: "What you clean", value: ["residential", "commercial"], theirs: null },
    ];
    const read = { status: "ready", read: 22, known: 22, left: null, pages: [], unread: [] };
    const page = render(null, undefined, "website", { found, read, saved: "maple.com", answered: true });
    for (const words of ["Austin, TX", "Homes and Offices", "Austin, TX, Round Rock, TX and 1 more", "Read all 22 pages."]) expect(page).toContain(words);
    // Once there are facts to confirm, "I don't have a website" is out of the way.
    expect(page).not.toContain("I don’t have a website");
    // Reaching the limit is said, never passed off as the whole site.
    expect(render(null, undefined, "website", { found, read: { ...read, read: 200, known: 951, left: { limit: 751, robots: 0 } }, answered: true })).toContain("Read the 200 most useful of 951 pages.");
  });

  it("offers what the website said later, on the screens it belongs to, and never uses it by itself", () => {
    const found = [{ key: "company.location", label: "", value: "Austin, TX", theirs: null }, { key: "services.categories", label: "", value: ["residential"], theirs: null }];
    expect(render(null, undefined, "place", { found })).toContain("Use Austin, TX, from your website");
    const kinds = render(null, undefined, "kinds", { found });
    expect(kinds).toContain("Use Homes, from your website");
    expect(kinds).not.toMatch(/<button type="button" role="checkbox" aria-checked="true"/);
    expect(kinds.match(/<button type="button" role="checkbox"/g)).toHaveLength(6);
  });
});

describe("commercial questions in setup", () => {
  const kinds = (facts: Record<string, string | string[]>) => renderToStaticMarkup(<EssentialsStep part="kinds" view={{ company: { name: "Bright Homes", timezone: "America/Chicago" }, facts: {} } as never} form={{ ...form, facts } as never} update={() => undefined} website={site as never} />);
  it("asks only companies that clean offices, and recommends the smallest plan that covers the answers", () => {
    expect(kinds({ "services.categories": ["residential"] })).not.toContain("Your commercial work");
    const page = kinds({ "services.categories": ["residential", "commercial"], "commercial.stage": "first", "commercial.needs": ["estimates", "supervisors"] });
    expect(page).toContain("2 of 7 answered");
    expect(page).toContain("Operate covers this.");
    expect(page).toContain("Not available yet: supervisors who see only their sites.");
    expect(kinds({ "services.categories": ["commercial"], "commercial.stage": "managing" })).toContain("Launch covers this.");
  });
});
