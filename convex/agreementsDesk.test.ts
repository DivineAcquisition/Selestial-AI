/**
 * Whose turn it is on each agreement (lib/agreements/standing.ts), and the presses that move one along from there: an email
 * that never arrived and is sent to the right address, and an agreement a person lets renew.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, refusal, start, withLinkSecret } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockSigning, resetMockSigning, signBody } from "./lib/agreements/signing";

const SECRET = "test-signature-webhook-secret-0123456789";
const ANSWERS = {
  counterpartySigner: "Dana Whitfield", companySigner: "Pat Owner, Owner", governingState: "TX", serviceName: "Standard clean", scopeSummary: "Kitchen and floors", exclusions: "Inside appliances", serviceStandard: "Completed checklist",
  frequency: "weekly", serviceWindow: "weekdays 9 AM to 1 PM", visitDurationHours: 3, startDate: "2027-01-15", pricePerVisitCents: 12000, monthlyTotalCents: 52000, paymentDueDays: 7, paymentMethod: "check", depositCents: 0, suppliesBy: "company",
  specialProducts: "None", accessMethod: "Lockbox", alarmPets: "None", rescheduleNoticeHours: 24, lateCancelFeeCents: 2500, lockoutFeeCents: 2500, concernWindowHours: 48, correctiveRemedy: "A return visit", additionalWorkApproval: "not offered",
  damageReportHours: 24, termMonths: 12, autoRenew: true, renewalNoticeDays: 30, terminationNoticeDays: 30, rateChangeNoticeDays: 30, lateFeePercent: 0,
};
const DANA = "dana@exmaple.com";
const PAT = "pat@example.com";

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner", "Elm Cleaning");
  const office = await addMember(t, as, companyId, "office", "office");
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: DANA });
  const get = (agreementId: string) => as.query(api.companyAgreements.get, { companyId, agreementId });
  const desk = (who = as) => who.query(api.companyAgreements.overview, { companyId });
  const list = (view: "you" | "them" | "signed" | "failed" | "signatures", who = as) => who.query(api.companyAgreements.list, { companyId, view }).then((r) => r.rows.map((row) => row.id));
  const draft = (extra: Record<string, unknown> = {}) => as.mutation(api.companyAgreements.create, { companyId, docType: "recurring_residential", links: [{ table: "customers", id: customerId }], ...extra });
  const ready = async (answers: Record<string, string | number | boolean> = {}) => {
    const id = await draft();
    const first = await get(id);
    const saved = await as.mutation(api.companyAgreements.answer, { companyId, agreementId: id, baseVersion: first.currentVersion, answers: { ...ANSWERS, serviceAddress: "12 Elm St, Austin, TX 78701", ...answers } });
    if (!saved.ok) throw new Error(saved.message);
    await as.mutation(api.companyAgreements.setParties, { companyId, agreementId: id, parties: [{ role: "company", name: "Pat Owner", email: PAT, signer: true, order: 1 }, { role: "customer", name: "Dana Whitfield", email: DANA, signer: true, order: 2 }] });
    const now = await get(id);
    await as.mutation(api.companyAgreements.approveVersion, { companyId, agreementId: id, version: now.currentVersion, hash: now.version.hash });
    return id;
  };
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const send = async (agreementId: string) => {
    await as.mutation(api.agreementSigning.send, { companyId, agreementId });
    await settle();
    return mockSigning.requests.at(-1)!.providerRequestId;
  };
  const report = async (type: string, requestId: string, signerEmail?: string) => {
    const body = JSON.stringify({ eventId: `evt-${Math.random().toString(36).slice(2)}`, requestId, type, at: Date.now(), signerEmail });
    await t.fetch("/webhooks/signature", { method: "POST", headers: { "x-selestial-signature": await signBody(SECRET, body) }, body });
    await settle();
  };
  const signed = async (answers: Record<string, string | number | boolean> = {}) => {
    const id = await ready(answers);
    const request = await send(id);
    for (const email of [PAT, DANA]) await report("signed", request, email);
    return id;
  };
  return { t, as, companyId, office, get, desk, list, draft, ready, send, report, signed, settle };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-03-01T15:00:00Z"));
  process.env.SIGNATURE_PROVIDER = "mock";
  process.env.SIGNATURE_WEBHOOK_SECRET = SECRET;
  resetMockSigning();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.SIGNATURE_PROVIDER;
  delete process.env.SIGNATURE_WEBHOOK_SECRET;
});

describe("whose turn it is", { timeout: 30_000 }, () => {
  it("puts an email that never arrived first, though the request is still open", async () => {
    const s = await setup();
    const blank = await s.draft();
    const id = await s.ready();
    const request = await s.send(id);
    expect((await s.desk()).you.items.map((row) => row.id)).toEqual([blank]);
    expect(await s.list("them")).toEqual([id]);
    await s.report("bounced", request, DANA);
    const desk = await s.desk();
    expect(desk.you.count).toBe(2);
    expect(desk.you.items.map((row) => [row.id, row.standing.kind, row.standing.who])).toEqual([[id, "not_arrived", "Dana Whitfield"], [blank, "draft", null]]);
    expect(desk.you.items[0]).toMatchObject({ workflow: "sent", money: { visitCents: 12000, monthCents: 52000, frequency: "weekly" } });
    // The count and the list behind it are the same answer, and it is still out to sign as well.
    expect(desk.views.find((view) => view.view === "failed")).toMatchObject({ count: 1 });
    expect(await s.list("failed")).toEqual([id]);
    expect(await s.list("you")).toContain(id);
    expect(await s.list("them")).toEqual([]);
    expect(await s.list("signatures")).toEqual([id]);
  });

  it("says who has it, when they opened it, and when only the company's own signature is missing", async () => {
    const s = await setup();
    const id = await s.ready();
    const request = await s.send(id);
    await s.report("delivered", request, DANA);
    expect((await s.get(id)).standing).toMatchObject({ kind: "with_signer", yours: false, who: "Dana Whitfield", opened: null });
    await s.report("viewed", request, DANA);
    expect((await s.get(id)).standing.opened).toBeTypeOf("number");
    await s.report("signed", request, DANA);
    expect((await s.get(id)).standing).toMatchObject({ kind: "your_signature", yours: true, who: "Pat Owner" });
    await s.report("signed", request, PAT);
    expect((await s.get(id)).standing).toMatchObject({ kind: "in_force", yours: false });
    expect(await s.list("signed")).toEqual([id]);
  });

  it("asks only what the person's role may do", async () => {
    const s = await setup();
    const id = await s.draft();
    expect((await s.desk(s.office)).you.items.map((row) => row.id)).toEqual([id]);
    await s.as.mutation(api.companyAgreements.submitForReview, { companyId: s.companyId, agreementId: id });
    // Approving is a manager's: the office sees it is with someone, not that it is theirs.
    expect((await s.desk(s.office)).you.count).toBe(0);
    expect(await s.list("them", s.office)).toEqual([id]);
    expect((await s.desk()).you.items[0].standing.kind).toBe("review");
  });
});

describe("an email that never arrived", { timeout: 30_000 }, () => {
  it("is noticed on Selestial's own signing, from the email service's report", async () => {
    delete process.env.SIGNATURE_PROVIDER;
    await withLinkSecret(async () => {
      const s = await setup();
      const id = await s.ready();
      await s.as.mutation(api.agreementSigning.send, { companyId: s.companyId, agreementId: id });
      await s.settle();
      // With no email service connected nothing can go, and the agreement says so rather than "sent".
      expect((await s.get(id)).standing.kind).toBe("not_arrived");
      expect((await s.get(id)).requests[0].signers[0].problem).toMatch(/Email isn't connected/);
      const toDana = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((m) => m.purpose === "signature_request" && m.dedupeKey?.endsWith(DANA)));
      // As the email service leaves it once it took the message, then its report that the address refused it.
      await s.t.run(async (ctx) => {
        const request = (await ctx.db.query("agreementSignatureRequests").collect())[0]!;
        await ctx.db.patch(request._id, { signers: request.signers.map((signer) => ({ ...signer, status: "pending" as const, problem: undefined })) });
        for (const seen of await ctx.db.query("agreementProviderEvents").collect()) await ctx.db.delete(seen._id);
        await ctx.db.patch(toDana!._id, { status: "sent", to: DANA, provider: "mock-email", providerMessageId: "m-dana" });
      });
      expect((await s.get(id)).standing.kind).toBe("with_signer");
      await s.t.mutation(internal.messaging.receipt, { provider: "mock-email", eventId: "b1", providerMessageId: "m-dana", outcome: "bounced" });
      const detail = await s.get(id);
      expect(detail.standing).toMatchObject({ kind: "not_arrived", who: "Dana Whitfield", yours: true });
      expect(detail.requests[0].signers.find((signer) => signer.email === DANA)).toMatchObject({ status: "bounced", problem: "The address rejected the message." });
      expect(detail.requests[0].signers.find((signer) => signer.email === PAT)!.status).toBe("pending");
    });
  });

  it("goes out again to the right address, approved again by whoever pressed", async () => {
    const s = await setup();
    const id = await s.ready();
    const first = await s.send(id);
    await s.report("signed", first, PAT);
    await s.report("bounced", first, DANA);
    const args = { companyId: s.companyId, agreementId: id, wrong: DANA };
    expect(await refusal(s.office.mutation(api.agreementSigning.fixAddress, { ...args, right: "dana@example.com" }))).toMatch(/cannot approve/);
    expect(await refusal(s.as.mutation(api.agreementSigning.fixAddress, { ...args, right: "dana at example" }))).toMatch(/full email address/);
    expect(await refusal(s.as.mutation(api.agreementSigning.fixAddress, { ...args, right: DANA }))).toMatch(/didn't work/);
    expect(await refusal(s.as.mutation(api.agreementSigning.fixAddress, { ...args, wrong: PAT, right: "pat2@example.com" }))).toMatch(/isn't known to have failed/);
    const before = await s.get(id);
    vi.setSystemTime(Date.now() + 60_000);
    await s.as.mutation(api.agreementSigning.fixAddress, { ...args, right: " Dana@Example.com " });
    await s.settle();
    const after = await s.get(id);
    expect(after).toMatchObject({ workflow: "sent", approvedVersion: before.approvedVersion, approvedBy: "owner", standing: { kind: "with_signer" } });
    expect(after.approvedAt!).toBeGreaterThan(before.approvedAt!);
    expect(after.version.hash).toBe(before.version.hash);
    expect(after.parties.map((party) => party.email)).toEqual([PAT, "dana@example.com"]);
    // A new request everyone signs; the old one is ended where it was sent from.
    expect(after.requests).toHaveLength(2);
    expect(after.requests[0].signers.map((signer) => [signer.email, signer.status])).toEqual([[PAT, "pending"], ["dana@example.com", "pending"]]);
    expect(after.requests[1].status).toBe("withdrawn");
    expect(mockSigning.requests[0].withdrawn).toBe(true);
    const activity = await s.as.query(api.companyAgreements.activity, { companyId: s.companyId, agreementId: id });
    expect(activity.map((row) => row.text)).toContain("corrected a signer's email address and approved the version again");
    // Pressed twice, the second changes nothing.
    expect(await refusal(s.as.mutation(api.agreementSigning.fixAddress, { ...args, right: "dana@example.com" }))).toMatch(/changed since/);
  });

  it("isn't a way around two people approving", async () => {
    const s = await setup();
    const id = await s.ready();
    const request = await s.send(id);
    await s.report("bounced", request, DANA);
    await s.t.run(async (ctx) => ctx.db.patch(ctx.db.normalizeId("agreements", id)!, { requiresSecondApproval: true }));
    expect(await refusal(s.as.mutation(api.agreementSigning.fixAddress, { companyId: s.companyId, agreementId: id, wrong: DANA, right: "dana@example.com" }))).toMatch(/two people/);
    expect((await s.get(id)).requests).toHaveLength(1);
  });
});

describe("the end of a term", { timeout: 30_000 }, () => {
  it("shows the last day to say no, and moves on by its own term when a person lets it renew", async () => {
    const s = await setup();
    const id = await s.signed();
    vi.setSystemTime(new Date("2027-12-14T15:00:00Z"));
    await s.t.mutation(internal.agreementRenewals.sweep, {});
    vi.setSystemTime(new Date("2027-12-16T15:00:00Z"));
    await s.t.mutation(internal.agreementRenewals.sweep, {});
    const openTasks = () => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((task) => task.key?.startsWith("agreement-renewal:") && task.status !== "done").length);
    expect(await openTasks()).toBe(1);
    expect((await s.get(id)).standing).toMatchObject({ kind: "renewal", yours: true, renewal: { on: "2028-01-15", renewsItself: true, noticeDays: 30, sayNoBy: "2027-12-16", nextEnd: "2029-01-15" } });
    const press = (who = s.as, endsOn = "2028-01-15") => who.mutation(api.companyAgreements.letItRenew, { companyId: s.companyId, agreementId: id, endsOn });
    expect(await refusal(press(s.office))).toMatch(/cannot manage dates/);
    await press();
    const after = await s.get(id);
    expect(after.lifecycle).toMatchObject({ effectiveOn: "2027-01-15", renewalOn: "2029-01-15", expiresOn: "2029-01-15" });
    expect(after.standing).toMatchObject({ kind: "in_force", yours: false });
    expect(await openTasks()).toBe(0);
    // Pressed twice, it renews once.
    expect(await refusal(press())).toMatch(/dates have changed/);
    expect((await s.get(id)).lifecycle.expiresOn).toBe("2029-01-15");
  });

  it("never renews one that only ends, or one that isn't signed", async () => {
    const s = await setup();
    const ends = await s.signed({ autoRenew: false });
    vi.setSystemTime(new Date("2027-12-14T15:00:00Z"));
    expect((await s.get(ends)).standing).toMatchObject({ kind: "renewal", renewal: { renewsItself: false, sayNoBy: null } });
    expect(await refusal(s.as.mutation(api.companyAgreements.letItRenew, { companyId: s.companyId, agreementId: ends, endsOn: "2028-01-15" }))).toMatch(/doesn't renew itself/);
    const open = await s.ready();
    expect(await refusal(s.as.mutation(api.companyAgreements.letItRenew, { companyId: s.companyId, agreementId: open, endsOn: "2028-01-15" }))).toMatch(/Only a signed/);
  });
});

it("knows how often three times a week is, so an office's month isn't called wrong", { timeout: 30_000 }, async () => {
  const s = await setup();
  const three = await s.ready({ frequency: "three times a week", pricePerVisitCents: 14000, monthlyTotalCents: 182000 });
  expect((await s.get(three)).readiness.warnings).toEqual([]);
  const weekly = await s.ready({ frequency: "weekly", pricePerVisitCents: 14000, monthlyTotalCents: 182000 });
  expect((await s.get(weekly)).readiness.warnings.join(" ")).toMatch(/\$606\.67 a month/);
});
