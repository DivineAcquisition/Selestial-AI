/** @vitest-environment edge-runtime */
/**
 * Platform review (P3-017 to P3-022): agreements and e-signing. Hosted reminders and links reach the signers,
 * an ended request can be sent again, a signed replacement supersedes the original, a withdrawal reaches the
 * provider, and agreement uploads take only a company's own new file. Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, start, withLinkSecret } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockSigning, resetMockSigning, signBody, signingProvider } from "./lib/agreements/signing";

const SECRET = "test-signature-webhook-secret-0123456789";

const ANSWERS = {
  counterpartySigner: "Dana Whitfield",
  companySigner: "Pat Owner, Owner",
  governingState: "TX",
  serviceName: "Standard clean",
  scopeSummary: "Kitchen, bathrooms, floors and dusting",
  exclusions: "Inside appliances",
  serviceStandard: "Completed checklist and photos",
  frequency: "one time",
  serviceWindow: "weekdays 9 AM to 1 PM",
  visitDurationHours: 3,
  startDate: "2027-03-02",
  pricePerVisitCents: 18000,
  paymentDueDays: 7,
  paymentMethod: "card on file with the payment provider",
  depositCents: 0,
  suppliesBy: "company",
  specialProducts: "None",
  accessMethod: "Lockbox",
  alarmPets: "A friendly dog",
  rescheduleNoticeHours: 24,
  lateCancelFeeCents: 2500,
  lockoutFeeCents: 2500,
  concernWindowHours: 48,
  correctiveRemedy: "A return visit at no charge",
  additionalWorkApproval: "written approval before any extra work",
  damageReportHours: 24,
};

const RECURRING = { ...ANSWERS, frequency: "weekly", pricePerVisitCents: 12000, monthlyTotalCents: 52000, startDate: "2027-03-15", termMonths: 12, autoRenew: true, renewalNoticeDays: 30, terminationNoticeDays: 30, rateChangeNoticeDays: 30, lateFeePercent: 0 };

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner", "Elm Cleaning");
  const manager = await addMember(t, as, companyId, "manager", "manager");
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, accessInstructions: "Lockbox 1234" });
  const make = (docType = "one_time_residential", extra: Record<string, unknown> = {}) => as.mutation(api.companyAgreements.create, { companyId, docType, links: [{ table: "customers", id: customerId }, { table: "properties", id: propertyId }], ...extra });
  const get = (agreementId: string) => as.query(api.companyAgreements.get, { companyId, agreementId });
  const fill = async (agreementId: string, answers: Record<string, string | number | boolean | string[]> = ANSWERS) => {
    const detail = await get(agreementId);
    const result = await as.mutation(api.companyAgreements.answer, { companyId, agreementId, baseVersion: detail.currentVersion, answers });
    if (!result.ok) throw new Error(`answer failed: ${JSON.stringify(result)}`);
  };
  const approveNow = async (agreementId: string) => {
    const detail = await get(agreementId);
    return as.mutation(api.companyAgreements.approveVersion, { companyId, agreementId, version: detail.currentVersion, hash: detail.version.hash });
  };
  const setSigners = (agreementId: string) =>
    as.mutation(api.companyAgreements.setParties, {
      companyId,
      agreementId,
      parties: [
        { role: "company", name: "Pat Owner", email: "pat@example.com", signer: true, order: 1 },
        { role: "customer", name: "Dana Whitfield", email: "dana@example.com", signer: true, order: 2 },
      ],
    });
  const ready = async (docType = "one_time_residential", answers: Record<string, string | number | boolean | string[]> = ANSWERS) => {
    const id = await make(docType);
    await fill(id, answers);
    await setSigners(id);
    await approveNow(id);
    return id;
  };
  const deliver = async (type: string, requestId: string, over: Record<string, unknown> = {}) => {
    const body = JSON.stringify({ eventId: `evt-${Math.random().toString(36).slice(2)}`, requestId, type, at: Date.now(), ...over });
    return t.fetch("/webhooks/signature", { method: "POST", headers: { "x-selestial-signature": await signBody(SECRET, body) }, body });
  };
  const signAll = async (providerRequestId: string) => {
    for (const email of ["pat@example.com", "dana@example.com"]) await deliver("signed", providerRequestId, { signerEmail: email });
  };
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return { t, as, companyId, manager, customerId, propertyId, make, get, fill, approveNow, setSigners, ready, deliver, signAll, settle };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-03-01T12:00:00Z"));
  process.env.SIGNATURE_PROVIDER = "mock";
  process.env.SIGNATURE_WEBHOOK_SECRET = SECRET;
  resetMockSigning();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.SIGNATURE_PROVIDER;
  delete process.env.SIGNATURE_WEBHOOK_SECRET;
});

describe("Agreements and e-signing", () => {
  it("A1: 'Remind signers' on a Selestial-hosted request actually sends each waiting signer a reminder", async () => {
    delete process.env.SIGNATURE_PROVIDER;
    await withLinkSecret(async () => {
      const s = await setup();
      const id = await s.ready();
      await s.as.mutation(api.agreementSigning.send, { companyId: s.companyId, agreementId: id });
      await s.settle();
      // Every planned message, whatever its purpose.
      const signingMessages = async () => await s.t.run((ctx) => ctx.db.query("messages").collect());
      const before = (await signingMessages()).length;
      expect((await signingMessages()).filter((m) => m.purpose === "signature_request")).toHaveLength(2);
      const result = await s.as.mutation(api.agreementSigning.remindSigners, { companyId: s.companyId, agreementId: id });
      // The owner is told two reminders went out, and the activity log says "sent a reminder to signers".
      expect(result.reminded).toBe(2);
      await s.settle();
      const after = (await signingMessages()).length;
      // Correct: something is actually sent to the two people who have not signed.
      expect(after, "no reminder message was queued for any signer").toBeGreaterThan(before);
    });
  });

  it("A2: an approved agreement whose signing request expired can be sent again without rewriting its text", async () => {
    const s = await setup();
    const id = await s.ready();
    await s.as.mutation(api.agreementSigning.send, { companyId: s.companyId, agreementId: id });
    await s.settle();
    vi.setSystemTime(Date.now() + 15 * 24 * 60 * 60 * 1000);
    await s.t.mutation(internal.agreementSigning.sweep, {});
    const expired = await s.get(id);
    expect(expired.workflow).toBe("expired");
    // The approved version is still the current one and its text is unchanged.
    expect(expired.approvedVersion).toBe(expired.currentVersion);
    const { blockers } = await s.as.query(api.agreementSigning.blockers, { companyId: s.companyId, agreementId: id });
    expect(blockers, "the only way out is to edit the text and re-approve").toEqual([]);
  });

  it("A3: once a replacement is signed, the agreement it replaced is superseded and stops asking for a renewal decision", async () => {
    const s = await setup();
    const original = await s.ready("recurring_residential", RECURRING);
    await s.as.mutation(api.agreementSigning.send, { companyId: s.companyId, agreementId: original });
    await s.settle();
    await s.signAll(mockSigning.requests[0]!.providerRequestId);
    expect((await s.get(original)).workflow).toBe("signed");

    // The owner starts the replacement from the signed agreement, approves it, and the client signs it.
    const replacement = await s.as.mutation(api.companyAgreements.amend, { companyId: s.companyId, agreementId: original, kind: "replacement" });
    await s.approveNow(replacement);
    await s.as.mutation(api.agreementSigning.send, { companyId: s.companyId, agreementId: replacement });
    await s.settle();
    await s.signAll(mockSigning.requests[1]!.providerRequestId);
    const signedReplacement = await s.get(replacement);
    expect(signedReplacement).toMatchObject({ workflow: "signed", supersedes: original });

    vi.setSystemTime(new Date("2028-02-20T12:00:00Z"));
    await s.t.mutation(internal.agreementRenewals.sweep, {});
    const tasks = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((t) => t.key?.startsWith(`agreement-renewal:${original}`)));
    const status = (await s.get(original)).lifecycle.status;
    expect({ status, renewalTasksForReplaced: tasks.length }).toEqual({ status: "superseded", renewalTasksForReplaced: 0 });
  });

  it("A4: a request withdrawn while it is being handed to the provider is withdrawn at the provider too", async () => {
    const s = await setup();
    const id = await s.ready();
    const requestId = (await s.as.mutation(api.agreementSigning.send, { companyId: s.companyId, agreementId: id })) as Id<"agreementSignatureRequests">;
    // The dispatch action, step 1: it reads the queued request and the provider accepts it (a network call).
    const data = await s.t.query(internal.agreementSigning.forDispatch, { requestId });
    if (!data || "problem" in data) throw new Error("not dispatchable");
    const created = await signingProvider()!.createRequest({ agreementId: data.agreementId, version: data.version, hash: data.hash, title: data.title, markdown: data.markdown, signers: data.signers, expiresAt: data.expiresAt, idempotencyKey: `agreement-request-${requestId}` });
    if (!created.ok) throw new Error("provider refused");
    // Meanwhile the owner notices a mistake and withdraws.
    await s.as.mutation(api.agreementSigning.withdrawRequest, { companyId: s.companyId, agreementId: id, reason: "Wrong price" });
    // The dispatch action, step 2: it records the provider's answer.
    await s.t.mutation(internal.agreementSigning.dispatchResult, { requestId, providerRequestId: created.providerRequestId });
    await s.settle();
    expect((await s.get(id)).workflow).toBe("withdrawn");
    // Correct: the provider is told to stop, so the client is not left with a live request to sign.
    expect(mockSigning.requests[0]!.withdrawn, "the provider still holds a live, signable request for a withdrawn agreement").toBe(true);
  });

  it("A5: a Selestial-hosted request for an agreement with no linked customer still reaches its signers", async () => {
    delete process.env.SIGNATURE_PROVIDER;
    await withLinkSecret(async () => {
      const s = await setup();
      // A new client who is not in the customer list yet: the owner names the signers by email.
      const id = await s.make("one_time_residential", { links: [] });
      await s.fill(id, { ...ANSWERS, counterpartyName: "Dana Whitfield", serviceAddress: "12 Elm St, Austin, TX 78701" });
      await s.setSigners(id);
      await s.approveNow(id);
      await s.as.mutation(api.agreementSigning.send, { companyId: s.companyId, agreementId: id });
      await s.settle();
      expect((await s.get(id)).workflow).toBe("sent");
      const links = await s.t.run((ctx) => ctx.db.query("agreementSigningLinks").collect());
      expect(links).toHaveLength(2);
      const messages = (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.purpose === "signature_request");
      // Correct: each signer is sent their link (or sending is refused up front). Today the request says "sent" and nobody gets anything.
      expect(messages.length, "the request is 'sent' but no signer was sent a link").toBe(2);
    });
  });

  it("A6: another company's stored file (here a signed contract) cannot be registered, read or left for deletion through agreement uploads", async () => {
    const s = await setup();
    const id = await s.ready();
    await s.as.mutation(api.agreementSigning.send, { companyId: s.companyId, agreementId: id });
    await s.settle();
    await s.signAll(mockSigning.requests[0]!.providerRequestId);
    await s.settle();
    const request = await s.t.run(async (ctx) => (await ctx.db.query("agreementSignatureRequests").collect())[0]!);
    const victimFile = request.signedFileId!;
    expect(victimFile).toBeTruthy();

    const other = await company(s.t, "mallory", "Other Company");
    let leaked = "";
    try {
      const fileId = await other.as.mutation(api.agreementFiles.register, { companyId: other.companyId, storageId: victimFile, name: "contract.md" });
      await s.settle();
      const done = await other.as.mutation(api.agreementFiles.finalize, { companyId: other.companyId, fileId, classification: "agreement", docType: "scope_of_work" });
      leaked = (await other.as.query(api.companyAgreements.get, { companyId: other.companyId, agreementId: done.agreementId! })).version.markdown;
    } catch {
      // Refused: correct.
    }
    expect(leaked.includes("Dana Whitfield") || leaked.includes("Elm Cleaning"), "another company read Elm Cleaning's signed contract").toBe(false);
  });
});
