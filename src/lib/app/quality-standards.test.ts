import { describe, expect, it } from "vitest";

import type { Requirement } from "../../../convex/lib/quality/schema";
import { checkedRequirements, TEMPLATES } from "../../../convex/lib/quality/standards";
import { additions, customize, freshId, layered, requirementDiff, requirementWords, restore, updateOwn, waive } from "./quality-standards";

const shared = TEMPLATES.residential_recurring.requirements;
const after = shared.find((r) => r.id === "after-photos")!;

describe("a service standard over the company default", () => {
  it("inherits everything until something is customized", () => {
    expect(layered(shared, []).map((row) => row.state)).toEqual(shared.map(() => "inherited"));
  });

  it("customizing copies the default's requirement under the same id, and the server accepts it", () => {
    let own = customize([], after);
    own = updateOwn(own, "after-photos", { evidence: { ...after.evidence, minPhotos: 6 }, label: "At least 6 after photos" });
    const rows = layered(shared, own);
    expect(rows.find((row) => row.id === "after-photos")).toMatchObject({ state: "customized", own: { evidence: { minPhotos: 6 } } });
    expect(requirementDiff(after, own[0])).toEqual(['"At least 2 after photos" → "At least 6 after photos"', "2 → 6 photos"]);
    // The same validation the save runs.
    expect(() => checkedRequirements(own, "service")).not.toThrow();
    // The default itself is never changed.
    expect(after.evidence?.minPhotos).toBe(2);
  });

  it("restoring removes the copy, so the default applies again", () => {
    const own = customize([], after);
    expect(restore(own, "after-photos")).toEqual([]);
    expect(layered(shared, restore(own, "after-photos")).every((row) => row.state === "inherited")).toBe(true);
  });

  it("waiving keeps a reason, and the server accepts it on a service but not on the company default", () => {
    const own = waive([], after, "Customers here decline photos inside the home");
    expect(layered(shared, own).find((row) => row.id === "after-photos")?.state).toBe("waived");
    expect(() => checkedRequirements(own, "service")).not.toThrow();
    expect(() => checkedRequirements(own, "company")).toThrow();
  });

  it("an addition gets an id nobody uses, never shown to the owner", () => {
    const id = freshId("At least 2 after photos", shared.map((r) => r.id));
    expect(id).toBe("at-least-2-after-photos");
    expect(freshId("after photos", ["after-photos"])).toBe("after-photos-2");
    const added: Requirement = { id: freshId("Oven photo", []), kind: "required_evidence", label: "Photo of the oven inside", level: "required", responsible: "crew", phase: "completion", evidence: { photoKind: "item", minPhotos: 1 } };
    expect(additions(shared, [added])).toEqual([added]);
    expect(() => checkedRequirements([added], "service")).not.toThrow();
  });

  it("describes who does it and when, in words", () => {
    expect(requirementWords(after)).toBe("The crew, when the visit is finished");
    expect(requirementWords(shared.find((r) => r.id === "periodic-inspection")!)).toBe("Your office, after the visit · recurring visits only, every 6th visit");
  });
});
