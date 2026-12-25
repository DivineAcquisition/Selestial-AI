/**
 * Performance's answers for the visual harness: what the Convex test backend answered for the reference fixture
 * (convex/performance.test.ts with PERFORMANCE_SCREENS_OUT, written to tests/fixtures/performanceScreens.json).
 * Nothing here is made up: the November 2026 figures, the next week's capacity, what needs attention and a
 * manager's restricted Finance figures are the real queries' own answers over made-up records.
 *
 *   owner    the reference company as its Owner
 *   setup    the same, before any cleaner has said when they work (capacity not set up)
 *   busy     invented counts of agent work, which the reference company has none of
 *   manager  the same company as a manager: Finance figures restricted, goals read-only
 */
import screens from "../fixtures/performanceScreens.json";

export type PerformanceVariant = "owner" | "setup" | "manager" | "busy";

export function performanceAnswers(variant: PerformanceVariant): Record<string, unknown> {
  const manager = variant === "manager";
  return {
    "overview:landing": { landing: "today", performance: true },
    "performance:revenue": manager ? screens.manager.revenue : screens.revenue,
    "performance:sales": screens.sales,
    "performance:retention": screens.retention,
    "performance:cash": manager ? screens.manager.cash : screens.cash,
    "performance:capacity": variant === "setup" ? screens.capacityNotSetUp : screens.capacity,
    "performance:attention": screens.attention,
    "performance:view": manager ? screens.manager.view : screens.view,
    "performance:goals": manager ? screens.manager.goals : screens.goals,
    "performance:team": screens.team,
    "performance:marketing": manager ? screens.manager.marketing : screens.marketing,
    "performance:quality": screens.quality,
    "performance:agents": manager ? screens.manager.agents : variant === "busy" ? { ...screens.agents, agents: [{ agent: "dispatch", completed: 64 }, { agent: "sales", completed: 41 }, { agent: "retention", completed: 12 }, { agent: "customer-care", completed: 1 }], workflows: [{ workflow: "callout_replacement", opened: 9, open: 1, verified: 6, associated: 1, notAchieved: 1, unverifiable: 0 }, { workflow: "quote_follow_up", opened: 22, open: 8, verified: 5, associated: 4, notAchieved: 5, unverifiable: 0 }, { workflow: "win_back", opened: 0, open: 0, verified: 0, associated: 0, notAchieved: 0, unverifiable: 0 }] } : screens.agents,
    "performance:records": screens.records.inquiry_conversion,
  };
}

/** Friday, December 18, 2026, 8:05 AM in New York: the fixture's own clock. */
export const PERFORMANCE_NOW = Date.UTC(2026, 11, 18, 13, 5);
