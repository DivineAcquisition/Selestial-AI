/**
 * Support metrics for staff: measurements without targets, times in words a person would use, and nothing
 * framed as on time or late.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const AT = Date.parse("2026-12-03T15:00:00Z");
const MINUTE = 60_000;
const times = (median: number | null, p90: number | null, count: number) => ({ count, median, p90 });
const group = (key: string, label: string) => ({ key, label, requests: 3, open: 2, awaitingReply: 1, reply: times(20 * MINUTE, 40 * MINUTE, 2), resolution: times(60 * MINUTE, 60 * MINUTE, 1) });
const overview = {
  days: 30,
  since: AT - 30 * 24 * 60 * MINUTE,
  readAt: AT,
  partial: false,
  requests: { overall: group("all", "All requests"), byPriority: [group("urgent", "Urgent")], byArea: [{ ...group("dispatch", "Dispatch (visits and cleaners)"), group: "agent" }], reopen: { resolved: 2, reopened: 1, rate: 0.5 }, oldestWaiting: 2 * 60 * MINUTE },
  emailAgent: { eligible: 8, drafted: 2, firstAnswer: { count: 6, median: 90_000, p90: 240_000 }, answered: 6, handedOff: 3, handoffs: [{ key: "billing_dispute", label: "A billing dispute, refund or cancellation", count: 2, open: 1 }], deliveryFailures: 1, overdue: 1, confirmedWithoutStaff: 2, confirmedRate: 0.25, open: 5, resolvedOnce: 3, reopened: 1, reopenRate: 1 / 3, costMicros: 40_000 },
  assistant: { conversations: 10, questions: 14, answers: 13, failed: 1, limited: 0, helpful: 6, unhelpful: 2, helpfulRate: 0.75, escalations: 2, sentToTeamRate: 0.2, backups: 1, backupRate: 1 / 13, costMicros: 120_000, spend: [{ month: "2026-12", micros: 120_000, runs: 13 }, { month: "2026-11", micros: 0, runs: 0 }, { month: "2026-10", micros: 0, runs: 0 }] },
  problems: { byAgent: [{ key: "dispatch", label: "Dispatch (visits and cleaners)", count: 2, open: 1 }], byIntegration: [], byAccount: [], incidentsByKind: [{ key: "mailbox_reconnect", label: "Inbox needs reconnecting", count: 1, open: 1 }], incidentsByArea: [], incidentsByProvider: [] },
};

vi.mock("convex/react", () => ({ useQuery: () => overview }));
vi.mock("next/navigation", () => ({ usePathname: () => "/staff/support/metrics" }));

const { SupportMetrics, span } = await import("./support-metrics");

describe("Staff › Support metrics", () => {
  it("says times the way a person would", () => {
    expect(span(null)).toBe("—");
    expect(span(30_000)).toBe("under 1 min");
    expect(span(20 * MINUTE)).toBe("20 min");
    expect(span(90 * MINUTE)).toBe("1.5 h");
    expect(span(72 * 60 * MINUTE)).toBe("3.0 days");
  });

  it("shows reply and resolution times, the reopen rate, the assistant and top problems, with no targets", () => {
    const html = renderToStaticMarkup(<SupportMetrics />);
    expect(html).toContain("Support metrics");
    expect(html).toContain("measurements, not targets");
    expect(html).toContain("companies never see this page");
    expect(html).toContain("20 min");
    expect(html).toContain("90% within 40 min");
    expect(html).toContain("1 of 2 resolved came back");
    expect(html).toContain("the longest has waited 2.0 h");
    expect(html).toContain("Dispatch (visits and cleaners)");
    expect(html).toContain("75%");
    expect(html).toContain("$0.12");
    expect(html).toContain("December 2026");
    expect(html).toContain("Inbox needs reconnecting");
    expect(html).toContain("Nothing in this period.");
    // Email answered by AI: every rate says what it is out of, and silence isn't success.
    expect(html).toContain("2 of 8. Silence isn");
    expect(html).toContain("1 of 3 resolved came back");
    expect(html).toContain("A billing dispute, refund or cancellation");
    for (const word of ["target:", "breach", "overdue", "late", "SLA"]) expect(html).not.toContain(word);
    // A table wider than a phone scrolls in a box that takes keyboard focus and is named.
    expect(html).toMatch(/<div[^>]*tabindex="0"[^>]*role="region"[^>]*aria-label="Reply and resolution times by priority"/);
  });
});
