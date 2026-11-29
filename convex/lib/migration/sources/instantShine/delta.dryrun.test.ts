/**
 * Compares two snapshots kept OUTSIDE the repository, as the review panel does when a newer export is loaded.
 * Skipped unless INSTANT_SHINE_SNAPSHOT and INSTANT_SHINE_PREVIOUS are set.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import { adaptInstantShine, type Snapshot } from "./adapt";
import { compareExports } from "./delta";

const now = process.env.INSTANT_SHINE_SNAPSHOT;
const before = process.env.INSTANT_SHINE_PREVIOUS;

describe.skipIf(!now || !before)("Instant Shine delta between two snapshots (outside Git)", () => {
  it("lists what is new, changed and gone, and every row of the newer export still has one outcome", () => {
    const today = process.env.INSTANT_SHINE_TODAY ?? new Date().toISOString().slice(0, 10);
    const a = adaptInstantShine(JSON.parse(readFileSync(before!, "utf8")) as Snapshot, { today });
    const b = adaptInstantShine(JSON.parse(readFileSync(now!, "utf8")) as Snapshot, { today });
    expect(b.reconciliation.filter((r) => !r.balanced)).toEqual([]);
    const delta = compareExports(a, b);
    const newer = b.records.filter((r) => r.table === "bookings").map((r) => ({ id: r.id.slice(0, 8), outcome: r.outcome, reason: r.reason }));
    writeFileSync(join(dirname(now!), "delta-report.json"), JSON.stringify({ delta, bookings: newer, finance: b.finance.totals }, null, 2));
  });
});
