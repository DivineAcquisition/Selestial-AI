/**
 * Plan & usage › Impact over hand-written answers shaped like impact.view's and impact.activity's. It must call
 * estimates estimates, never "time saved", "savings", "ROI" or "net profit", show unavailable instead of zero,
 * keep payments and attributed cost apart, leave the comparison out when either side is incomplete, and state a
 * negative difference neutrally.
 *
 * With VISUAL_OUT set, each state is also written as HTML there, to be looked at with the built styles.
 */
import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const NOW = Date.UTC(2026, 11, 4, 18, 0);
const DAY = 86_400_000;
let answer: unknown = null;
let rows: unknown[] = [];
let search = "tab=impact";
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" || getFunctionName(ref) !== "impact:view" ? undefined : answer),
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "impact:activity" ? { results: rows, status: rows.length >= 2 ? "CanLoadMore" : "Exhausted", loadMore: () => undefined } : { results: [], status: "Exhausted", loadMore: () => undefined }),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => "/app/settings/billing",
}));

const { ImpactTab } = await import("./impact");

const task = (id: string, label: string, kind: "activity" | "outcome", quantity: number, minutes: number, includedIn: string | null = null) => ({
  id,
  label,
  kind,
  quantity,
  minutes: includedIn ? 0 : minutes,
  hours: includedIn ? 0 : Math.round(((quantity * minutes) / 60) * 10) / 10,
  laborCents: includedIn ? 0 : Math.round((quantity * minutes * 2500) / 60),
  includedIn,
});

const assumptions = {
  mode: "in_force" as const,
  version: null,
  effectiveAt: null,
  currentVersion: null,
  newerExists: false,
  registryVersion: "impact-2026-12-v1",
  rates: [{ role: "office", label: "Office and coordination time", cents: 2323, defaultCents: 2323, rationale: "Starts at the US median wage.", source: { label: "BLS", url: "https://www.bls.gov/ooh/office-and-administrative-support/secretaries-and-administrative-assistants.htm" } }],
  pay: [
    { role: "office", label: "Office staff (scheduling, messages, hiring admin)", cents: 2323, entered: false, defaultCents: 2323, source: { label: "BLS", url: "https://www.bls.gov/ooh/office-and-administrative-support/secretaries-and-administrative-assistants.htm" }, used: true },
    { role: "creative", label: "Design and content (images and videos)", cents: 3027, entered: false, defaultCents: 3027, source: { label: "BLS", url: "https://www.bls.gov/ooh/arts-and-design/graphic-designers.htm" }, used: false },
  ],
  tasks: [{ id: "dispatch.visit_staffed", agent: "dispatch", agentName: "Dispatch", label: "Visits staffed", kind: "outcome", minutes: 12, defaultMinutes: 12, role: "office", rationale: "Offering and confirming a visit by hand.", eligible: "A cleaner accepted.", countedOnce: "Once per visit.", includedIn: null, editable: true, reviewIncluded: true }],
  excluded: ["Failed, canceled, expired, pending and duplicate work."],
  limits: { maxMinutes: 240, maxRateCents: 20000 },
  history: [],
};

function view(overrides: Record<string, unknown> = {}) {
  const dispatch = [task("dispatch.visit_staffed", "Visits staffed", "outcome", 38, 12), task("dispatch.cleaner_message", "Messages to cleaners", "activity", 120, 0, "Visits staffed")];
  const recruiter = [task("recruiter.applicant_message", "Applicant messages delivered", "activity", 60, 3), task("recruiter.interview_scheduled", "Interviews scheduled", "outcome", 9, 15)];
  return {
    period: { kind: "current_cycle", from: NOW - 20 * DAY, to: NOW, partial: true, basis: "billing_cycle", timezone: "America/Chicago", notice: null },
    cycles: null,
    coverage: { readThrough: NOW - 6 * 60_000, backfilling: false, complete: true, lastRunAt: NOW, truncated: false },
    overview: { quantity: 227, outcomes: 47, hours: 12.8, laborCents: 31875 },
    agents: [
      { agent: "dispatch", name: "Dispatch", avatar: "dispatch", page: "/app/agents/dispatch", hasAgentNow: true, hours: 7.6, laborCents: 19000, tasks: dispatch },
      { agent: "recruiter", name: "Recruiter", avatar: "recruiter", page: "/app/agents/recruiter", hasAgentNow: true, hours: 5.3, laborCents: 13125, tasks: recruiter },
    ],
    spending: {
      available: true,
      currency: "usd",
      payments: { totalCents: 19900, planCents: 19900, creditTopUpCents: 0, messagingTopUpCents: 0, otherCents: 0, refundsCents: 0, invoiceCount: 1 },
      attributed: { reliable: true, totalCents: 14388, planCents: 13267, messagingUsedCents: 1121, method: "Each plan invoice is spread evenly over the month it pays for.", missing: [] },
      discountsCents: 0,
      notes: ["Invoice totals include sales tax where it was charged; billing's copy doesn't list tax separately."],
      comparisonBasis: "attributed",
    },
    comparison: { basis: "attributed", laborCents: 31875, costCents: 14388, differenceCents: 17487 },
    assumptions,
    nextSteps: [{ id: "interviews", title: "Add interview availability", detail: "No open interview times are ahead.", href: "/app/agents/recruiter/interviews" }],
    ...overrides,
  };
}

function html() {
  return renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role: "owner" }}>
      <div className="@container/main mx-auto max-w-5xl p-4 sm:p-6">
        <ImpactTab />
      </div>
    </CompanyProvider>,
  );
}

function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/${name}.html`, markup);
}

const FORBIDDEN = /time saved|saved you|you saved|savings of|\bROI\b|net profit|replaced an employee|guaranteed/i;
const allowedGuarantee = (page: string) => page.replace(/not guaranteed savings or a return on investment/g, "");

describe("Your AI team's impact", () => {
  it("shows the work, the estimate as an estimate, both spending figures and a labelled comparison", () => {
    answer = view();
    rows = [
      { id: "w1", completedAt: NOW - 3_600_000, agent: "dispatch", agentName: "Dispatch", what: "Visit staffed", kind: "outcome", subject: "Visit for Dana Reyes", minutes: 12, includedIn: null, path: "/app/agents/dispatch/live-jobs" },
      { id: "w2", completedAt: NOW - 7_200_000, agent: "recruiter", agentName: "Recruiter", what: "Interview reminder delivered", kind: "activity", subject: "Jordan Lee", minutes: null, includedIn: "Interviews scheduled", path: "/app/agents/recruiter/applicants?open=a1" },
    ];
    const page = html();
    keep("impact", page);
    for (const text of [
      "Your AI team&#x27;s impact",
      "See the work your agents completed and the estimated effort it would take to handle it manually.",
      "Current cycle",
      "America/Chicago",
      "In progress: figures so far",
      "Completed work",
      "227",
      "47 verified outcomes",
      "Estimated human hours",
      "12.8 h",
      "Estimate, from your assumptions",
      "Estimated equivalent labor cost",
      "$318.75",
      "Selestial spending",
      "$143.88",
      "Cost attributed to this period",
      "Payments made",
      "$199",
      "Verified outcomes",
      "Activity",
      "Part of visits staffed",
      "See supporting activity",
      "Estimated labor and what you paid",
      "$174.87 more than the cost attributed to this period",
      "not guaranteed savings or a return on investment",
      "See and adjust the assumptions",
      "Supporting activity",
      "Visit for Dana Reyes",
      "Included",
      "Show more",
      "Add interview availability",
      "What you pay your staff",
      "Office staff (scheduling, messages, hiring admin)",
      "23.23",
      "Bureau of Labor Statistics",
      "Save what I pay",
    ])
      expect(page, text).toContain(text);
    expect(allowedGuarantee(page)).not.toMatch(FORBIDDEN);
    // Design pay is asked for only when there is design work to price.
    expect(page).not.toContain("Design and content (images and videos)");
  });

  it("states a lower estimate neutrally", () => {
    answer = view({ comparison: { basis: "attributed", laborCents: 9000, costCents: 14388, differenceCents: -5388 } });
    const page = html();
    keep("impact-lower", page);
    expect(page).toContain("$53.88 less than the cost attributed to this period");
    expect(allowedGuarantee(page)).not.toMatch(FORBIDDEN);
  });

  it("shows unavailable, not zero, when billing can't be read, and leaves the comparison out", () => {
    answer = view({ spending: { available: false, why: "Billing isn't available right now, so what you paid can't be shown. Your completed work is still listed." }, comparison: { suppressed: "Billing isn't available right now, so what you paid can't be shown. Your completed work is still listed." } });
    const page = html();
    keep("impact-no-billing", page);
    expect(page).toContain("Unavailable");
    expect(page).toContain("The comparison is left out rather than shown incomplete.");
    expect(page).not.toContain("$0");
    expect(page).not.toContain("more than");
  });

  it("uses payments, labelled as cash, when attribution isn't reliable", () => {
    const base = view();
    answer = view({
      spending: { ...(base.spending as object), attributed: { reliable: false, totalCents: null, planCents: 13267, messagingUsedCents: 1121, method: "Spread evenly.", missing: ["Which AI work used purchased credits rather than your plan's included credits"] }, comparisonBasis: "cash" },
      comparison: { basis: "cash", laborCents: 31875, costCents: 19900, differenceCents: 11975 },
    });
    const page = html();
    keep("impact-cash", page);
    for (const text of ["Payments made in this period", "than what you paid in this period", "Payments can include balances bought for later use", "Not known: Which AI work used purchased credits"]) expect(page.replace(/&#x27;/g, "'"), text).toContain(text);
  });

  it("says what's happening instead of zeros while the first count runs", () => {
    answer = view({ coverage: { readThrough: null, backfilling: true, complete: false, lastRunAt: null, truncated: false }, overview: { quantity: 0, outcomes: 0, hours: null, laborCents: null }, agents: [], comparison: null, nextSteps: [] });
    rows = [];
    const page = html();
    keep("impact-counting", page);
    for (const text of ["Counting your agents", "still counting earlier work", "Unavailable"]) expect(page.replace(/&#x27;/g, "'"), text).toContain(text);
    expect(page).not.toContain(">0 h<");
    expect(page).not.toContain("Supporting activity");
  });

  it("asks for dates before showing a custom period", () => {
    search = "tab=impact&period=custom";
    answer = view();
    const page = html();
    expect(page).toContain("Choose a start and end date");
    search = "tab=impact";
  });
});
