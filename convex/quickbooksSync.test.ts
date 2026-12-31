/**
 * @vitest-environment edge-runtime
 *
 * Copying to QuickBooks Online, against a stand-in that keeps books as Intuit's does: it adds up totals, refuses a second
 * customer with one name, a stale SyncToken and a line that isn't quantity times price, and answers a repeated request id with
 * what it made the first time. Nothing reaches the network. What Intuit itself does is proven on a sandbox company
 * (docs/integrations/quickbooks.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seal } from "./lib/recruiter/secrets";
import { forgetDiscoveryForTests } from "./lib/quickbooks/oauth";
import { setQuickBooksFetchForTests } from "./quickbooks";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 11)));
const ENV = { QUICKBOOKS_CLIENT_ID: "id", QUICKBOOKS_CLIENT_SECRET: "not-real", QUICKBOOKS_ENVIRONMENT: "sandbox", MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://d.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };
const NOW = Date.UTC(2027, 2, 3, 18);
const DAY = 86_400_000;

type Books = Record<string, unknown> & { Id: string; SyncToken: string; TotalAmt?: number; voided?: boolean };
type Line = { Amount: number; SalesItemLineDetail?: { Qty?: number; UnitPrice?: number } };

/** `hook` may answer instead, before the write ("lost before") or after it was kept ("lost after"). */
function books() {
  const kept: Record<string, Books[]> = { Customer: [], Invoice: [], Payment: [], RefundReceipt: [], Item: [], Account: [] };
  const answers = new Map<string, string>();
  const writes: string[] = [];
  let ids = 100;
  const state = { hook: null as null | ((entity: string, body: Record<string, unknown>) => "busy" | "lost" | { code: string } | null), addTax: 0 };
  kept.Account.push(...[["1", "Services", "Income"], ["2", "Undeposited Funds", "Other Current Asset"], ["3", "Sales Tax Payable", "Other Current Liability"], ["4", "Rent", "Expense"]].map(([Id, Name, AccountType]) => ({ Id, Name, AccountType, SyncToken: "0" })));
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", intuit_tid: "tid" } });
  const fault = (code: string, Message = "Refused") => json({ Fault: { type: "ValidationFault", Error: [{ code, Message }] } }, 400);
  setQuickBooksFetchForTests(async (address, init) => {
    const url = new URL(address);
    if (url.pathname.includes("openid")) return json({ authorization_endpoint: "https://appcenter.intuit.com/connect/oauth2", token_endpoint: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", revocation_endpoint: "https://developer.api.intuit.com/v2/oauth2/tokens/revoke" });
    const query = url.searchParams.get("query");
    if (query) {
      const [, entity, where] = /^select \* from (\w+) where (.+) maxresults \d+$/.exec(query)!;
      const tests = [...where.matchAll(/([A-Za-z]+) = (?:'((?:[^'\\]|\\.)*)'|true)/g)].map((m) => [m[1], m[2]?.replace(/\\(.)/g, "$1")] as const);
      const rows = kept[entity].filter((row) => tests.every(([name, value]) => name === "Active" || (name === "CustomerRef" ? (row.CustomerRef as { value: string }).value : row[name]) === value));
      return json({ QueryResponse: rows.length ? { [entity]: rows } : {} });
    }
    const entity = Object.keys(kept).find((name) => url.pathname.endsWith(`/${name.toLowerCase()}`))!;
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    const request = url.searchParams.get("requestid");
    if (request && request.length > 50) return fault("2050", "Request id too long");
    const wanted = state.hook?.(entity, body) ?? null;
    if (wanted === "busy") return json({}, 503);
    if (request && answers.has(request)) return json(JSON.parse(answers.get(request)!));
    if (wanted && typeof wanted === "object") return fault(wanted.code);
    const lines = (body.Line ?? []) as Line[];
    if (lines.some((line) => line.SalesItemLineDetail?.Qty !== undefined && Math.round(line.SalesItemLineDetail.Qty * line.SalesItemLineDetail.UnitPrice! * 100) !== Math.round(line.Amount * 100))) return fault("6070", "Amount calculation incorrect");
    let row: Books;
    if (body.Id) {
      row = kept[entity].find((one) => one.Id === body.Id)!;
      if (row.SyncToken !== body.SyncToken) return fault("5010", "Stale Object");
      if (url.searchParams.get("operation") === "void" || url.searchParams.get("include") === "void") Object.assign(row, { voided: true, TotalAmt: 0 });
      else Object.assign(row, body);
      row.SyncToken = String(Number(row.SyncToken) + 1);
    } else {
      if (entity === "Customer" && kept.Customer.some((one) => one.DisplayName === body.DisplayName)) return fault("6240", "Duplicate Name Exists Error");
      row = { ...body, Id: String((ids += 1)), SyncToken: "0" };
      kept[entity].push(row);
    }
    if (entity === "Invoice" && !row.voided) row.TotalAmt = Math.round((row.Line as Line[]).reduce((sum, line) => sum + line.Amount, 0) * 100 + state.addTax) / 100;
    writes.push(`${entity}${body.Id ? (row.voided ? " void" : " change") : ""}`);
    const answer = JSON.stringify({ [entity]: row });
    if (request) answers.set(request, answer);
    return wanted === "lost" ? json({}, 503) : json(JSON.parse(answer));
  }, async () => {});
  return { kept, writes, state, forget: () => answers.clear() };
}

async function setup(t: T, options: { environment?: "sandbox" | "production" } = {}) {
  const { as, companyId } = await company(t, "owner", "Elm Cleaning");
  const ids = await t.run(async (ctx) => {
    const memberId = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!._id;
    const connectionId = await ctx.db.insert("quickbooksConnections", { companyId, realmId: "9130", environment: options.environment ?? "sandbox", status: "connected", companyName: "Elm Books", connectedBy: memberId, connectedAt: NOW });
    const customerId = await ctx.db.insert("customers", { companyId, name: "Dana O'Neil", email: "dana@example.com", kind: "home", status: "active", createdAt: NOW } as never);
    return { memberId, connectionId, customerId };
  });
  const [refresh, access] = [await seal("refresh", ids.connectionId), await seal("access", ids.connectionId)];
  await t.run((ctx) => ctx.db.insert("quickbooksCredentials", { companyId, connectionId: ids.connectionId, sealedRefreshToken: refresh!, sealedAccessToken: access!, accessExpiresAt: NOW + 30 * DAY, updatedAt: NOW }));
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const line = (amountCents: number, more: Record<string, unknown> = {}) => ({ id: `l${amountCents}`, kind: "service" as const, description: "Standard clean", quantity: 1, unitCents: amountCents, amountCents, taxable: false, ...more });
  const totals = (total: number, more: Record<string, number> = {}) => ({ subtotalCents: total, discountCents: 0, taxCents: 0, totalCents: total, paidCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: total, processingCents: 0, ...more });
  const invoice = (number: string, more: Record<string, unknown> = {}) => t.run((ctx) => ctx.db.insert("invoices", { companyId, customerId: ids.customerId, number, status: "open", lines: [line(18_000)], taxRateBps: 0, totals: totals(18_000), revision: 1, issuedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(), ...more } as never));
  const pay = async (invoiceId: Id<"invoices">, amountCents: number, more: Record<string, unknown> = {}) => {
    const id = await t.run((ctx) => ctx.db.insert("payments", { companyId, invoiceId, customerId: ids.customerId, amountCents, method: "check", source: "manual", status: "succeeded", clientKey: `k${Math.random()}`, refundedCents: 0, succeededAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(), manual: { receivedOn: "2027-03-03", reference: "1042", recordedBy: ids.memberId }, ...more } as never));
    await touch(invoiceId);
    return id;
  };
  const touch = (invoiceId: Id<"invoices">, change: Record<string, unknown> = {}) => t.run((ctx) => ctx.db.patch(invoiceId, { updatedAt: Date.now(), ...change }));
  const later = async (ms = 11 * 60_000) => {
    vi.setSystemTime(Date.now() + ms);
    await t.mutation(internal.quickbooksSync.sweep, {});
    await settle();
  };
  const accounts = async () => (await as.mutation(api.quickbooksSync.readAccounts, { companyId }), await settle());
  const turnOn = async (more: { taxId?: string | null; from?: string } = {}) => {
    await accounts();
    await as.mutation(api.quickbooksSync.turnOn, { companyId, incomeId: "1", depositId: "2", taxId: null, from: "2027-03-01", ...more });
    await settle();
  };
  const view = async () => (await as.query(api.quickbooksSync.status, { companyId }))!;
  return { t, as, companyId, ...ids, settle, line, totals, invoice, pay, touch, later, accounts, turnOn, view };
}

describe("Copying to QuickBooks", () => {
  let t: T;
  let qb: ReturnType<typeof books>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    forgetDiscoveryForTests();
    t = start();
    qb = books();
  });
  afterEach(() => {
    setQuickBooksFetchForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("writes nothing until the Owner turns it on, from accounts of the right kind", async () => {
    const s = await setup(t);
    await s.invoice("INV-1");
    await s.later();
    expect(qb.writes).toEqual([]);
    await s.accounts();
    expect((await s.view()).accounts!.map((row) => `${row.kind}: ${row.name}`).sort()).toEqual(["deposit: Undeposited Funds", "income: Services", "tax: Sales Tax Payable"]);
    expect(await refusal(s.as.mutation(api.quickbooksSync.turnOn, { companyId: s.companyId, incomeId: "4", depositId: "2", taxId: null, from: "2027-03-01" }))).toMatch(/Choose each account/);
    const manager = await addMember(t, s.as, s.companyId, "manager", "manager");
    expect(await refusal(manager.mutation(api.quickbooksSync.turnOn, { companyId: s.companyId, incomeId: "1", depositId: "2", taxId: null, from: "2027-03-01" }))).toBe("Not allowed.");
  });

  it("copies an invoice, its client and its payment once, however often it looks", async () => {
    const s = await setup(t);
    const id = await s.invoice("INV-1", { memo: "Thank you" });
    await s.turnOn();
    expect(qb.kept.Customer).toMatchObject([{ DisplayName: "Dana O'Neil", PrimaryEmailAddr: { Address: "dana@example.com" } }]);
    expect(qb.kept.Invoice).toMatchObject([{ DocNumber: "INV-1", TxnDate: "2027-03-03", TotalAmt: 180, CustomerRef: { value: qb.kept.Customer[0].Id }, CustomerMemo: { value: "Thank you" } }]);
    await s.later();
    await s.pay(id, 10_000);
    await s.later();
    await s.later();
    expect(qb.kept.Payment).toMatchObject([{ TotalAmt: 100, PaymentRefNum: "1042", DepositToAccountRef: { value: "2" }, Line: [{ Amount: 100, LinkedTxn: [{ TxnId: qb.kept.Invoice[0].Id, TxnType: "Invoice" }] }] }]);
    expect(qb.writes).toEqual(["Customer", "Item", "Invoice", "Payment"]);
    expect(await s.view()).toMatchObject({ waiting: 0, problemCount: 0, sync: { on: true, running: false } });
  });

  it("leaves drafts and what was issued before the chosen day to the bookkeeper", async () => {
    const s = await setup(t);
    await s.invoice("OLD", { issuedAt: NOW - 10 * DAY });
    await s.invoice("DRAFT", { status: "draft", issuedAt: undefined });
    await s.turnOn();
    expect(qb.kept.Invoice).toEqual([]);
    // Moved earlier: the older one is copied too.
    await s.turnOn({ from: "2027-02-01" });
    expect(qb.kept.Invoice.map((row) => row.DocNumber)).toEqual(["OLD"]);
  });

  it("writes tax as its own line to its own account, and waits for that account", async () => {
    const s = await setup(t);
    await s.invoice("INV-T", { totals: s.totals(18_000, { taxCents: 1_485, totalCents: 19_485, balanceCents: 19_485 }), taxLabel: "Texas sales tax" });
    await s.turnOn();
    expect((await s.view()).problems).toMatchObject([{ label: "INV-T · Dana O'Neil", words: expect.stringContaining("sales tax"), canRetry: true }]);
    await s.turnOn({ taxId: "3" });
    expect(qb.kept.Invoice).toMatchObject([{ TotalAmt: 194.85 }]);
    expect(qb.kept.Item.map((row) => (row.IncomeAccountRef as { value: string }).value)).toEqual(["1", "3"]);
    expect((qb.kept.Invoice[0].Line as { SalesItemLineDetail: { TaxCodeRef: { value: string } } }[]).every((row) => row.SalesItemLineDetail.TaxCodeRef.value === "NON")).toBe(true);
    expect((await s.view()).problemCount).toBe(0);
  });

  it("writes a rounded line without a quantity, a discount and a credit, to the cent", async () => {
    const s = await setup(t);
    const lines = [s.line(8_333, { quantity: 2.5, unitCents: 3_333, amountCents: 8_333 }), s.line(-1_000, { id: "d", kind: "discount", description: "First clean" })];
    const id = await s.invoice("INV-R", { lines, totals: s.totals(7_333) });
    await t.run((ctx) => ctx.db.insert("invoiceCredits", { companyId: s.companyId, invoiceId: id, customerId: s.customerId, amountCents: 333, reason: "Late crew", at: NOW }));
    await s.turnOn();
    expect(qb.kept.Invoice).toMatchObject([{ TotalAmt: 70 }]);
    expect((qb.kept.Invoice[0].Line as { Description: string }[])[0].Description).toBe("Standard clean (2.5 × $33.33)");
  });

  it("changes the invoice there when it changes here, and voids it when it is voided", async () => {
    const s = await setup(t);
    const id = await s.invoice("INV-1");
    await s.turnOn();
    vi.setSystemTime(Date.now() + 1000);
    await s.touch(id, { lines: [s.line(20_000)], totals: s.totals(20_000) });
    await s.later();
    expect(qb.kept.Invoice).toMatchObject([{ TotalAmt: 200 }]);
    await s.touch(id, { status: "void" });
    await s.later();
    await s.later();
    expect(qb.writes.filter((row) => row.startsWith("Invoice"))).toEqual(["Invoice", "Invoice change", "Invoice void"]);
  });

  it("never makes a second one when QuickBooks' answer is lost, even once Intuit has forgotten the request", async () => {
    const s = await setup(t);
    const id = await s.invoice("INV-1");
    await s.pay(id, 18_000);
    for (const entity of ["Customer", "Invoice", "Payment"]) {
      let lost = false;
      qb.state.hook = (which) => (which !== entity ? null : lost ? "busy" : ((lost = true), "lost"));
      if (entity === "Customer") await s.turnOn();
      else await s.later(6 * 60_000);
      qb.forget();
    }
    qb.state.hook = null;
    await s.later(DAY);
    expect([qb.kept.Customer, qb.kept.Invoice, qb.kept.Payment].map((rows) => rows.length)).toEqual([1, 1, 1]);
    expect(await s.view()).toMatchObject({ waiting: 0, problemCount: 0 });
  });

  it("tries a busy QuickBooks again by itself, and lists what it refused with the reason until it is tried again", async () => {
    const s = await setup(t);
    await s.invoice("INV-1");
    qb.state.hook = (entity) => (entity === "Invoice" ? "busy" : null);
    await s.turnOn();
    expect(await s.view()).toMatchObject({ waiting: 1, problemCount: 0 });
    qb.state.hook = (entity) => (entity === "Invoice" ? { code: "6200" } : null);
    await s.later();
    expect((await s.view()).problems).toMatchObject([{ words: expect.stringContaining("period your bookkeeper closed"), canRetry: true }]);
    qb.state.hook = null;
    await s.later();
    expect(qb.kept.Invoice).toEqual([]);
    await s.as.mutation(api.quickbooksSync.tryAgain, { companyId: s.companyId });
    await s.settle();
    expect(qb.kept.Invoice).toHaveLength(1);
    expect((await s.view()).problemCount).toBe(0);
  });

  it("takes no payment against an invoice whose total QuickBooks changed", async () => {
    const s = await setup(t);
    const id = await s.invoice("INV-1");
    await s.pay(id, 18_000);
    qb.state.addTax = 1_485;
    await s.turnOn();
    expect((await s.view()).problems[0].words).toContain("$194.85");
    expect(qb.kept.Payment).toEqual([]);
  });

  it("uses a client already there, but never someone else with the same name", async () => {
    const s = await setup(t);
    qb.kept.Customer.push({ Id: "7", SyncToken: "0", DisplayName: "Dana O'Neil", PrimaryEmailAddr: { Address: "DANA@example.com" } });
    await s.invoice("INV-1");
    await s.turnOn();
    expect(qb.kept.Customer).toHaveLength(1);
    const other = await t.run((ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Dana O'Neil", email: "other@example.com", kind: "home", status: "active", createdAt: NOW } as never));
    await s.invoice("INV-2", { customerId: other });
    await s.later();
    expect(qb.kept.Customer.map((row) => row.DisplayName)).toEqual(["Dana O'Neil", `Dana O'Neil (${other.slice(-6)})`]);
    expect(qb.kept.Invoice.map((row) => (row.CustomerRef as { value: string }).value)).toEqual(["7", qb.kept.Customer[1].Id]);
  });

  it("writes a refund that settled the bill, and leaves one that is still owed to the bookkeeper", async () => {
    const s = await setup(t);
    const id = await s.invoice("INV-1");
    const paymentId = await s.pay(id, 18_000);
    const refund = (amountCents: number, alsoCredit: boolean) => t.run((ctx) => ctx.db.insert("refunds", { companyId: s.companyId, paymentId, invoiceId: id, customerId: s.customerId, amountCents, reason: "Missed room", status: "recorded", alsoCredit, tries: 0, clientKey: `r${amountCents}`, createdAt: NOW, updatedAt: NOW, settledAt: NOW }));
    const settled = await refund(5_000, true);
    await t.run((ctx) => ctx.db.insert("invoiceCredits", { companyId: s.companyId, invoiceId: id, customerId: s.customerId, amountCents: 5_000, reason: "Missed room", refundId: settled, at: NOW }));
    await refund(2_000, false);
    await s.turnOn();
    // The credit that came with the refund isn't taken off the invoice a second time.
    expect(qb.kept.Invoice).toMatchObject([{ TotalAmt: 180 }]);
    expect(qb.kept.RefundReceipt).toMatchObject([{ Line: [{ Amount: 50 }], DepositToAccountRef: { value: "2" } }]);
    expect((await s.view()).problems).toMatchObject([{ kind: "refund", canRetry: false, words: expect.stringContaining("$20.00") }]);
    await s.later();
    expect(qb.kept.RefundReceipt).toHaveLength(1);
  });

  it("stops while paused and while access has ended, and writes nothing twice after connecting again", async () => {
    const s = await setup(t);
    await s.invoice("INV-1");
    await s.turnOn();
    await s.as.mutation(api.quickbooksSync.pause, { companyId: s.companyId });
    await s.invoice("INV-2");
    await s.later();
    expect(qb.kept.Invoice).toHaveLength(1);
    // Disconnected, and the same QuickBooks company connected again: a new connection, with the same books.
    const again = await t.run(async (ctx) => {
      await ctx.db.patch(s.connectionId, { status: "disconnected" });
      const { _id, _creationTime, sync, ...row } = (await ctx.db.get(s.connectionId))!;
      void [_id, _creationTime, sync];
      return ctx.db.insert("quickbooksConnections", { ...row, status: "connected" });
    });
    const [refresh, access] = [await seal("refresh", again), await seal("access", again)];
    await t.run((ctx) => ctx.db.insert("quickbooksCredentials", { companyId: s.companyId, connectionId: again, sealedRefreshToken: refresh!, sealedAccessToken: access!, accessExpiresAt: NOW + 30 * DAY, updatedAt: NOW }));
    await s.turnOn();
    expect(qb.kept.Invoice.map((row) => row.DocNumber)).toEqual(["INV-1", "INV-2"]);
    expect(qb.kept.Customer).toHaveLength(1);
  });

  it("copies hundreds of invoices sent in one moment", async () => {
    const s = await setup(t);
    for (let i = 0; i < 230; i += 1) await s.invoice(`INV-${i}`);
    await s.turnOn();
    expect(new Set(qb.kept.Invoice.map((row) => row.DocNumber)).size).toBe(230);
    expect(qb.kept.Invoice).toHaveLength(230);
  }, 60_000);

  it("goes on after a run that died, and never has two at once", async () => {
    const s = await setup(t);
    await s.turnOn();
    await s.invoice("INV-1");
    // As a run leaves it when its machine stops.
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(s.connectionId))!;
      await ctx.db.patch(row._id, { sync: { ...row.sync!, leaseUntil: Date.now() + 11 * 60_000 } });
    });
    await s.later(60_000);
    expect(qb.kept.Invoice).toEqual([]);
    // Nor does saving the accounts again let a second one in.
    await s.turnOn({ taxId: "3" });
    expect(qb.kept.Invoice).toEqual([]);
    await s.later();
    expect(qb.kept.Invoice).toHaveLength(1);
  });

  it("isn't offered on a live QuickBooks company until the deployment turns it on, and skips test-mode money there", async () => {
    const s = await setup(t, { environment: "production" });
    expect((await s.view()).offered).toBe(false);
    expect(await refusal(s.as.mutation(api.quickbooksSync.readAccounts, { companyId: s.companyId }))).toMatch(/isn't available yet/);
    vi.stubEnv("QUICKBOOKS_SYNC", "on");
    const id = await s.invoice("INV-1");
    await s.pay(id, 18_000, { source: "stripe", manual: undefined, stripe: { accountId: "acct", livemode: false, createTries: 1 } });
    await s.turnOn();
    expect(qb.kept.Invoice).toHaveLength(1);
    expect(qb.kept.Payment).toEqual([]);
  });
});
