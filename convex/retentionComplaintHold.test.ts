/**
 * @vitest-environment edge-runtime
 *
 * Phase 5 (docs/workflows/09-cross-agent.md): a customer's complaint holds Retention's return offer until it is resolved,
 * across agents. Dana, a former customer (fictional), is prepared a return offer that waits in Approvals. Dana then texts
 * a complaint, which Care takes and turns into a recovery case. Approving the offer sends nothing; the offer is kept.
 * Retention closes its recovery case, but Care is still handling the complaint with Dana, so the offer still waits.
 * Once Care resolves the complaint, the same offer is submitted again, approved and sent, once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup } from "../tests/careHarness";
import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { addMember } from "../tests/harness";
import { careLink, textsTo } from "../tests/retentionHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

vi.setConfig({ testTimeout: 30_000 });

const OFFER = "Hi Dana, we now offer a shorter visit for smaller homes. Would that suit your new place?";

describe("A complaint holds a return offer through resolution", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("holds the offer while Retention or Care has the concern open, and sends it once after Care resolves it", async () => {
    const s = await careSetup();
    const { companyId, as } = s;
    await s.completed({ scope: "A full clean." });
    const customer = await s.t.run(async (ctx) => (await ctx.db.get(s.place.customerId))!);
    await as.mutation(api.clients.setRelationship, { companyId, customerId: customer._id, expectedRevision: customer.revision ?? 0, relationship: "former", note: "Moved to a smaller place." });
    const wording = await as.mutation(api.compliance.addDisclosure, { companyId, channel: "sms", category: "marketing", text: "Yes, text me offers from Alpha Cleaning. Up to 2 a week. Reply STOP to stop." });
    await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customer._id }, channel: "sms", category: "marketing", status: "granted", source: "web_form", disclosureId: wording.disclosureId });
    const offers = () => s.replies().filter((body) => body.includes("shorter visit"));
    const offerAction = () => s.t.run(async (ctx) => (await ctx.db.query("retentionActions").collect()).find((row) => row.companyId === companyId && row.kind === "return_offer")!);
    const approve = async (approvalId: Id<"approvals">) => {
      await as.mutation(api.approvals.decide, { companyId, approvalId, decision: "approved" });
      await flush(s.t);
      await flush(s.t);
    };

    // 1. The offer is prepared and waits for approval.
    expect(await as.mutation(api.retentionAgent.prepareReturnOffer, { companyId, customerId: customer._id, body: OFFER, reason: "They left because they moved to a smaller place." })).toMatchObject({ ok: true, status: "awaiting_approval" });
    const first = (await offerAction()).approvalId!;

    // 2. Dana texts a complaint. Care takes it and opens the recovery case.
    await s.text("The bathroom still looks dirty from the last visit");
    const [request] = await s.requests();
    expect(request).toMatchObject({ category: "complaint" });
    const recoveryId = request.retentionCaseId!;
    expect(recoveryId).toBeTruthy();

    // 3. Approving the offer now sends nothing. The offer is kept, back with a person, and says why.
    await approve(first);
    expect(offers()).toEqual([]);
    expect(await offerAction()).toMatchObject({ status: "proposed", result: expect.stringMatching(/1 open issue .*must be resolved first.*submit it again/) });

    // 4. Retention closes its recovery case, but Care is still handling the complaint with Dana: still held.
    await as.mutation(api.retentionAgent.close, { companyId, caseId: recoveryId, outcome: "handled_by_person", note: "Re-cleaned the bathroom on Thursday." });
    const held = await as.mutation(api.retentionAgent.submit, { companyId, actionId: (await offerAction())._id });
    expect(held).toMatchObject({ status: "proposed", detail: expect.stringContaining("a complaint Care is handling") });
    expect((await as.query(api.approvals.list, { companyId })).filter((row) => row.status === "pending" && row.action === "retention.reactivation_offer")).toEqual([]);
    expect(offers()).toEqual([]);

    // 5. Care resolves the complaint. The same offer is submitted again, approved and sent, once.
    await as.mutation(api.clientCare.resolve, { companyId, requestId: request._id, note: "Dana confirmed the bathroom is fine now." });
    expect(await as.mutation(api.retentionAgent.submit, { companyId, actionId: (await offerAction())._id })).toMatchObject({ status: "awaiting_approval" });
    await approve((await offerAction()).approvalId!);
    expect(offers()).toEqual([OFFER]);
    expect(await offerAction()).toMatchObject({ status: expect.stringMatching(/done|underway/) });
    // A journey across Care, Retention and Approvals: longer than one agent's step.
  }, 20_000);
});

describe("A complaint holds a recurring plan offer the same way", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  /** Dana's first service is done and Retention has asked how it went. */
  async function asked() {
    const s = await careSetup();
    await s.trust();
    await s.completed({ scope: "A full clean of the home." });
    const five = async () => {
      await s.t.mutation(api.retentionCare.submitFeedback, { token: careLink(), rating: 5, clientKey: "clean-key-01" });
      await flush(s.t);
    };
    const offer = async () => (await s.actions()).find((row) => row.kind === "recurring_offer");
    const withSales = () => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.companyId === s.companyId && row.agent === "sales"));
    return { ...s, five, offer, withSales };
  }

  it("prepares none while Care is handling a complaint that has no recovery case yet", async () => {
    const s = await asked();
    await s.allow("retention.offer_recurring_plan");
    // The Owner approves each complaint before a case is opened, and hasn't yet.
    await s.allow("care.complaint_intake", "propose");
    await s.text("The bathroom still looks dirty from the last visit");
    expect((await s.requests())[0]).toMatchObject({ category: "complaint" });
    expect((await s.requests())[0].retentionCaseId).toBeUndefined();
    await s.five();
    expect(await s.offer()).toBeUndefined();
    expect(await s.withSales()).toEqual([]);
  });

  it("does not hand one to Sales when a complaint arrived while it waited for approval", async () => {
    const s = await asked();
    await s.five();
    expect(await s.offer()).toMatchObject({ status: "awaiting_approval" });
    await s.text("The bathroom still looks dirty from the last visit");
    await s.approve((await s.offer())!.approvalId!);
    expect(await s.offer()).toMatchObject({ status: "proposed", result: expect.stringMatching(/must be resolved first/) });
    expect(await s.withSales()).toEqual([]);
  });
});

describe("A person has the client's text conversation", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it.each(["assigned to someone on the team", "agent replies paused in it", "answered from the company's own phone app"] as const)("so Retention doesn't text into it: %s", async (how) => {
    const s = await careSetup();
    await s.trust();
    await s.text("Thanks for today!");
    const conversation = await s.t.run(async (ctx) => (await ctx.db.query("smsConversations").collect()).find((row) => row.companyId === s.companyId)!);
    if (how === "assigned to someone on the team") {
      await addMember(s.t, s.as, s.companyId, "maria", "manager");
      const memberId = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === "manager")!._id);
      await s.as.mutation(api.smsConversations.assign, { companyId: s.companyId, conversationId: conversation._id, memberId });
    } else if (how === "agent replies paused in it") await s.as.mutation(api.smsConversations.pauseAgents, { companyId: s.companyId, conversationId: conversation._id, paused: true });
    else await s.t.run((ctx) => ctx.db.patch(conversation._id, { owner: { kind: "external" }, lastExternalAt: Date.now() }));
    const before = textsTo().length;
    await s.completed({ scope: "A full clean of the home." });
    expect(textsTo()).toHaveLength(before);
    const [action] = (await s.actions()).filter((row) => row.kind === "request_feedback");
    expect(action).toMatchObject({ status: "blocked" });
  });
});
