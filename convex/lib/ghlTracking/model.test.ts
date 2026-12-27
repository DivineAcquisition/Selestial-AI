import { describe, expect, it } from "vitest";

import { existingFieldValues, matchTrackingFields, matchTrialPipeline, nextStage, opportunityStatus, trackingFieldPayload } from "./model";

const fields = [
  { id: "f_source", name: "UTM Source" },
  { id: "f_first_source", name: "First UTM Source" },
  { id: "f_fbclid", name: "FBCLID" },
  { id: "f_first_fbclid", name: "First FBCLID" },
  { id: "f_trial", name: "Trial Started Date" },
  { id: "f_customer", name: "Customer Date" },
  { id: "f_lost", name: "Lost Date" },
];

describe("Selestial Trial pipeline mapping", () => {
  it("matches the pipeline and its stages by the names already in the location", () => {
    const matched = matchTrialPipeline([
      { id: "p1", name: "Other" },
      { id: "p2", name: "Selestial Trial", stages: [{ id: "s1", name: "New Lead" }, { id: "s2", name: "Trial Started" }, { id: "s3", name: "Demo Booked" }, { id: "s4", name: "Customer" }, { id: "s5", name: "Lost" }] },
    ]);
    expect(matched).toEqual({ pipelineId: "p2", stageIds: { new_lead: "s1", trial_started: "s2", demo_booked: "s3", customer: "s4", lost: "s5" }, missing: [] });
  });

  it("does not move Customer or Lost backwards, and a cancel always lands on Lost", () => {
    expect(nextStage(null, "signup")).toBe("new_lead");
    expect(nextStage("new_lead", "trial_started")).toBe("trial_started");
    expect(nextStage("demo_booked", "trial_started")).toBe("demo_booked");
    expect(nextStage("trial_started", "demo_booked")).toBe("demo_booked");
    expect(nextStage("demo_booked", "customer")).toBe("customer");
    expect(nextStage("customer", "trial_started")).toBe("customer");
    expect(nextStage("customer", "lost")).toBe("lost");
    expect(nextStage("trial_started", "demo_cancelled")).toBe("trial_started");
    expect(opportunityStatus("customer")).toBe("won");
    expect(opportunityStatus("lost")).toBe("lost");
  });

  it("writes last-touch attribution, and leaves first-touch values that are already set", () => {
    const ids = matchTrackingFields(fields).ids;
    const existing = existingFieldValues([{ id: "f_first_source", value: "google" }, { id: "f_first_fbclid", fieldValue: "OLDCLICK" }]);
    const payload = trackingFieldPayload({
      event: "signup",
      occurredAt: Date.UTC(2026, 11, 27),
      first: { source: "facebook", medium: "paid_social", fbclid: "NEWCLICK", at: 1 },
      last: { source: "facebook", fbclid: "NEWCLICK", at: 2 },
      ids,
      existing,
    });
    expect(payload).toEqual(expect.arrayContaining([
      { id: "f_source", field_value: "facebook", fieldValue: "facebook" },
      { id: "f_fbclid", field_value: "NEWCLICK", fieldValue: "NEWCLICK" },
    ]));
    expect(payload.find((row) => row.id === "f_first_source")).toBeUndefined();
    expect(payload.find((row) => row.id === "f_first_fbclid")).toBeUndefined();
  });

  it("sets the lifecycle date for the event that happened", () => {
    const ids = matchTrackingFields(fields).ids;
    expect(trackingFieldPayload({ event: "trial_started", occurredAt: Date.UTC(2026, 11, 27, 15), ids, existing: {} })).toEqual([{ id: "f_trial", field_value: "2026-12-27", fieldValue: "2026-12-27" }]);
    expect(trackingFieldPayload({ event: "customer", occurredAt: Date.UTC(2026, 11, 28), ids, existing: {} })).toEqual([{ id: "f_customer", field_value: "2026-12-28", fieldValue: "2026-12-28" }]);
    expect(trackingFieldPayload({ event: "lost", occurredAt: Date.UTC(2026, 11, 29), ids, existing: {} })).toEqual([{ id: "f_lost", field_value: "2026-12-29", fieldValue: "2026-12-29" }]);
  });
});
