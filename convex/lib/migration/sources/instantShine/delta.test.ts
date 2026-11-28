import { describe, expect, it } from "vitest";

import { adaptInstantShine, type Snapshot } from "./adapt";
import { compareExports } from "./delta";
import { FIXTURE, INSTANCE, TODAY } from "./fixtures";

const clone = (s: Snapshot): Snapshot => JSON.parse(JSON.stringify(s));

describe("a later export against the last one", () => {
  it("finds nothing new in the same export", () => {
    const a = adaptInstantShine(FIXTURE, { today: TODAY });
    const d = compareExports(a, adaptInstantShine(FIXTURE, { today: TODAY }));
    expect([d.added, d.changed, d.removed]).toEqual([[], [], []]);
    expect(d.unchanged).toBe(Object.keys(a.fingerprints).length);
  });

  it("shows a moved visit, a new customer and a record gone from Instant Shine, without deciding for the Owner", () => {
    const before = adaptInstantShine(FIXTURE, { today: TODAY });
    const later = clone(FIXTURE);
    later.tables.bookings!.find((b) => b.id === "b1")!.service_date = "2026-12-11";
    later.tables.customers!.push({ id: "00000000-0000-4000-8000-000000000009", first_name: "Jo", last_name: "New", name: "Jo New", email: "jo@new.invalid", phone: "281-555-0130", address: "9 New St, Houston, TX 77001" });
    later.tables.payroll_contractors = later.tables.payroll_contractors!.filter((c) => c.name !== "Eli Moss");
    later.tables.subcontractors = later.tables.subcontractors!.filter((c) => c.full_name !== "Eli Moss");
    // Eli was on the visit's crew: the crew changes too.
    later.tables.subcontractor_job_assignments = later.tables.subcontractor_job_assignments!.filter((a) => a.id !== "a2");
    const d = compareExports(before, adaptInstantShine(later, { today: TODAY }));
    expect(d.added.map((e) => [e.kind, e.label])).toEqual([["customers", "Jo New"]]);
    expect(d.changed.map((e) => [e.kind, e.sourceId])).toEqual([["bookings", `${INSTANCE}/bookings/b1`]]);
    expect(d.removed.map((e) => [e.kind, e.label])).toEqual([["cleaners", "Eli Moss"]]);
  });

  it("labels rows so the Owner can recognize them", () => {
    const a = adaptInstantShine(FIXTURE, { today: TODAY });
    expect(a.fingerprints[`${INSTANCE}/bookings/b1`].label).toBe("Ana Rivera (2026-12-10)");
    expect(Object.values(a.fingerprints).every((f) => /^[0-9a-f]{8}$/.test(f.hash))).toBe(true);
  });
});
