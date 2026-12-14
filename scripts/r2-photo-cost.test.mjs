/** The R2 photo cost calculator (scripts/r2-photo-cost.mjs): arithmetic on stated assumptions, nothing else. */
import { describe, expect, it } from "vitest";

import { CONVEX, estimate, R2 } from "./r2-photo-cost.mjs";

describe("photo storage cost, Convex against R2", () => {
  it("prices the volumes from the assumptions", () => {
    const row = estimate({ companies: 10, visitsPerCompany: 100, photosPerVisit: 5, photoMb: 2, retentionMonths: 24, viewsPerPhoto: 2, month: 12, convexIncluded: false });
    expect(row.volumes).toEqual({ photosPerMonth: 5000, newGbPerMonth: 10, storedGb: 120, egressGbPerMonth: 20, readsPerMonth: 10000 });
    expect(row.convex.storage).toBeCloseTo(120 * CONVEX.storagePerGb, 2);
    expect(row.convex.egress).toBeCloseTo(20 * CONVEX.egressPerGb, 2);
    expect(row.convex.total).toBe(6);
    expect(row.r2.storage).toBeCloseTo((120 - R2.storageFreeGb) * R2.storagePerGb, 2);
    expect(row.r2.egress).toBe(0);
  });

  it("stops growing storage at the retention period", () => {
    expect(estimate({ month: 36, retentionMonths: 24 }).volumes.storedGb).toBe(estimate({ month: 24, retentionMonths: 24 }).volumes.storedGb);
  });

  it("charges nothing inside the included and free amounts", () => {
    const tiny = estimate({ companies: 1, visitsPerCompany: 10, photosPerVisit: 2, photoMb: 1, month: 1 });
    expect(tiny.convex.total).toBe(0);
    expect(tiny.r2.total).toBe(0);
  });

  it("refuses a negative or missing number", () => {
    expect(() => estimate({ companies: -1 })).toThrow("companies");
    expect(() => estimate({ photoMb: Number.NaN })).toThrow("photoMb");
  });
});
