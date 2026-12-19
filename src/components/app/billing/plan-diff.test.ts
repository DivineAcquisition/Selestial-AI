import { describe, expect, it } from "vitest";

import { changes, included, type DiffAgent, type DiffPlan } from "./plan-diff";

const launch: DiffPlan = { id: "essentials", name: "Launch", details: { credits: 1_500, limits: { office_users: 2, active_cleaners: 5, locations: 1 }, objectives: 3, objectivesBuilt: false, features: ["Client inbox triage"] } };
const operate: DiffPlan = { id: "operate", name: "Operate", details: { credits: 5_000, limits: { office_users: 5, active_cleaners: 25, locations: 1 }, objectives: 10, objectivesBuilt: false, features: ["Client inbox triage", "Creative Studio"] } };
const agents: DiffAgent[] = [
  { agent: "sales", name: "Sales", released: true, essentials: true, operate: true },
  { agent: "retention", name: "Retention", released: true, essentials: false, operate: true },
  { agent: "quality", name: "Quality", released: false, essentials: false, operate: true },
];

describe("what changes between plans", () => {
  it("leads an upgrade with what it adds: released agents, credits, limits, objectives and features", () => {
    const rows = changes(launch, operate, agents);
    expect(rows[0]).toEqual({ kind: "agents", direction: "gain", agents: [{ agent: "retention", name: "Retention" }] });
    expect(rows).toContainEqual({ kind: "amount", direction: "gain", label: "Selestial Credits a month", from: 1_500, to: 5_000, unit: "credits", soon: undefined });
    expect(rows).toContainEqual(expect.objectContaining({ label: "Active cleaners", from: 5, to: 25, direction: "gain" }));
    expect(rows).toContainEqual(expect.objectContaining({ label: "Objectives running at once", soon: true }));
    expect(rows).toContainEqual({ kind: "features", direction: "gain", names: ["Creative Studio"] });
    expect(rows.at(-1)).toEqual(expect.objectContaining({ label: "Operating locations", direction: "same" }));
  });

  it("says plainly what a downgrade takes away", () => {
    const rows = changes(operate, launch, agents);
    expect(rows).toContainEqual({ kind: "agents", direction: "loss", agents: [{ agent: "retention", name: "Retention" }] });
    expect(rows).toContainEqual(expect.objectContaining({ label: "Selestial Credits a month", from: 5_000, to: 1_500, direction: "loss" }));
    expect(rows).toContainEqual({ kind: "features", direction: "loss", names: ["Creative Studio"] });
  });

  it("lists what a plan holds, and says nothing when an older answer has no details", () => {
    expect(included(launch).map((row) => row.kind)).toEqual(["amount", "amount", "amount", "amount", "amount", "features"]);
    expect(changes(launch, { id: "operate", name: "Operate" }, agents)).toEqual([]);
  });
});
