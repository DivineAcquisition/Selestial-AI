/** @vitest-environment edge-runtime */
/**
 * The presenter demo's Recruiter scenario (docs/presenter/scenarios-recruiter-marketing.md): Juniper's applicants
 * are where the dataset says, and one new applicant goes from the careers page to an accepted offer and onboarding,
 * with every decision and the offer's approval made by the presenter, as the Owner, through the product.
 */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { start, type T } from "../tests/harness";
import { playScenario, presenter, resetAs, settle, demoBackendForEachTest } from "../tests/presenterHarness";
import { APPLICANTS, exampleEmail } from "./lib/presenter/dataset";

demoBackendForEachTest();

// No sender is set here, as on a fresh demo deployment: senders.ts gives the presenter demo its .test sender, and
// every email goes to the demo outbox.

async function stateOf(t: T) {
  const session = await t.withIdentity(presenter).query(api.presenter.session, {});
  return session.scenarios.find((row) => row.id === "recruiter")!;
}

/** What the presenter does in the product for each of their steps, as the Owner. */
function presenterActs(t: T, companyId: Id<"companies">) {
  const as = t.withIdentity(presenter);
  const application = async () => {
    const state = await stateOf(t);
    void state;
    const rows = await as.query(api.applications.list, { companyId });
    return rows;
  };
  return async (step: string) => {
    // Advance never does the presenter's step: pressing it again changes nothing.
    const before = await stateOf(t);
    expect(await as.action(api.presenter.advance, { scenario: "recruiter" })).toMatchObject({ moved: false });
    expect((await stateOf(t)).state!.step).toBe(before.state!.step);
    const rows = await application();
    const mine = rows.find((row) => row.stage !== "withdrawn" && row.stage !== "closed" && row.name === "Camila Reyes") ?? rows.find((row) => row.name === "Camila Reyes")!;
    const applicationId = mine.applicationId as Id<"applications">;
    if (step === "interview") await as.mutation(api.applications.decide, { companyId, applicationId, decision: "interview" });
    if (step === "offer") {
      const detail = await as.query(api.applications.get, { companyId, applicationId });
      const interviewId = detail.interviews[0]._id;
      await as.mutation(api.interviews.feedback, { companyId, interviewId, attended: true, notes: "Warm, on time, knew the checklist.", recommendation: "advance" });
      await as.mutation(api.applications.decide, { companyId, applicationId, decision: "offer" });
    }
    if (step === "drafted") {
      const offerId = await as.mutation(api.hiringOffers.draft, { companyId, applicationId, startConditions: "After onboarding and one shadow shift with Rosa.", expectations: "Three weekdays and some Saturdays." });
      await as.mutation(api.hiringOffers.requestSend, { companyId, offerId });
    }
    if (step === "approved") {
      const pending = (await as.query(api.approvals.list, { companyId })).filter((row) => row.action === "recruiter.send_offer");
      expect(pending).toHaveLength(1);
      await as.mutation(api.approvals.decide, { companyId, approvalId: pending[0]._id, decision: "approved" });
    }
    await settle(t);
  };
}

describe("the Recruiter scenario", () => {
  it("seeds Juniper's applicants at their stages through the product", { timeout: 60_000 }, async () => {
    const t = start();
    const made = await resetAs(t);
    expect(made.counts).toMatchObject({ applicants: APPLICANTS.length, hiringRoles: 1, offers: 2, onboarding: 1 });
    const rows = await t.withIdentity(presenter).query(api.applications.list, { companyId: made.companyId });
    const stageOf = (name: string) => rows.find((row) => row.name === name)?.stage;
    expect(rows).toHaveLength(APPLICANTS.length);
    expect(stageOf("Hannah Lowe")).toBe("invited");
    expect(stageOf("Diego Alvarez")).toBe("application_started");
    expect(stageOf("Tasha Greene")).toBe("screening");
    expect(stageOf("Luis Herrera")).toBe("screening");
    expect(stageOf("Brianna Scott")).toBe("interview");
    expect(stageOf("Maya Thompson")).toBe("interview");
    expect(stageOf("Kofi Mensah")).toBe("decision_pending");
    expect(stageOf("Grace Liu")).toBe("offer_sent");
    expect(stageOf("Elena Petrova")).toBe("onboarding_handoff");
    expect(stageOf("Andre Dubois")).toBe("withdrawn");
    // Brianna's interview is booked for a time still to come; Kofi's took place before the demo began.
    const board = await t.withIdentity(presenter).query(api.interviews.board, { companyId: made.companyId });
    const brianna = board.interviews.find((row) => row.applicant === "Brianna Scott")!;
    expect(brianna).toMatchObject({ status: "confirmed" });
    expect(brianna.startsAt!).toBeGreaterThan(Date.now());
    const kofi = board.interviews.find((row) => row.applicant === "Kofi Mensah");
    if (kofi) expect(kofi.startsAt!).toBeLessThan(Date.now());
    // Every applicant address is fictional.
    for (const row of APPLICANTS) expect(exampleEmail(row.name)).toMatch(/@example\.com$/);
  });

  it("plays from the careers page to an accepted offer and onboarding, with the presenter's own approval", { timeout: 60_000 }, async () => {
    const t = start();
    const made = await resetAs(t);
    const companyId = made.companyId;
    const as = t.withIdentity(presenter);
    const acted: string[] = [];
    const act = presenterActs(t, companyId);
    const said = await playScenario(t, "recruiter", async (step) => {
      acted.push(step);
      await act(step);
    });
    expect(acted).toEqual(["interview", "offer", "drafted", "approved"]);
    const state = await stateOf(t);
    expect(state.state, said.join("\n")).toMatchObject({ status: "done" });

    // The real records: an offer a person approved and the applicant accepted, and her onboarding.
    const rows = await as.query(api.applications.list, { companyId });
    const camila = rows.find((row) => row.name === "Camila Reyes")!;
    expect(camila).toMatchObject({ source: "website", stage: "onboarding_handoff" });
    const offers = await as.query(api.hiringOffers.board, { companyId });
    const offer = offers.rows.find((row) => row.applicationId === camila.applicationId)!.offers[0];
    expect(offer.status).toBe("accepted");
    const queue = await as.query(api.onboarding.queue, { companyId });
    const handoff = queue.find((row) => row.applicationId === camila.applicationId)!;
    expect(handoff).toMatchObject({ applicant: "Camila Reyes", workerStatus: "onboarding", dispatchReady: false });
    // Every message went to the demo outbox, on the demo's own links.
    const outbox = await as.query(api.presenter.outbox, { limit: 200 });
    const toCamila = outbox.filter((row) => row.address === exampleEmail("Camila Reyes"));
    expect(toCamila.some((row) => row.body.includes("/c/interview/"))).toBe(true);
    expect(toCamila.some((row) => row.body.includes("/c/hiring-offer/"))).toBe(true);
    for (const row of outbox) expect(row.body).not.toMatch(/https:\/\/(app\.|link\.)?selestial\.io(?!\/(privacy|terms)\b)/);

    // Starting again makes a fresh applicant: nothing is doubled or reused.
    await as.action(api.presenter.startScenario, { scenario: "recruiter" });
    await settle(t);
    await as.action(api.presenter.advance, { scenario: "recruiter" });
    await settle(t);
    const after = await as.query(api.applications.list, { companyId });
    expect(after.filter((row) => row.name === "Camila Reyes")).toHaveLength(1);
    expect(after.filter((row) => row.name === "Owen Fletcher")).toHaveLength(1);
    expect(after).toHaveLength(rows.length + 1);
  });
});
