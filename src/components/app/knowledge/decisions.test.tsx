/**
 * Decision review (Company knowledge) and Staff › Learning, rendered with fictional data the way their queries
 * return it. What each role sees: the Owner brings in history; a Manager reviews and corrects but cannot import;
 * Office has no Decision review tab (and the server refuses its reads: convex/learning.test.ts). Staff see synthetic
 * runs and counts, never a company's content.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import type { Id } from "../../../../convex/_generated/dataModel";
import { measureAreas } from "../../../../convex/lib/learning/agents";
import { OUTCOME_CATEGORIES, QUOTE_TRIAL_PLAN } from "../../../../convex/lib/learning/cases";
import { COMPANY_RECORD_FITTING, noticeDiscrepancies, privacyPosition } from "../../../../convex/lib/learning/dataUse";
import { QUOTE_CASES } from "../../../../convex/lib/learning/fixtures/quoteCases";
import { compare } from "../../../../convex/lib/learning/harness";
import { baselinePolicy, candidatePolicy } from "../../../../convex/lib/learning/quoteFollowUp";

let data: Record<string, unknown> = {};
let pathname = "/app/knowledge/decisions";

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { DecisionReview } = await import("@/components/app/knowledge/decisions");
const { KnowledgeLayout } = await import("@/components/app/knowledge/layout");
const { LearningPanel } = await import("@/components/staff/learning");

const companyId = "company1" as Id<"companies">;
const as = (role: Role, node: React.ReactNode) => renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Brightway Home Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);

const report = {
  dataUse: { privacy: privacyPosition(), fitting: COMPANY_RECORD_FITTING },
  imports: [
    { id: "i1", source: "highlevel", entity: "quote", fileName: "quotes-2026.csv", status: "committed", rows: 120, cursor: 120, written: 118, unchanged: 0, corrected: 0, skipped: 2, batches: 1, timezone: "America/Chicago", currency: "USD", purpose: "review_decision", authority: "Our own HighLevel export.", retainUntil: Date.UTC(2028, 11, 1), lastError: null, withdrawal: null, createdAt: 1, committedAt: 2 },
  ],
  cases: { total: 1, tally: OUTCOME_CATEGORIES.map((category) => ({ category, count: category === "still_open" ? 1 : 0 })), legacy: 0 },
  history: { quotes: 118, tally: OUTCOME_CATEGORIES.map((category) => ({ category, count: category === "accepted" ? 40 : 0 })), unevaluable: 12, labor: 0 },
  agents: measureAreas([], "company"),
  corrections: 0,
  trial: { plan: QUOTE_TRIAL_PLAN, running: false },
};
const cases = [{ id: "case1", label: "Maria: Deep clean reminder 1", asOf: Date.UTC(2026, 11, 10), origin: "live", action: "send_reminder", reasonCodes: ["reminder_due"], flags: ["reach_read_now"], category: "still_open", corrections: 0 }];

beforeEach(() => {
  pathname = "/app/knowledge/decisions";
  data = { "learning:report": report, "learning:cases": cases, "knowledgeBase:workspace": { started: true, collections: [], archivedCollections: [], approved: 0, total: 0, needsReview: 0, blocking: 0, canApprove: true, canManageSources: true, role: "owner", readers: [], kinds: [], accessLevels: [] } };
});

describe("Company knowledge › Decision review", () => {
  it("lets the Owner bring in history, with the data-use boundary stated", () => {
    const html = as("owner", <DecisionReview />);
    expect(html).toContain("Bring in a history file");
    expect(html).toContain("Withdraw and remove");
    expect(html).toContain("Model training on company records is off");
    expect(html).toContain("quotes-2026.csv");
    // Agents with no outcome evidence say so instead of showing 0%.
    expect(html).toContain("Not measured: no outcome evidence is recorded for this agent.");
    expect(html).not.toMatch(/>0%/);
    expect(html).toContain("is not running");
  });

  it("lets a Manager review and correct decisions, but not import history", () => {
    const html = as("manager", <DecisionReview />);
    expect(html).toContain("Quote reminder decisions");
    expect(html).toContain("Maria: Deep clean reminder 1");
    expect(html).not.toContain("Bring in a history file");
    expect(html).not.toContain("Withdraw and remove");
    expect(html).toContain("Only the Owner brings in history");
  });

  it("is not offered to Office", () => {
    const office = as("office", <KnowledgeLayout>child</KnowledgeLayout>);
    expect(office).not.toContain("Decision review");
    expect(as("manager", <KnowledgeLayout>child</KnowledgeLayout>)).toContain("Decision review");
  });
});

describe("Staff › Learning", () => {
  it("shows baseline and candidate on the same held-out cases, release conditions, and every agent with gaps marked", () => {
    const heldout = compare(baselinePolicy, candidatePolicy, QUOTE_CASES, "heldout");
    data = {
      "learningStaff:overview": {
        runs: [{ id: "r1", workflow: "quote_follow_up", status: "proposed", harnessVersion: "h", fixtureVersion: "f", baseline: baselinePolicy.version, candidate: candidatePolicy.version, split: "heldout", report: { heldout }, note: null, createdAt: 1, decidedAt: null, offlineCostMicros: 0 }],
        current: null,
        previous: null,
        guidance: [],
        datasets: [],
        agents: measureAreas([], "platform"),
        dataUse: { privacy: privacyPosition(), fitting: COMPANY_RECORD_FITTING, discrepancies: noticeDiscrepancies((env) => env === "ANTHROPIC_API_KEY") },
      },
    };
    const html = renderToStaticMarkup(<LearningPanel />);
    expect(html).toContain("Production rules");
    expect(html).toContain("Candidate");
    expect(html).toContain("unauthorized sends");
    expect(html).toContain("Approve");
    expect(html).toContain("Finance / Home");
    expect(html).toContain("Provider paths configured here that the notice does not describe");
    expect(html).not.toContain("Brightway");
  });
});
