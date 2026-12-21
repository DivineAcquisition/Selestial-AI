import { writeFileSync } from "node:fs";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/setup", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null }));
vi.mock("./website-panel", () => ({ WebsitePanel: () => null }));

const { OutcomeStep } = await import("./steps");
const { agentAccessFor } = await import("../../../../convex/lib/billing/entitlements");
const { AGENT_IDS } = await import("../../../../convex/lib/billing/publicCatalog");
const { outcomeAccess } = await import("../../../../convex/lib/setup/outcomes");

const empty = { priority: null, secondary: [], answers: {}, facts: {}, name: "Novara Cleaning", timezone: "America/New_York", methods: [], firstRequest: "" };
const accessOn = (plan: "operate" | "essentials", releases?: Record<string, string>) => outcomeAccess(AGENT_IDS.map((agent) => agentAccessFor({ plan }, agent, true, releases ? { releases: releases as never } : {})), []);

describe("Setup: what you want help with", () => {
  it("leads with the new heading, and offers all eight outcomes on Operate", () => {
    const page = renderToStaticMarkup(<OutcomeStep form={empty as never} update={() => undefined} access={accessOn("operate")} onLater={() => undefined} />);
    if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/setup-outcome.html`, page);
    expect(page).toContain("Let’s set up your AI office team.");
    expect(page).toContain("Choose what you want help with first. We’ll use your answers to prepare work you can review.");
    for (const title of ["Answer leads and prepare quotes", "Hire cleaners", "Keep jobs covered", "Bring customers back", "Plan a campaign", "Find commercial clients", "Handle customer requests", "Check completed cleans"]) expect(page, title).toContain(title);
    expect(page).not.toContain("Not on a plan you can choose today");
  });

  it("names the plan an outcome needs, and keeps waitlisted outcomes off the main list", () => {
    const launch = renderToStaticMarkup(<OutcomeStep form={empty as never} update={() => undefined} access={accessOn("essentials")} onLater={() => undefined} />);
    expect(launch).toContain("Needs Operate");
    const waitlisted = renderToStaticMarkup(<OutcomeStep form={empty as never} update={() => undefined} access={accessOn("essentials", { essentials: "public", operate: "retired", expand: "waitlist", enterprise: "waitlist" })} onLater={() => undefined} />);
    expect(waitlisted).toContain("Not on a plan you can choose today (5)");
  });

  it("shows the Baltimore request as chips to confirm, and asks which outcome goes first", () => {
    const form = { ...empty, priority: "recruiter", secondary: ["sales"], firstRequest: "Hire three weekday cleaners in Baltimore and quote office jobs" };
    const page = renderToStaticMarkup(<OutcomeStep form={form as never} update={() => undefined} access={accessOn("operate")} onLater={() => undefined} />);
    expect(page).toContain("3 openings");
    expect(page).toContain("Weekdays");
    expect(page).toContain("Baltimore");
    expect(page).toContain("Which should we prepare first?");
    expect(page).toContain("set up the rest later");
  });
});
