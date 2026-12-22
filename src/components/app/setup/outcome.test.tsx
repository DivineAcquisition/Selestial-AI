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

describe("Setup: here's what your team can prepare", () => {
  it("shows the Owner's own preview, labeled Preview, with decisions and the plan to activate", async () => {
    const { TeamPreviewPanel, PlanStep } = await import("./steps");
    const { previewFor } = await import("../../../../convex/lib/setup/preview");
    const access = accessOn("operate");
    const content = previewFor({ company: "Novara Cleaning", priority: "recruiter", secondary: ["sales", "quality"], answers: { "hiring.role": "residential_cleaner", "hiring.openings": "3", "hiring.engagement": "contractor", "hiring.days": ["weekdays"], "hiring.payBasis": "share", "hiring.payAmount": "45", "hiring.payFrequency": "weekly" }, facts: { "company.location": "Baltimore, MD", "services.categories": ["residential", "commercial"] }, access });
    const page = renderToStaticMarkup(
      <>
        <TeamPreviewPanel preview={{ ...content, activate: { id: "operate", name: "Operate", monthlyCents: 34900 }, ready: false, converted: false, current: true }} onEdit={() => undefined} />
        <PlanStep plan={{ name: "Operate", monthlyCents: 34900 }} returning={false} />
      </>,
    );
    if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/setup-preview.html`, page);
    expect(page).toContain("Here’s what your team can prepare");
    expect(page).toContain(">Preview<");
    expect(page).not.toContain("Example");
    expect(page).toContain("Independent contractor agreement: Residential cleaner");
    expect(page).toContain("Pay: 45% of the job price, paid weekly");
    expect(page).toContain("1 decision for you");
    expect(page).toContain("Check completed cleans");
    expect(page).toContain("Activate Operate to build this");
    expect(page).toContain("$349 a month before any offer");
    expect(page).toContain("never charged");
  });
});
