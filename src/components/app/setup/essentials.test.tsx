import { writeFileSync } from "node:fs";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/setup", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null }));
vi.mock("./website-panel", () => ({ WebsitePanel: () => null }));

const { EssentialsStep } = await import("./steps");

const form = { priority: "recruiter" as const, secondary: [], deferred: [], answers: {}, facts: { "company.location": "Austin, TX" }, name: "Bright Homes", timezone: "America/Chicago", methods: [], firstRequest: "" };
function render(location: { value: string; state: string } | null, timezone = "America/Chicago") {
  const view = { company: { name: "Bright Homes", timezone }, facts: location ? { "company.location": location } : {} };
  return renderToStaticMarkup(<EssentialsStep view={view as never} form={{ ...form, timezone }} update={() => undefined} />);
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
});
