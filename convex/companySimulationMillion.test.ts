/**
 * @vitest-environment edge-runtime
 *
 * Simulated companies (docs/launch/ENTERPRISE_READINESS.md): a company of about $1 million a year, 104 visits, through one busy week
 * with things going wrong in it. Every call is held to what Convex lets one function read and write. What each company
 * sells and how much is in tests/simulationHarness.ts; the week is in tests/simulationWeek.ts.
 */
import { describe, it } from "vitest";

import { WORKLOADS } from "../tests/simulationHarness";
import { simulated, week } from "../tests/simulationWeek";

const world = simulated();

describe("a week at $1 million a year", () => {
  it("keeps every visit, cent and message right through drop-outs, moves, complaints, declined cards and outages", () => week(world, WORKLOADS.million), 600_000);
});
