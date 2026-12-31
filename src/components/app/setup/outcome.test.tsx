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
const { proposalFrom } = await import("../../../../convex/lib/setup/proposal");

const empty = { priority: null, secondary: [], deferred: [], answers: {}, facts: {}, name: "Novara Cleaning", timezone: "America/New_York", methods: [], firstRequest: "" };
const accessOn = (plan: "operate" | "essentials", releases?: Record<string, string>) => outcomeAccess(AGENT_IDS.map((agent) => agentAccessFor({ plan }, agent, true, releases ? { releases: releases as never } : {})), []);

describe("Setup: what you want help with", () => {
  it("leads with the new heading, and offers all eight outcomes on Operate", () => {
    const page = renderToStaticMarkup(<OutcomeStep form={empty as never} update={() => undefined} access={accessOn("operate")} proposal={null} onLater={() => undefined} />);
    if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/setup-outcome.html`, page);
    expect(page).toContain("What should your team help with?");
    expect(page).toContain("Pick one to start.");
    for (const title of ["Answer leads and prepare quotes", "Hire cleaners", "Keep jobs covered", "Bring customers back", "Plan a campaign", "Find commercial clients", "Handle customer requests", "Check completed cleans"]) expect(page, title).toContain(title);
    expect(page).not.toContain("Not on a plan you can choose today");
  });

  it("names the plan an outcome needs, and keeps waitlisted outcomes off the main list", () => {
    const launch = renderToStaticMarkup(<OutcomeStep form={empty as never} update={() => undefined} access={accessOn("essentials")} proposal={null} onLater={() => undefined} />);
    expect(launch).toContain("Needs Operate");
    // What the plan covers leads; what needs a bigger one is folded under it, and open only when something in it is chosen.
    expect(launch).toContain("More with a bigger plan (5)");
    expect(launch.indexOf("Keep jobs covered")).toBeLessThan(launch.indexOf("More with a bigger plan"));
    expect(launch.indexOf("Plan a campaign")).toBeGreaterThan(launch.indexOf("More with a bigger plan"));
    expect(launch).not.toMatch(/<details[^>]* open=""/);
    const picked = renderToStaticMarkup(<OutcomeStep form={{ ...empty, priority: "sales", secondary: ["marketing"] } as never} update={() => undefined} access={accessOn("essentials")} proposal={null} onLater={() => undefined} />);
    expect(picked).toMatch(/<details[^>]* open=""/);
    expect(picked).toContain("1 chosen");
    const waitlisted = renderToStaticMarkup(<OutcomeStep form={empty as never} update={() => undefined} access={accessOn("essentials", { essentials: "public", operate: "retired", expand: "waitlist", enterprise: "waitlist" })} proposal={null} onLater={() => undefined} />);
    expect(waitlisted).toContain("Not on a plan you can choose today (5)");
  });

  it("shows what the Owner's words suggest, to confirm, and asks which outcome goes first", () => {
    const form = { ...empty, priority: "recruiter", secondary: ["sales"], firstRequest: "Hire three weekday cleaners in Baltimore and quote office jobs" };
    const page = renderToStaticMarkup(<OutcomeStep form={form as never} update={() => undefined} access={accessOn("operate")} proposal={proposalFrom(form.firstRequest, accessOn("operate"))} onLater={() => undefined} />);
    expect(page).toContain("3 openings");
    expect(page).toContain("Weekdays");
    expect(page).toContain("Baltimore");
    expect(page).toContain("Which first?");
    expect(page).toContain("set up the rest later");
  });

  it("explains each suggested agent with the Owner's own words, and marks the optional one", () => {
    const form = { ...empty, firstRequest: "We have six cleaners. I need more of my estimates to turn into biweekly customers." };
    const page = renderToStaticMarkup(<OutcomeStep form={form as never} update={() => undefined} access={accessOn("operate")} proposal={proposalFrom(form.firstRequest, accessOn("operate"))} onLater={() => undefined} />);
    expect(page).toContain("Because you wrote “estimates”.");
    expect(page).toContain("Because you wrote “biweekly customers”.");
    expect(page).toContain("Optional");
    expect(page).toContain("Every two weeks");
    expect(page).toContain("6 cleaners now");
    expect(page).toContain("without the optional one");
    // A reading of older words is never offered against newer ones.
    const stale = renderToStaticMarkup(<OutcomeStep form={{ ...form, firstRequest: "Something else" } as never} update={() => undefined} access={accessOn("operate")} proposal={proposalFrom(form.firstRequest, accessOn("operate"))} onLater={() => undefined} />);
    expect(stale).not.toContain("Because you wrote");
  });

  it("keeps an outcome set aside on the list, and takes it up again", () => {
    const form = { ...empty, priority: "sales", secondary: ["recruiter", "care"], deferred: ["care"] };
    const page = renderToStaticMarkup(<OutcomeStep form={form as never} update={() => undefined} access={accessOn("operate")} proposal={null} onLater={() => undefined} />);
    expect(page).toContain("Set aside for later");
    expect(page).toContain("Take it up now");
    expect(page).toContain("Nothing is prepared or bought for these");
  });
});

describe("Setup: review your workspace", () => {
  it("shows a private preview for every chosen outcome from the Owner's own details, with what's still open", async () => {
    const { PreviewDetail, SelectionPreview } = await import("./selection-preview");
    const { previewFor } = await import("../../../../convex/lib/setup/preview");
    const { NO_RECORDS } = await import("../../../../convex/lib/setup/path");
    const access = accessOn("operate");
    const content = previewFor({ company: "Novara Cleaning", priority: "recruiter", secondary: ["sales", "quality"], deferred: ["quality"], answers: { "hiring.role": "residential_cleaner", "hiring.openings": "3", "hiring.engagement": "contractor", "hiring.days": ["weekdays"], "hiring.payBasis": "share", "hiring.payAmount": "45", "hiring.payFrequency": "weekly" }, facts: { "company.location": "Baltimore, MD", "services.categories": ["residential", "commercial"] }, access, records: NO_RECORDS });
    const page = renderToStaticMarkup(<SelectionPreview preview={{ ...content, activate: null, ready: true, converted: false, current: true, revision: 3 } as never} stale={false} onEdit={() => undefined} onAside={() => undefined} />);
    if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/setup-preview.html`, page);
    // The sheets say only who, what and what's open; the preview itself opens from one.
    expect(page).not.toContain("Preview from your details");
    const detail = renderToStaticMarkup(<PreviewDetail row={content.selections[0] as never} onEdit={() => undefined} onAside={() => undefined} />);
    expect(detail).toContain("Preview from your details");
    expect(detail).not.toContain("Example");
    expect(detail).toContain("Independent contractor agreement: Residential cleaner");
    expect(detail).toContain("45% of the job price");
    expect(detail).toContain("decision still open");
    // Every choice has its own row, the one set aside included, and says so.
    for (const title of ["Hire cleaners", "Answer leads and prepare quotes", "Check completed cleans"]) expect(page, title).toContain(title);
    expect(page).toContain("Set aside");
    expect(page).toContain("thing still open");
  });
});

const review = (over: Record<string, unknown> = {}) => ({
  needsPlan: true, state: "covers_all", words: "Operate covers everything you chose.", current: null, needed: ["sales", "marketing"], deferred: [], unavailable: [], upgrading: false, billingReady: true, holdCents: 100, card: null,
  options: [
    { plan: "essentials", name: "Launch", monthlyCents: 14900, covers: ["sales"], leavesOut: ["marketing"], recommended: false, includedCredits: 1000, firstMonthlyCents: 14900, discountMonths: null, trialDays: null, dueTodayCents: 14900 },
    { plan: "operate", name: "Operate", monthlyCents: 29900, covers: ["sales", "marketing"], leavesOut: [], recommended: true, includedCredits: 3000, firstMonthlyCents: 24900, discountMonths: 3, trialDays: null, dueTodayCents: 24900 },
  ],
  ...over,
});

describe("Setup: the plan for the whole selection", () => {
  it("names what each plan covers and leaves out, what's due today, renewal and credits", async () => {
    const { PlanReview } = await import("./plan-review");
    const page = renderToStaticMarkup(<PlanReview review={review() as never} busy={false} onChoose={() => undefined} />);
    expect(page).toContain("Operate covers everything you chose.");
    expect(page).toContain("$249 a month for 3 months, then $299");
    expect(page).toContain("$249 due today, plus any sales tax.");
    expect(page).toContain("Renews every month until you cancel.");
    expect(page).toContain("3,000 AI credits a month");
    // The cheaper plan never drops an outcome without the Owner pressing exactly that.
    expect(page).toContain("(not included)");
    expect(page).toContain("Set aside Marketing, and choose Launch");
    // The hold is a check, never described as a charge or revenue.
    expect(page).toContain("A $1 hold checks your card and is released right away; it’s never charged.");
  });

  it("doesn't guess an upgrade's proration, and offers nothing when the plan already covers it", async () => {
    const { PlanReview } = await import("./plan-review");
    const page = renderToStaticMarkup(<PlanReview review={review({ upgrading: true, current: "essentials" }) as never} busy={false} onChoose={() => undefined} />);
    expect(page).toContain("Prorated for the days left this month. Billing shows the exact amount before you confirm.");
    expect(page).not.toContain("due today, plus");
    expect(renderToStaticMarkup(<PlanReview review={review({ needsPlan: false }) as never} busy={false} onChoose={() => undefined} />)).toBe("");
  });
});

describe("Setup: a purchase being confirmed", () => {
  const nothing = () => undefined;
  const at = (state: string, words: string, over: Record<string, unknown> = {}) => ({ intentId: "i1", plan: "operate", planName: "Operate", startedAt: 0, note: null, url: null, approval: false, hosted: false, state, words, ...over });
  it("never offers another purchase while one is confirming, and offers a build without paying again", async () => {
    const { PurchaseStatus, PENDING } = await import("./purchase");
    const show = (purchase: unknown, exhausted = false) => renderToStaticMarkup(<PurchaseStatus purchase={purchase as never} checking={false} exhausted={exhausted} problem={null} busy={false} onCheck={nothing} onBuild={nothing} onOpen={nothing} onReview={nothing} onDismiss={nothing} />);
    const confirming = show(at("confirming", "Payment received. We're confirming your access."));
    expect(confirming).toContain("Payment received. We&#x27;re confirming your access.");
    expect(confirming).toContain("Check again");
    expect(confirming).not.toContain("Try again");
    expect(show(at("confirming", "Payment received. We're confirming your access."), true)).toContain("Please don’t buy it again.");
    const resume = show(at("resume", "Your plan is active, and your workspace couldn't be built yet. Retry setup."));
    expect(resume).toContain("Retry setup");
    expect(resume).toContain("There’s nothing more to pay.");
    // Closed while it still waits for a card: one way back to it, and never another purchase beside it.
    const card = show(at("card", "Add a card to continue. Nothing has been charged."));
    expect(card).toContain("Finish starting Operate");
    expect(show(at("built", "Operate is active."))).toBe("");
    expect(PENDING).toContain("building");
  });
});
