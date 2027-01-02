/**
 * @vitest-environment edge-runtime
 *
 * Someone the Owner gave Revenue to, such as a Bookkeeper (convex/lib/finance/authority.ts): they read the books, prepare
 * drafts and write down what already happened. Nothing they can call sends, charges, refunds, credits, voids or pays.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { company, person, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { type Area, areasFor, JOBS } from "./lib/areas";
import { FINANCE_CAPABILITIES, holds, KEEPS_BOOKS } from "./lib/finance/authority";
import { localDateKey } from "./lib/finance/settings";

const NOW = Date.now();
const KEEPER = areasFor(JOBS.find((job) => job.id === "bookkeeper")!.parts);

async function team(areas: Area[] | null, role: "manager" | "office" = "office") {
  const t = start();
  const { as: owner, companyId } = await company(t, "owner_a", "Bright Homes");
  const memberId = await t.run((ctx) => ctx.db.insert("members", { companyId, userId: "person_a", userIssuer: "https://clerk.selestial.test", email: "person_a@example.com", name: "Dana", role, status: "active", createdAt: NOW }));
  if (areas) await owner.mutation(api.members.setAreas, { companyId, memberId, areas });
  const customerId = await t.run((ctx) => ctx.db.insert("customers", { companyId, name: "Pat Lee", kind: "home", status: "active", createdAt: NOW }));
  return { t, owner, companyId, memberId, customerId, as: t.withIdentity(person("person_a")) };
}
const line = { id: "a1b2c3d4e5f6", kind: "service" as const, description: "Standard clean", quantity: 1, unitCents: 12_000, amountCents: 0, taxable: false };

describe("a bookkeeper", () => {
  it("prepares an invoice, can't send it, and records the payment once the Owner has", async () => {
    const { owner, as, companyId, customerId, t } = await team(KEEPER);
    const { invoiceId } = await as.mutation(api.finance.createInvoice, { companyId, customerId });
    const { revision } = await as.mutation(api.finance.saveDraft, { companyId, invoiceId, revision: 0, lines: [line], depositCents: null, memo: null });
    expect(await refusal(as.mutation(api.finance.issueInvoice, { companyId, invoiceId, revision, dueDate: null }))).toMatch(/Not allowed/);
    // Issued as the Owner would have: the figures are what matter here, not the issuing.
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(invoiceId))!;
      await ctx.db.patch(invoiceId, { status: "open", number: "INV-1", issuedAt: NOW, dueAt: NOW + 86_400_000, totals: { ...row.totals, balanceCents: 12_000 } });
    });
    const seen = await as.query(api.finance.invoice, { companyId, invoiceId });
    expect(seen.totals.totalCents).toBe(12_000);
    expect(seen.payLink).toBeNull();
    // The company's own day: late in its evening, it is already tomorrow in UTC.
    const today = localDateKey(Date.now(), (await t.run((ctx) => ctx.db.get(companyId)))!.timezone);
    const pay = { companyId, invoiceId, amountCents: 5_000, method: "check" as const, receivedOn: today, reference: null, note: null, confirmedReceived: true, clientKey: "bookkeeper-1" };
    const { paymentId } = await as.mutation(api.finance.recordPayment, pay);
    // History names who did it, to each of them.
    const by = async (who: typeof owner) => (await who.query(api.finance.invoice, { companyId, invoiceId })).timeline.find((row) => row.title === "Payment recorded")!.by;
    expect([await by(as), await by(owner)]).toEqual(["You", "Dana"]);
    // Undoing it, giving money back and changing what is owed are the Owner's.
    for (const refused of [
      () => as.query(api.finance.voidPaymentPreview, { companyId, paymentId }),
      () => as.query(api.finance.refundPreview, { companyId, paymentId, amountCents: 100, alsoCredit: false }),
      () => as.query(api.finance.voidPreview, { companyId, invoiceId }),
      () => as.mutation(api.clientBilling.addCredit, { companyId, customerId, amountCents: 100, reason: "Sorry" }),
    ]) expect(await refusal(refused())).toMatch(/Not allowed/);
  });

  it("throws away a draft nobody has seen", async () => {
    const { as, companyId, customerId } = await team(KEEPER);
    const { invoiceId } = await as.mutation(api.finance.createInvoice, { companyId, customerId });
    const { bindsTo } = await as.query(api.finance.voidPreview, { companyId, invoiceId });
    expect(await as.mutation(api.finance.voidInvoice, { companyId, invoiceId, reason: "Made twice", bindsTo })).toEqual({ already: false });
  });

  it("sees no cleaner pay, and none of the pages that pay anyone", async () => {
    const { t, owner, as, companyId } = await team(KEEPER);
    await t.run((ctx) => ctx.db.patch(companyId, { payTiers: [{ id: "tier1", name: "Lead", shareBps: 4_000 }] }));
    expect((await owner.query(api.finance.settings, { companyId })).tiers).toHaveLength(1);
    expect((await as.query(api.finance.settings, { companyId })).tiers).toEqual([]);
    expect((await as.query(api.finance.overview, { companyId, period: "this_month" })).teamPay.any).toBe(false);
    expect(await refusal(as.query(api.teamPay.overview, { companyId, filter: "review" }))).toMatch(/Not allowed/);
    expect(await refusal(as.query(api.payRelease.view, { companyId, from: "2026-12-01", to: "2026-12-07", asOf: NOW }))).toMatch(/Not allowed/);
  });

  it("keeps expenses, and doesn't mark the Owner paid back", async () => {
    const { as, companyId } = await team(KEEPER);
    expect((await as.query(api.expenses.overview, { companyId, period: "this_month", filter: "review" })).rows).toEqual([]);
    expect(await as.query(api.expenses.rules, { companyId })).toBeTruthy();
    expect(await refusal(as.mutation(api.expenses.markRepaid, { companyId, expenseIds: [], on: "2026-12-01" }))).toMatch(/Not allowed/);
  });
});

describe("who has the books", () => {
  it("nobody by default, not even a Manager with everything", async () => {
    const { as, companyId, customerId } = await team(null, "manager");
    expect(await refusal(as.query(api.finance.overview, { companyId, period: "this_month" }))).toMatch(/Not allowed/);
    expect(await refusal(as.query(api.clientBilling.summary, { companyId, customerId }))).toMatch(/Not allowed/);
    expect((await as.query(api.customers.get, { companyId, customerId })).customer).toMatchObject({ name: "Pat Lee" });
  });

  it("holds only the four that move nothing, and nothing for a Supervisor or someone limited to some branches", () => {
    const areas = ["finance"];
    const held = (role: "owner" | "manager" | "office" | "supervisor", member: { areas?: string[]; scope?: unknown }) => FINANCE_CAPABILITIES.filter((capability) => holds({ role, member }, capability));
    expect(held("owner", {})).toEqual([...FINANCE_CAPABILITIES]);
    for (const role of ["manager", "office"] as const) {
      expect(held(role, { areas })).toEqual([...KEEPS_BOOKS]);
      expect(held(role, {})).toEqual([]);
      expect(held(role, { areas, scope: { branches: [] } })).toEqual([]);
    }
    expect(held("supervisor", { areas })).toEqual([]);
    expect(KEEPS_BOOKS).toEqual(["read", "analyze", "draft", "record"]);
  });

  it("is given only by an Owner who signed in recently, even to someone who has everything else", async () => {
    const { t, owner, companyId, memberId } = await team(null, "manager");
    const stale = t.withIdentity(person("owner_a", { fva: [45, -1] }));
    expect(await refusal(stale.mutation(api.members.setAreas, { companyId, memberId, areas: KEEPER }))).toMatch(/confirm it's you/);
    await owner.mutation(api.members.setAreas, { companyId, memberId, areas: KEEPER });
    // Taking it away never asks.
    await stale.mutation(api.members.setAreas, { companyId, memberId, areas: ["reporting", "admin"] });
  });
});

it("every function open to someone who keeps the books is listed, and names a capability they hold", () => {
  const OPEN = {
    clientBilling: "credit summary",
    expenses: "addExpense addReceipts applyRules expense generateUploadUrl importStatement linkOptions overview recordMany rules saveExpense saveRule statementPreview voidExpense",
    finance: "createInvoice invoice invoiceSources invoices overview recordPayment saveDraft settings statement voidInvoice voidPreview",
    // Read over Revenue's own records. `askBank` asks the provider what became of a charge, and `runCheck` adds the records up.
    recurringMoney: "askBank bill bills checks forPlan prepareMoney runCheck scheduled series summary",
  };
  const dir = join(process.cwd(), "convex");
  const found: Record<string, string> = {};
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
    const parts = readFileSync(join(dir, file), "utf8").split(/\nexport const /).slice(1).filter((part) => /^\w+ = books(?:Query|Mutation)\(/.test(part));
    if (!parts.length) continue;
    found[file.slice(0, -3)] = parts.map((part) => part.match(/^\w+/)![0]).sort().join(" ");
    for (const part of parts) expect(part, part.slice(0, 40)).toMatch(/requireFinance\(ctx, (?:"(?:read|draft|record)"|invoice\.status === "draft" \? "draft" : "edit")\)/);
  }
  expect(found).toEqual(OPEN);
});
