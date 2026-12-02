/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-030 to P4-035): access control. Money and cleaner pay stay with the Owner, Sales drafts
 * follow the Owner's routing, access instructions are recorded by an Owner or Manager, a stored file belongs to
 * the company that uploaded it, and a company being deleted takes no one new. Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, HOUR, NOW, person, refusal, seedVisit, start, withLinkSecret } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api } from "./_generated/api";

describe("Owner-only money stays with the Owner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function offered() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const seeded = await seedVisit(as, companyId);
    await as.mutation(api.assignments.offer, { companyId, jobId: seeded.jobId, cleanerId: seeded.cleanerId, respondBy: NOW + 4 * HOUR, payCents: 7200 });
    const office = await addMember(t, as, companyId, "office-a", "office");
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    return { t, as, companyId, office, manager, ...seeded };
  }

  it("does not show an Office member the cleaner's pay through jobs.get", async () => {
    const s = await offered();
    // The Owner sees it; that is the one person meant to.
    expect((await s.as.query(api.jobs.get, { companyId: s.companyId, jobId: s.jobId })).assignments[0].payCents).toBe(7200);
    const seen = await s.office.query(api.jobs.get, { companyId: s.companyId, jobId: s.jobId });
    expect(seen.assignments.map((row) => row.payCents ?? null)).toEqual([null]);
  });

  it("does not show an Office member the cleaner's pay through the job detail panel (details.get)", async () => {
    const s = await offered();
    const detail = await s.office.query(api.details.get, { companyId: s.companyId, ref: { kind: "job", id: s.jobId }, asOf: NOW });
    expect(detail.job!.assignments.map((row) => (row as { payCents?: number | null }).payCents ?? null)).toEqual([null]);
  });

  it("does not show a Manager the cleaner's pay through jobs.get (cleaners.get already hides it from them)", async () => {
    const s = await offered();
    expect("pay" in (await s.manager.query(api.cleaners.get, { companyId: s.companyId, cleanerId: s.cleanerId }))).toBe(false);
    const seen = await s.manager.query(api.jobs.get, { companyId: s.companyId, jobId: s.jobId });
    expect(seen.assignments.map((row) => row.payCents ?? null)).toEqual([null]);
  });

  it("keeps Finance amounts and cleaner pay out of the raw event log an Office member can read (events.recent)", async () => {
    const s = await offered();
    await s.as.mutation(api.expenses.addExpense, { companyId: s.companyId, vendor: "Costco", spentOn: "2027-02-28", amountCents: 12345, taxCents: null, description: null, categoryId: null, link: null, paidWith: null, paidWithNote: null, record: false, clientKey: "review-expense-1" });
    // Finance itself is refused to Office, as designed.
    expect(await refusal(s.office.query(api.expenses.overview, { companyId: s.companyId } as never))).toBeTruthy();
    const events = await s.office.query(api.events.recent, { companyId: s.companyId });
    const money = events
      .filter((event) => {
        const data = (event.data ?? {}) as Record<string, unknown>;
        return data.amountCents !== undefined || data.payCents !== undefined;
      })
      .map((event) => ({ type: event.type, data: event.data }));
    expect(money).toEqual([]);
  });
});

describe("who decides a Sales draft", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => undo());

  it("does not let a Manager send a Sales draft the Owner routed to Owners only, by deciding it on the Sales page", async () => {
    const s = await agentSetup({});
    await s.reviewed();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    await s.text(PROSPECT.phone, "Need a clean, 2 bedrooms 1 bathroom, zip 78701");
    await flush(s.t);
    const [approval] = (await s.as.query(api.approvals.list, { companyId: s.companyId })).filter((row) => row.proposal?.kind === "sales_action");
    expect(approval).toBeTruthy();
    // The Owner decides who approves this action: Owners only.
    await s.as.mutation(api.permissions.setRouting, { companyId: s.companyId, action: approval.action, approver: { kind: "owner" } });
    // The approvals queue honours it.
    expect(await refusal(manager.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" }))).toContain("Only an Owner decides this");

    const actionId = (approval.proposal as { kind: "sales_action"; actionId: string }).actionId;
    const before = s.textsTo(PROSPECT.phone).length;
    // The same draft, decided from the Sales page instead, must be refused just the same.
    await manager.mutation(api.salesActions.decide, { companyId: s.companyId, actionId: actionId as never, decision: "send" }).catch(() => null);
    await flush(s.t);
    const after = { textsSentToCustomer: s.textsTo(PROSPECT.phone).length - before, approval: (await s.t.run((ctx) => ctx.db.get(approval._id)))?.status };
    expect(after).toEqual({ textsSentToCustomer: 0, approval: "pending" });
  });
});

describe("access instructions are the Owner's and Managers'", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not let an Office member overwrite a property's access instructions through a Sales inquiry", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { customerId, propertyId } = await seedVisit(as, companyId);
    await as.mutation(api.properties.update, { companyId, propertyId, accessInstructions: "Lockbox on the back door, code 4821. Alarm 1937." });
    const office = await addMember(t, as, companyId, "office-a", "office");
    // The property page refuses it, as designed.
    expect(await refusal(office.mutation(api.properties.update, { companyId, propertyId, accessInstructions: "Key under the mat" }))).toContain("Only an Owner or Manager");

    const { opportunityId } = await office.mutation(api.salesInquiries.create, { companyId, name: "Dana Whitfield", customerId, kind: "residential", inquiry: "Can we add a second visit?", channel: "sms", clientKey: "review-k1" });
    await office.mutation(api.salesInquiries.setProperty, { companyId, opportunityId, propertyId, accessInstructions: "Key under the mat" }).catch(() => null);
    expect((await t.run((ctx) => ctx.db.get(propertyId)))?.accessInstructions).toBe("Lockbox on the back door, code 4821. Alarm 1937.");
  });
});

describe("a stored file belongs to the company that uploaded it", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not let another company take Beta's uploaded file into its own library (creative.register)", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");
    // Beta files an image (a restricted agreement file: Owner-only inside Beta).
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" })));
    await b.as.mutation(api.agreementFiles.register, { companyId: b.companyId, storageId, name: "ID card.png" });

    // Alpha names Beta's file id in its own Creative Studio.
    await a.as.mutation(api.creative.register, { companyId: a.companyId, storageId, label: "Taken", kind: "image" }).catch(() => null);
    const library = await a.as.query(api.creative.library, { companyId: a.companyId, paginationOpts: { numItems: 20, cursor: null } });
    expect(library.page.map((row) => ({ label: row.label, url: row.url }))).toEqual([]);
  });
});

describe("a company being deleted takes no one new", () => {
  it("does not let an invited person join a company whose deletion has started", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    await withLinkSecret(() => a.as.mutation(api.invitations.create, { companyId: a.companyId, email: "mia@example.com", name: "Mia", role: "manager" }));
    // Selestial staff start the deletion: the company is closed to its team, its links and its agents.
    await t.run((ctx) => ctx.db.patch(a.companyId, { closingAt: Date.now(), suspendedAt: Date.now() }));
    // Its own Owner is shut out, as designed.
    expect(await refusal(a.as.query(api.members.list, { companyId: a.companyId }))).toContain("being deleted");

    const mia = t.withIdentity(person("mia"));
    await mia.mutation(api.members.join, { companyId: a.companyId }).catch(() => null);
    const rows = await t.run(async (ctx) => (await ctx.db.query("members").collect()).filter((row) => row.companyId === a.companyId && row.email === "mia@example.com"));
    expect(rows.map((row) => row.status)).not.toContain("active");
  });
});
