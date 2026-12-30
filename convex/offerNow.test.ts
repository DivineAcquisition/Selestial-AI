/**
 * @vitest-environment edge-runtime
 *
 * Offering someone the role in one press, from their own page (hiringOffers.offerNow): the decision, the offer and the
 * Owner's approval, all or nothing, under the same rules as from their own pages.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { refusal } from "../tests/harness";
import { emailsTo } from "../tests/recruiterHarness";
import { hiring, onPath, screened, screeningTestEnv, selfServeOnboarding, type Hiring } from "../tests/screeningHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

let undo: () => void;
beforeEach(() => { undo = screeningTestEnv(); });
afterEach(() => undo());

async function reviewed(options: { openings?: number } = {}) {
  const s = await hiring(options);
  await selfServeOnboarding(s);
  await screened(s);
  const { applicationId, email } = await s.apply("marcus@example.test", {}, { name: "Marcus Bell" });
  await s.settle();
  return { s, applicationId, email };
}
const target = (s: Hiring, applicationId: Id<"applications">) => ({ companyId: s.companyId, applicationId });
const words = { startConditions: "After onboarding is complete.", expectations: "Saturday and Sunday turnovers, 10am to 3pm." };
const kept = (s: Hiring) => s.t.run(async (ctx) => ({
  offers: (await ctx.db.query("hiringOffers").collect()).map((row) => ({ status: row.status, start: row.terms.startConditions, approvedBy: row.approvedBy })),
  approvals: (await ctx.db.query("approvals").collect()).filter((row) => row.proposal?.kind === "send_hiring_offer").map((row) => ({ status: row.status, decidedBy: row.decidedBy })),
  decisions: (await ctx.db.query("hiringDecisions").collect()).map((row) => ({ decision: row.decision, by: row.decidedBy })),
  stage: (await ctx.db.query("applications").first())!.stage,
}));

describe("an offer in one press", () => {
  it("shows the Owner exactly what goes, then sends one email, with the decision and the approval both on record as theirs", async () => {
    const { s, applicationId, email } = await reviewed();
    const shown = (await s.as.query(api.hiringOffers.forApplicant, target(s, applicationId)))!;
    expect(shown).toMatchObject({ role: "Turnover Cleaner", pay: "45% of each job's price", to: email, sends: true, openingsLeft: 2, status: null });
    expect((await kept(s)).offers).toEqual([]);
    expect(await s.as.mutation(api.hiringOffers.offerNow, { ...target(s, applicationId), ...words, mark: shown.mark })).toMatchObject({ sent: true });
    await s.settle();
    const owner = await s.t.run(async (ctx) => (await ctx.db.query("members").first())!._id);
    expect(await kept(s)).toMatchObject({ offers: [{ status: "sent", start: words.startConditions }], approvals: [{ status: "approved", decidedBy: owner }], decisions: [{ decision: "offer", by: owner }], stage: "offer_sent" });
    expect(emailsTo(email).filter((message) => message.text.includes("/c/hiring-offer/"))).toHaveLength(1);
    // Again changes nothing.
    expect(await refusal(s.as.mutation(api.hiringOffers.offerNow, { ...target(s, applicationId), ...words, mark: shown.mark }))).toBeTruthy();
    expect((await kept(s)).offers).toHaveLength(1);
  });

  it("leaves nothing behind when it can't go: no decision, no draft, no approval", async () => {
    const { s, applicationId, email } = await reviewed();
    const { mark } = (await s.as.query(api.hiringOffers.forApplicant, target(s, applicationId)))!;
    const before = await kept(s);
    // The pay changed after the page was opened.
    await s.as.mutation(api.hiringNeeds.setCompensation, { companyId: s.companyId, needId: s.needId, pay: { kind: "share", shareBps: 4000 } });
    expect(await refusal(s.as.mutation(api.hiringOffers.offerNow, { ...target(s, applicationId), ...words, mark }))).toContain("changed since you opened this");
    const fresh = (await s.as.query(api.hiringOffers.forApplicant, target(s, applicationId)))!;
    expect(await refusal(s.as.mutation(api.hiringOffers.offerNow, { ...target(s, applicationId), startConditions: " ", expectations: "x", mark: fresh.mark }))).toContain("Say when they start");
    // Email that can't be sent undoes all of it.
    process.env.EMAIL_PROVIDER = "";
    expect(await refusal(s.as.mutation(api.hiringOffers.offerNow, { ...target(s, applicationId), ...words, mark: fresh.mark }))).toBeTruthy();
    expect(await kept(s)).toEqual(before);
    expect(emailsTo(email).filter((message) => message.text.includes("/c/hiring-offer/"))).toEqual([]);
  });

  it("waits for the Owner when a Manager presses it, shows them no pay, and isn't there for office staff", async () => {
    const { s, applicationId, email } = await reviewed();
    const manager = await s.manager();
    const shown = (await manager.query(api.hiringOffers.forApplicant, target(s, applicationId)))!;
    expect(shown).toMatchObject({ pay: "the pay the Owner approved", sends: false });
    expect(JSON.stringify(shown)).not.toMatch(/45|4500/);
    expect(await manager.mutation(api.hiringOffers.offerNow, { ...target(s, applicationId), ...words, mark: shown.mark })).toMatchObject({ sent: false, detail: expect.stringContaining("Owner approves") });
    expect(await kept(s)).toMatchObject({ offers: [{ status: "awaiting_approval" }], approvals: [{ status: "pending" }], stage: "decision_pending" });
    expect(emailsTo(email).filter((message) => message.text.includes("/c/hiring-offer/"))).toEqual([]);
    // The Owner may press it on the same page instead: the one that waited is taken back, and one offer goes.
    const own = (await s.as.query(api.hiringOffers.forApplicant, target(s, applicationId)))!;
    expect(own).toMatchObject({ status: "awaiting_approval", startConditions: words.startConditions });
    expect(await s.as.mutation(api.hiringOffers.offerNow, { ...target(s, applicationId), ...words, startConditions: "Next Saturday.", mark: own.mark })).toMatchObject({ sent: true });
    await s.settle();
    const after = await kept(s);
    expect(after.offers.filter((row) => row.status === "sent")).toEqual([expect.objectContaining({ start: "Next Saturday." })]);
    expect(after.approvals.filter((row) => row.status === "pending")).toEqual([]);
    expect(emailsTo(email).filter((message) => message.text.includes("/c/hiring-offer/"))).toHaveLength(1);
    const office = await s.office();
    expect(await refusal(office.query(api.hiringOffers.forApplicant, target(s, applicationId)))).toBeTruthy();
  });

  it("keeps to the openings a hiring path shares, however many press at once", async () => {
    const { s, applicationId } = await reviewed({ openings: 1 });
    const second = await s.apply("omar@example.test", {}, { name: "Omar Diaz" });
    await s.settle();
    await onPath(s, "skip_interview_review", { seats: 1 });
    const press = async (id: Id<"applications">) => s.as.mutation(api.hiringOffers.offerNow, { ...target(s, id), ...words, mark: (await s.as.query(api.hiringOffers.forApplicant, target(s, id)))!.mark });
    const pressed = await Promise.allSettled([applicationId, second.applicationId, applicationId, second.applicationId].map(press));
    await s.settle();
    expect(pressed.filter((row) => row.status === "fulfilled")).toHaveLength(1);
    expect((await kept(s)).offers.filter((row) => row.status === "sent")).toHaveLength(1);
  });
});
