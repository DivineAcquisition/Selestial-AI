/**
 * @vitest-environment edge-runtime
 *
 * Staff › Learning: the harness on synthetic cases, release decisions and rollback, industry guidance, experiments,
 * and what a non-staff caller sees (nothing).
 */
import { describe, expect, it } from "vitest";

import { company, person, refusal, staffWith, start } from "../tests/harness";
import { api } from "./_generated/api";

async function setup() {
  const t = start();
  const ada = person("staff-ada");
  const bo = person("staff-bo");
  await staffWith(t, ada, []);
  await staffWith(t, bo, []);
  return { t, ada: t.withIdentity(ada), bo: t.withIdentity(bo) };
}

describe("Staff › Learning", () => {
  it("runs the suite, records a release decision that changes nothing live, and rolls back to the previous approval", async () => {
    const { t, ada, bo } = await setup();
    const first = await ada.mutation(api.learningStaff.runSuite, {});
    expect(first.verdict.proposable).toBe(true);
    await bo.mutation(api.learningStaff.decideRun, { runId: first.runId, decision: "approved", note: "Held-out cases pass every release condition." });
    const second = await ada.mutation(api.learningStaff.runSuite, {});
    await bo.mutation(api.learningStaff.decideRun, { runId: second.runId, decision: "approved", note: "Same suite, rerun after review." });
    let view = await ada.query(api.learningStaff.overview, {});
    expect(view.current?.id).toBe(second.runId);
    expect(view.current?.offlineCostMicros).toBe(0);
    await bo.mutation(api.learningStaff.rollbackRun, { runId: second.runId, note: "Rolling back to the earlier approval." });
    view = await ada.query(api.learningStaff.overview, {});
    expect(view.current?.id).toBe(first.runId);
    // Every agent area is listed; an area without evidence shows no rate.
    expect(view.agents.map((a) => a.key)).toEqual(["sales", "recruiter", "dispatch", "care", "retention", "quality", "marketing", "prospector", "finance"]);
    expect(view.agents.filter((a) => a.support === "not_instrumented").every((a) => a.verifiedRate === null)).toBe(true);
    expect(view.dataUse.fitting.allowed).toBe(false);
  });

  it("publishes guidance only through review by someone else, and only when it suggests wording", async () => {
    const { ada, bo } = await setup();
    expect((await ada.mutation(api.learningStaff.seedSyntheticGuidance, {})).added).toBe(5);
    const [first] = (await ada.query(api.learningStaff.overview, {})).guidance;
    await ada.mutation(api.learningStaff.moveGuidance, { id: first!.id, to: "in_review" });
    expect(await refusal(ada.mutation(api.learningStaff.moveGuidance, { id: first!.id, to: "published" }))).toMatch(/other than the author/);
    await bo.mutation(api.learningStaff.moveGuidance, { id: first!.id, to: "published" });
    const { id } = await ada.mutation(api.learningStaff.draftGuidance, { key: "price-talk", topic: "Pricing", title: "Price", text: "Tell them the fridge is $25 and we can waive it.", origin: "original_guidance", attribution: "Selestial staff", synthetic: true });
    await ada.mutation(api.learningStaff.moveGuidance, { id, to: "in_review" });
    expect(await refusal(bo.mutation(api.learningStaff.moveGuidance, { id, to: "published" }))).toMatch(/wording only/);
  });

  it("records the offline experiments with inference off, and shows a company member nothing", async () => {
    const { t, ada } = await setup();
    await ada.mutation(api.learningStaff.recordExperiments, {});
    const { datasets } = await ada.query(api.learningStaff.overview, {});
    expect(datasets.map((d) => d.kind).sort()).toEqual(["labor_estimate", "reply_classifier_validation"]);
    expect(datasets.every((d) => (d.manifest as { inference: string }).inference === "disabled")).toBe(true);
    const owner = await company(t, "owner-z", "Brightway Home Cleaning");
    expect(await refusal(owner.as.query(api.learningStaff.overview, {}))).toMatch(/not found/i);
    expect(await refusal(owner.as.mutation(api.learningStaff.runSuite, {}))).toMatch(/not found/i);
  });
});
