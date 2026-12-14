/**
 * Staff › Operations › Overview figures: a measured figure shows its number and where to look next; one the backend
 * has no record for reads "Not measured here" or "Collecting", never a healthy-looking number.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const NOW = Date.now();
const HOUR = 3_600_000;

let data: unknown;

vi.mock("convex/react", () => ({ useQuery: () => data }));

const { ReliabilityFigures } = await import("./reliability-figures");

const trend = Array.from({ length: 24 }, (_, i) => ({ at: NOW - (24 - i) * HOUR, screens: i === 23 ? 2 : 0, callbacks: 0, sends: i === 22 ? 1 : 0 }));

describe("Staff › Operations reliability figures", () => {
  it("shows measured figures with their links, and says when a figure is not measured or still collecting", () => {
    data = {
      now: NOW,
      metrics: [
        { key: "availability", label: "Platform availability", status: "unavailable", detail: "Measured outside the app by the uptime workflow.", href: "/staff/operations" },
        { key: "agents", label: "Agent completion, 7 days", status: "collecting", detail: "2 finished runs so far; a rate needs 5.", href: "/staff/operations/agent-health" },
        { key: "communications", label: "Failed communications, 24 h", status: "measured", value: 3, unit: "count", tone: "warning", detail: "40 sent or delivered.", href: "/staff/operations/communications", capped: false },
        { key: "operations", label: "Successful operations, 24 h", status: "measured", value: 92.5, unit: "percent", tone: "warning", detail: "37 succeeded of 40.", href: "/staff/operations/activity", capped: true },
      ],
      bySeverity: { critical: 1, high: 0, medium: 2, low: 0 },
      trend,
      trendCapped: false,
      providers: [{ provider: "telnyx", outcome: "ok", at: NOW - HOUR, paused: false }, { provider: "resend", outcome: null, at: 0, paused: true }],
      deployment: { environment: "development", release: null, selfCheck: { ok: false, reasons: ["checks_stale"] } },
    };
    const html = renderToStaticMarkup(<ReliabilityFigures />);
    expect(html).toContain("Not measured here");
    expect(html).toContain("Collecting");
    expect(html).toContain("92.5%");
    expect(html).toContain("most recent records only");
    expect(html).toContain('href="/staff/operations/communications"');
    expect(html).toContain("3 in all");
    expect(html).toContain("Sends paused");
    expect(html).toContain("Answering");
    expect(html).toContain("Failing: checks_stale");
    expect(html).toContain("Not set (SELESTIAL_RELEASE)");
    // The unmeasured figures carry no number at all.
    expect(html).toMatch(/Platform availability<\/span>(?:(?!%).)*?Not measured here/);
  });
});
