import { describe, expect, test } from "vitest";

import type { Id } from "../../_generated/dataModel";
import { incidentPhase, MONITOR_MS } from "./incidents";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const base = { state: "needs_staff" as const, resolvedAt: 0, openedAt: NOW - 5 * MINUTE, firstSeenAt: NOW - 5 * MINUTE };

describe("incident phases (section 29)", () => {
  test("a new, unassigned incident is Detected, then Investigating once someone has it or time has passed", () => {
    expect(incidentPhase(base, NOW)).toBe("detected");
    expect(incidentPhase({ ...base, assignedTo: "staff_1" as Id<"staff"> }, NOW)).toBe("investigating");
    expect(incidentPhase({ ...base, openedAt: NOW - 45 * MINUTE }, NOW)).toBe("investigating");
  });

  test("automatic recovery reads Recovering; one found again after it was resolved reads Reopened", () => {
    expect(incidentPhase({ ...base, state: "recovering" }, NOW)).toBe("recovering");
    expect(incidentPhase({ ...base, state: "recovering", reopens: 2 }, NOW)).toBe("reopened");
  });

  test("resolved is Monitoring for a day, then Resolved", () => {
    expect(incidentPhase({ ...base, resolvedAt: NOW - MINUTE }, NOW)).toBe("monitoring");
    expect(incidentPhase({ ...base, resolvedAt: NOW - MONITOR_MS - MINUTE }, NOW)).toBe("resolved");
  });
});
