/**
 * Staff › Operations › Agent health: a card per agent from recorded runs, "No recent runs" instead of a rate when
 * nothing finished, and the last problem as a way into that run.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const NOW = Date.now();

let overview: unknown;

vi.mock("convex/react", () => ({ useQuery: () => overview, useMutation: () => async () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/staff/operations/agent-health", useRouter: () => ({ push: () => {} }) }));

const { AgentHealthView } = await import("./agent-health");

const card = (key: string, name: string, extra: Record<string, unknown> = {}) => ({
  key,
  name,
  state: "no_activity",
  words: "Nothing finished in the last 7 days.",
  runs: 0,
  active: 0,
  awaitingApproval: 0,
  completed: 0,
  failed: 0,
  partial: 0,
  interrupted: 0,
  needsAttention: 0,
  cancelled: 0,
  averageMs: null,
  credits: 0,
  chargedRuns: 0,
  modelCostMicros: 0,
  recovery: null,
  lastFailure: null,
  ...extra,
});

describe("Staff › Operations › Agent health", () => {
  it("shows recorded counts, the last problem, and no rate for an agent that hasn't run", () => {
    overview = {
      now: NOW,
      windowDays: 7,
      complete: true,
      cards: [
        card("sales", "Sales", { state: "degraded", words: "Some runs were interrupted.", runs: 12, completed: 9, interrupted: 1, partial: 1, awaitingApproval: 1, averageMs: 95_000, credits: 9, chargedRuns: 9, modelCostMicros: 420_000, recovery: { resumed: 2, completed: 1 }, lastFailure: { runtime: "agent", id: "r1", at: NOW - 60_000, state: "interrupted", label: "Interrupted", company: "Alpha Cleaning", words: "The run was interrupted." } }),
        card("marketing", "Marketing"),
        card("selestial", "Selestial AI", { state: "healthy", words: "Runs are finishing.", runs: 3, completed: 3 }),
      ],
    };
    const html = renderToStaticMarkup(<AgentHealthView />);
    expect(html).toContain("Degraded");
    expect(html).toContain("Alpha Cleaning");
    expect(html).toContain("The run was interrupted.");
    expect(html).toContain("2 min");
    expect(html).toContain("1 of 2");
    expect(html).toContain("No recent runs");
    expect(html).toContain("No runs to show");
    expect(html).toContain("Selestial AI");
    expect(html).not.toContain("NaN");
  });

  it("waits for data instead of showing zeros", () => {
    overview = undefined;
    expect(renderToStaticMarkup(<AgentHealthView />)).toContain('aria-busy="true"');
  });
});
