/**
 * Performance drawn over what the real queries returned for the reference fixture (tests/fixtures/performanceScreens.json,
 * written by convex/performance.test.ts with PERFORMANCE_SCREENS_OUT): November 1–30, 2026 against October 2–31, on the
 * fixture's clock. The page must show the fixture's figures as the contract writes them (percentage points for rates,
 * relative percent for money, a dash for no denominator), name both clocks, and say what a manager may not see.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const screens = JSON.parse(readFileSync(path.resolve(__dirname, "../../../../tests/fixtures/performanceScreens.json"), "utf8"));
const NOW = Date.UTC(2026, 11, 18, 13, 5);

let answers: Record<string, unknown> = {};
let search = "";
const owner = () => ({
  "overview:landing": { landing: "today", performance: true },
  "performance:revenue": screens.revenue,
  "performance:sales": screens.sales,
  "performance:retention": screens.retention,
  "performance:cash": screens.cash,
  "performance:capacity": screens.capacity,
  "performance:attention": screens.attention,
  "performance:view": screens.view,
  "performance:goals": screens.goals,
  "performance:team": screens.team,
  "performance:marketing": screens.marketing,
  "performance:quality": screens.quality,
  "performance:agents": screens.agents,
});
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/reports", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));
// Today itself has its own tests (overview-view.test.tsx); here it only has to be the one drawn.
vi.mock("@/components/app/screens/overview", () => ({ OverviewScreen: () => <p>Today&apos;s work</p> }));

const { PerformanceScreen } = await import("./performance-screen");
const { HomeScreen } = await import("@/components/app/screens/home");

const text = (node: React.ReactNode, role: "owner" | "manager" | "office" = "owner") =>
  renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/New_York", role }}>{node}</CompanyProvider>)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

beforeEach(() => {
  answers = owner();
  search = "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period";
});

describe("Performance", () => {
  it("shows the fixture's headlines with their comparison, in the contract's units", () => {
    const page = text(<PerformanceScreen />);
    expect(page).toContain("Nov 1 – Nov 30, 2026");
    expect(page).toContain("compared with Oct 2 – Oct 31, 2026");
    expect(page).toContain("Days and times in America/New York");
    expect(page).toContain("$38,640");
    expect(page).toContain("+12.0%");
    expect(page).toContain("32.0%");
    expect(page).toContain("+4.0 pp");
    expect(page).toContain("40 booked of 125 eligible inquiries");
    expect(page).toContain("94.0%");
    expect(page).toContain("−2.0 pp");
    // Capacity is the next seven days, never compared with the past, and never just "green".
    expect(page).toContain("Next 7 days");
    expect(page).toContain("15.3%");
    expect(page).toContain("22 h assigned of 143.8 h available");
  });

  it("explains the revenue change as volume and value, adding up to the total", () => {
    const page = text(<PerformanceScreen />);
    expect(page).toContain("+$4,140 in all");
    expect(page).toContain("+$7,820 from volume: 184 priced visits, 150 before");
    expect(page).toContain("−$3,680 from value: $210 average, $230 before");
  });

  it("lists at most three exceptions, each with its agent, window and one link", () => {
    const page = text(<PerformanceScreen />);
    expect(page).toContain("Needs attention");
    expect(page).toContain("As of Dec 18, 8:05 AM EST");
    for (const words of ["Review schedule", "Review cases", "Review quotes", "2 records · $420"]) expect(page).toContain(words);
  });

  it("says there are no exceptions, when and with which feeds missing, instead of an empty box", () => {
    answers["performance:attention"] = { ...screens.attention, items: [], more: 0, feeds: ["Payments"] };
    const page = text(<PerformanceScreen />);
    expect(page).toContain("No exceptions in the available data");
    expect(page).toContain("Payments");
  });

  it("ranks revenue by service, and says capacity's two clocks apart", () => {
    const page = text(<PerformanceScreen />);
    expect(page).toMatch(/Standard clean \$22,680 .*Deep clean \$8,280 .*Move-out clean \$4,560 .*Office clean \$3,120/);
    expect(page).toContain("Next 7 days · Dec 18 – Dec 24, 2026");
  });

  it("shows a dash, not 0%, for a rate with nothing to divide by", () => {
    const empty = structuredClone(screens.sales);
    empty.metrics.inquiry_conversion = { ...empty.metrics.inquiry_conversion, numerator: 0, denominator: 0, change: { kind: "none", reason: "No eligible inquiries in either period." }, detail: "0 booked of 0 eligible inquiries" };
    answers["performance:sales"] = empty;
    const page = text(<PerformanceScreen />);
    expect(page).toMatch(/Inquiry conversion —/);
    expect(page).not.toContain("0.0%");
  });

  it("a manager sees Finance figures as restricted, with no Goals editing", () => {
    answers = { ...owner(), "performance:revenue": screens.manager.revenue, "performance:cash": screens.manager.cash, "performance:goals": screens.manager.goals, "performance:view": screens.manager.view };
    search += "&view=revenue";
    const page = text(<PerformanceScreen />, "manager");
    expect(page).toContain("Cash figures come from Finance, which isn't part of your access.");
    expect(page).not.toContain("$920");
    expect(page).not.toContain("Goals");
  });

  it("a member without Reporting sees no figures at all", () => {
    answers = { "overview:landing": { landing: "today", performance: false } };
    const page = text(<PerformanceScreen />, "office");
    expect(page).toContain("Performance isn't part of your access");
    expect(page).not.toContain("$");
  });

  it("Home opens where each person chose, one click from the other view", () => {
    answers = { ...owner(), "overview:landing": { landing: "performance", performance: true } };
    search = "";
    expect(text(<HomeScreen />)).toContain("$38,640");
    search = "show=today";
    const today = text(<HomeScreen />);
    expect(today).toContain("Today's work");
    expect(today).toContain("Performance");
    answers = { "overview:landing": { landing: "performance", performance: false } };
    search = "show=performance";
    // Without Reporting there is no switch, and Today is all there is, whatever the address asks for.
    const only = text(<HomeScreen />);
    expect(only).toContain("Today's work");
    expect(only).not.toContain("Performance");
  });
});
