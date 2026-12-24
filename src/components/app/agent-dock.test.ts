import { describe, expect, it } from "vitest";

import { byUrgency, rosterOf, teamLine } from "@/components/app/agent-dock";
import type { TeamAgent, TeamDepartment } from "@/components/app/overview/team-at-work";

const agent = (id: string, state: TeamAgent["state"], counts: Partial<TeamAgent["counts"]> = {}) => ({ agent: id, name: id, state, counts: { open: 0, waiting: 0, needsDecision: 0, ...counts }, lines: [] }) as unknown as TeamAgent;
const department = (name: string, agents: TeamAgent[]) => ({ department: name, name, summary: "", agents }) as unknown as TeamDepartment;

describe("the dock's one line", () => {
  it("adds up open, waiting and decisions, and leaves decisions to their own count", () => {
    const team = [agent("sales", "waiting", { open: 1, waiting: 2 }), agent("dispatch", "needs_you", { open: 3, needsDecision: 1 })];
    expect(teamLine(team)).toBe("1 with you · 4 open · 2 waiting");
    expect(teamLine(team, true)).toBe("4 open · 2 waiting");
  });

  it("does not count an agent that isn't built, and never calls an idle team busy", () => {
    expect(teamLine([agent("sales", "not_built", { open: 9 })])).toBe("No agent is working yet");
    expect(teamLine([agent("sales", "clear"), agent("x", "not_built", { open: 9 })])).toBe("Nothing open right now");
    expect(teamLine([agent("sales", "paused", { open: 2 })])).toBe("Your team is paused");
  });
});

describe("the dock's roster", () => {
  const departments = [department("Growth", [agent("sales", "clear"), agent("marketing", "not_built")]), department("Operations", [agent("dispatch", "needs_you"), agent("quality", "working")])];

  it("puts what needs a person first", () => {
    expect(rosterOf(departments).built.map((row) => row.agent.agent)).toEqual(["dispatch", "quality", "sales"]);
    expect([agent("a", "clear"), agent("b", "waiting"), agent("c", "needs_you")].sort(byUrgency).map((row) => row.agent)).toEqual(["c", "b", "a"]);
  });

  it("keeps an agent outside the plan apart from the working team, and an unbuilt one apart from both", () => {
    const access = [{ agent: "quality", state: "upgrade", executable: false }, { agent: "sales", state: "included", executable: true }] as never;
    const roster = rosterOf(departments, access);
    expect(roster.locked.map((row) => row.agent.agent)).toEqual(["quality"]);
    expect(roster.built.map((row) => row.agent.agent)).toEqual(["dispatch", "sales"]);
    expect(roster.later.map((row) => row.agent)).toEqual(["marketing"]);
  });
});
