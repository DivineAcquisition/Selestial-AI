/** A plan card may only list what the plan's comparison says it includes. */
import { describe, expect, it } from "vitest";

import { comparisonGroups, planAgents, type ComparisonGroup } from "../../../convex/lib/subscriptions/plans";

import { AGENT_JOB, includedIn } from "./included";

const groups = comparisonGroups();
const without = (id: string): ComparisonGroup[] => groups.map((group) => ({ ...group, rows: group.rows.map((row) => (row.id === id ? { ...row, cells: { ...row.cells, essentials: { kind: "not_included" } as never } } : row)) }));

describe("what a plan card says is included", () => {
  it("shows how much room each plan has", () => {
    expect(includedIn("essentials", groups).room).toEqual([
      { amount: "5", label: "cleaners" },
      { amount: "2", label: "office users" },
      { amount: "1,500", label: "AI credits a month" },
      { amount: "3", label: "goals at a time" },
    ]);
    expect(includedIn("operate", groups).room.map((item) => item.amount)).toEqual(["25", "5", "5,000", "10"]);
  });

  it("lists the same office on both plans, and keeps setup help and Creative Studio to Operate", () => {
    const launch = includedIn("essentials", groups);
    const operate = includedIn("operate", groups);
    expect(launch.office).toHaveLength(8);
    expect(operate.office).toEqual(launch.office);
    expect(launch.extras).toEqual([]);
    expect(operate.extras.map((line) => line.title)).toEqual(["We set it up with you", "Creative Studio"]);
  });

  it("drops a line as soon as the plan stops including something behind it", () => {
    const titles = includedIn("essentials", without("platform:invoicing")).office.map((line) => line.title);
    expect(titles).not.toContain("Get paid");
    expect(titles).toHaveLength(7);
  });

  it("has a job in words for every agent a plan can hold", () => {
    for (const plan of ["essentials", "operate", "expand"] as const) for (const agent of planAgents(plan)) expect(AGENT_JOB[agent.id as keyof typeof AGENT_JOB], agent.id).toBeTruthy();
  });
});
