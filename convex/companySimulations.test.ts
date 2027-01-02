/**
 * @vitest-environment edge-runtime
 *
 * Simulated companies (docs/launch/ENTERPRISE_READINESS.md): a startup, and companies of about $250,000 and $500,000 a year, through one busy week
 * with things going wrong in it. Every call is held to what Convex lets one function read and write. What each company
 * sells and how much is in tests/simulationHarness.ts; the week is in tests/simulationWeek.ts.
 */
import { describe, it } from "vitest";

import { WORKLOADS, type Workload } from "../tests/simulationHarness";
import { simulated, week } from "../tests/simulationWeek";

const world = simulated();

describe.each([["a startup", WORKLOADS.startup], ["$250,000 a year", WORKLOADS.quarterMillion], ["$500,000 a year", WORKLOADS.halfMillion]] as [string, Workload][])("a week at %s", (_name, load) => {
  it("keeps every visit, cent and message right through drop-outs, moves, complaints, declined cards and outages", () => week(world, load), 300_000);
});
