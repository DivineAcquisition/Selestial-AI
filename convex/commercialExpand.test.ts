/**
 * @vitest-environment edge-runtime
 *
 * Expand's commercial extensions, which are built and not released: supplies and work orders, the facility portal, response
 * and resolution times, and the portfolio. Opened here the only way they can be, on a backend with sandbox billing.
 *
 * EXPAND_SCREENS_OUT records this backend's own answers for the visual check (tests/visual/app.mjs "expand-…").
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, begin, contractOf, finish, FIXED, priced, setup, shifts, type S } from "../tests/commercialHarness";
import { addMember, company, NOW, refusal, start, withLinkSecret } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { openForTesting } from "./lib/billing/access";
import { linkToken } from "./lib/sales/links";
import { moveRequest, reopenRequest, resolveRequest } from "./lib/clientCare/requests";

const FEATURES = "commercial_supplies,commercial_portal,commercial_commitments,commercial_portfolio";
const at = (iso: string) => vi.setSystemTime(Date.parse(iso));
const ALL = { schedule: true, reports: true, agreements: true, invoices: true, requests: true };
let n = 0;
const key = () => `press-${(n += 1).toString().padStart(6, "0")}`;

/** An Expand company with two sites of one contract in service, and a contact at the client. */
async function sites(s: S, terms: Record<string, unknown> = FIXED) {
  const { draftId, rows } = await priced(s, ["hq", "annex"], terms);
  const { setupId } = await accept(s, draftId);
  await begin(s, setupId, "hq", "2027-03-29");
  await begin(s, setupId, "annex", "2027-03-29");
  const contractId = await contractOf(s, setupId);
  const plans = await s.t.run(async (ctx) => (await ctx.db.get(setupId))!.sites.map((site) => site.planId!));
  const contact = async (name: string, propertyIds: Id<"properties">[] = []) => (await s.as.mutation(api.clients.saveContact, { companyId: s.companyId, customerId: s.customerId, name, email: `${name.toLowerCase()}@northwind.example`, roles: ["site"], propertyIds })).contactId!;
  return { setupId, contractId, hq: rows[0]!.propertyId, annex: rows[1]!.propertyId, plans, contact };
}
const tasks = (s: S, prefix: string) => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith(prefix)));

describe("Expand's commercial extensions", () => {
  beforeAll(async () => void (await company(start(), "warm-up", "Warm Up")), 30_000);
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.UNRELEASED_FEATURES = FEATURES;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.UNRELEASED_FEATURES;
  });

  it("are closed on every plan until released, and a setting can't open them in production", async () => {
    await withLinkSecret(async () => {
      const s = await setup("expand");
      const { contractId, hq, contact } = await sites(s);
      const { companyId, customerId } = s;
      const { grantId } = await s.as.mutation(api.commercialPortal.give, { companyId, contactId: await contact("Kim"), propertyIds: [hq], can: ALL, days: 90 });
      const url = await s.as.mutation(api.commercialPortal.link, { companyId, grantId, revision: 1, fresh: false });
      const token = url.split("/c/facility/")[1]!;
      expect((await s.t.query(api.commercialPortalPublic.view, { token, asOf: Date.now() }))!.state).toBe("open");

      delete process.env.UNRELEASED_FEATURES;
      expect(await s.as.query(api.commercialSupplies.overview, { companyId })).toMatchObject({ allowed: false, unreleased: true });
      expect(await s.as.query(api.commercialWorkOrders.list, { companyId })).toMatchObject({ allowed: false, unreleased: true });
      expect(await s.as.query(api.commercialPortal.forClient, { companyId, customerId, asOf: Date.now() })).toMatchObject({ allowed: false, unreleased: true });
      expect(await s.as.query(api.commercialCommitments.forContract, { companyId, contractId, asOf: Date.now() })).toMatchObject({ allowed: false, unreleased: true });
      expect(await s.as.query(api.commercialPortfolio.sites, { companyId })).toMatchObject({ allowed: false, unreleased: true });
      expect(await refusal(s.as.mutation(api.commercialSupplies.saveItem, { companyId, name: "Liners", unit: "case" }))).toMatch(/not available yet/);
      expect(await refusal(s.as.mutation(api.commercialWorkOrders.create, { companyId, propertyId: hq, kind: "other", title: "Fix the lock", key: key() }))).toMatch(/not available yet/);
      expect(await refusal(s.as.mutation(api.commercialPortal.link, { companyId, grantId, revision: 1, fresh: false }))).toMatch(/not available yet/);
      // A link handed out while trying it opens nothing, and access can still be ended.
      expect(await s.t.query(api.commercialPortalPublic.view, { token, asOf: Date.now() })).toMatchObject({ state: "closed" });
      expect(await s.t.mutation(api.commercialPortalPublic.ask, { token, siteId: hq, kind: "request", words: "Please call me", urgent: false, key: key() })).toMatchObject({ ok: false });
      await s.as.mutation(api.commercialPortal.end, { companyId, grantId });

      // The setting is ignored with a live billing key, and never stands in for the plan.
      process.env.UNRELEASED_FEATURES = FEATURES;
      expect(openForTesting("commercial_portal")).toBe(true);
      process.env.AUTUMN_SECRET_KEY = "am_sk_live_fake_key_for_tests";
      expect(openForTesting("commercial_portal")).toBe(false);
      process.env.AUTUMN_SECRET_KEY = "am_sk_test_fake_key_for_tests";
    });
    const operate = await setup("operate");
    expect(await refusal(operate.as.mutation(api.commercialSupplies.saveItem, { companyId: operate.companyId, name: "Liners", unit: "case" }))).toMatch(/isn't part of the Operate plan/);
  });

  it("keeps one count for each place, asks for a low supply once, and charges a purchase once", async () => {
    await withLinkSecret(async () => {
      const s = await setup("expand");
      const { contractId, hq, annex } = await sites(s);
      const { companyId, as } = s;
      const office = await addMember(s.t, as, companyId, "office", "office");
      const place = async (propertyId: Id<"properties"> | null, who = as) => {
        const answer = await who.query(api.commercialSupplies.forPlace, { companyId, propertyId });
        if (!answer.allowed) throw new Error("expected supplies");
        return answer;
      };
      const itemId = await as.mutation(api.commercialSupplies.saveItem, { companyId, name: "Liners", unit: "case", supplier: "Acme Paper" });
      expect(await as.mutation(api.commercialSupplies.saveItem, { companyId, name: "  liners ", unit: "case" })).toBe(itemId);
      await as.mutation(api.commercialSupplies.setCost, { companyId, itemId, unitCostCents: 1_250 });
      const store = await as.mutation(api.commercialSupplies.track, { companyId, propertyId: null, itemId, suppliedBy: "company", reorderAt: null, reorderTo: null });
      const site = await as.mutation(api.commercialSupplies.track, { companyId, propertyId: hq, itemId, suppliedBy: "company", reorderAt: 2, reorderTo: 6 });
      expect(await tasks(s, "supply-low:")).toEqual([]);

      at("2027-04-05T15:00:00Z");
      const delivery = { companyId, stockId: store, kind: "receive" as const, quantity: 10, key: key() };
      expect(await office.mutation(api.commercialSupplies.record, delivery)).toEqual({ onHand: 10, repeated: false });
      expect(await office.mutation(api.commercialSupplies.record, delivery)).toEqual({ onHand: 10, repeated: true });
      const move = { companyId, stockId: store, to: hq, quantity: 4, key: key() };
      await office.mutation(api.commercialSupplies.transfer, move);
      expect(await office.mutation(api.commercialSupplies.transfer, move)).toEqual({ repeated: true });
      expect((await place(null)).rows[0]!.onHand).toBe(6);
      expect((await place(hq)).rows[0]).toMatchObject({ onHand: 4, low: false });
      expect(await refusal(office.mutation(api.commercialSupplies.record, { companyId, stockId: site, kind: "use", quantity: 5, key: key() }))).toMatch(/Only 4 are on record/);

      // Low is said once, however often it is used, and settles itself.
      await office.mutation(api.commercialSupplies.record, { companyId, stockId: site, kind: "use", quantity: 2, key: key() });
      await office.mutation(api.commercialSupplies.record, { companyId, stockId: site, kind: "use", quantity: 1, key: key() });
      expect((await tasks(s, "supply-low:")).map((row) => row.status)).toEqual(["open"]);
      expect((await place(hq)).rows[0]).toMatchObject({ onHand: 1, low: true, wanted: 5 });

      // A restock is asked for by the office, approved by a Manager or the Owner, and received in parts.
      const ask = { companyId, propertyId: hq, kind: "restock" as const, title: "Restock liners", lines: [{ itemId, quantity: 5 }] };
      const order = await office.mutation(api.commercialWorkOrders.create, { ...ask, key: key() });
      expect(await as.mutation(api.commercialWorkOrders.create, { ...ask, key: key() })).toMatchObject({ orderId: order.orderId, repeated: true });
      expect(await refusal(office.mutation(api.commercialWorkOrders.decide, { companyId, orderId: order.orderId, revision: 1, approve: true, assigneeId: null, dueAt: null }))).toMatch(/allowed|permission|Owner/i);
      expect(await refusal(office.mutation(api.commercialWorkOrders.receive, { companyId, orderId: order.orderId, lines: [{ itemId, quantity: 5 }], key: key() }))).toMatch(/approves it first/);
      await as.mutation(api.commercialWorkOrders.decide, { companyId, orderId: order.orderId, revision: 1, approve: true, assigneeId: null, dueAt: null });
      const part = { companyId, orderId: order.orderId, lines: [{ itemId, quantity: 3 }], key: key() };
      expect(await office.mutation(api.commercialWorkOrders.receive, part)).toEqual({ done: false, repeated: false });
      expect(await office.mutation(api.commercialWorkOrders.receive, part)).toMatchObject({ repeated: true });
      expect((await tasks(s, "supply-low:")).map((row) => row.status)).toEqual(["done"]);
      expect(await office.mutation(api.commercialWorkOrders.receive, { ...part, lines: [{ itemId, quantity: 2 }], key: key() })).toMatchObject({ done: true });
      expect((await place(hq)).rows[0]!.onHand).toBe(6);
      expect((await tasks(s, "work-order:")).map((row) => row.status)).toEqual(["done"]);

      // Money: the office never sees it, and nothing above made an expense.
      const seen = JSON.stringify([await place(hq, office), await office.query(api.commercialSupplies.overview, { companyId })]);
      expect(seen).not.toMatch(/unitCost|1250|purchase/);
      expect(await s.t.run((ctx) => ctx.db.query("expenses").collect())).toEqual([]);

      // The site is charged for what the storeroom sent (4 × $12.50). Its own deliveries wait for their purchase in Finance.
      const month = async () => {
        const answer = await as.query(api.commercialBilling.month, { companyId, contractId, month: "2027-04" });
        if (!answer.allowed) throw new Error("expected the month");
        return answer.sites.find((row) => row.siteKey === "hq")!;
      };
      expect((await month()).supplies.cents).toBe(5_000);
      expect((await month()).waiting).toContain("2 deliveries aren't matched to a purchase in Finance.");
      const expense = (link: object, amountCents: number) =>
        s.t.run((ctx) => ctx.db.insert("expenses", { companyId, status: "recorded", source: "manual", vendor: "Acme Paper", spentOn: "2027-04-05", amountCents, link: link as never, revision: 1, createdAt: Date.now(), updatedAt: Date.now() } as never));
      const forSite = await expense({ kind: "property", propertyId: hq }, 6_250);
      const forStore = await expense({ kind: "overhead" }, 12_500);
      const moves = (await place(hq)).moves.filter((row) => row.kind === "receive");
      for (const row of moves) await as.mutation(api.commercialSupplies.matchPurchase, { companyId, moveId: row.id, expenseId: forSite });
      const stored = (await place(null)).moves.find((row) => row.kind === "receive")!;
      // A storeroom purchase filed against a site would charge it twice: once in Finance, once when it is sent.
      expect(await refusal(as.mutation(api.commercialSupplies.matchPurchase, { companyId, moveId: stored.id, expenseId: forSite }))).toMatch(/belongs to overhead/);
      await as.mutation(api.commercialSupplies.matchPurchase, { companyId, moveId: stored.id, expenseId: forStore });
      const after = await month();
      expect(after.supplies.cents! + after.other.cents!).toBe(5_000 + 6_250);
      expect(after.waiting.join()).not.toMatch(/matched/);

      // Another company's site, and a supply the client provides, go nowhere.
      const rival = await company(s.t, "rival", "Rival Cleaning");
      expect(await refusal(rival.as.query(api.commercialSupplies.forPlace, { companyId: rival.companyId, propertyId: hq }))).toBe("Not found.");
      const theirs = await as.mutation(api.commercialSupplies.saveItem, { companyId, name: "Soap", unit: "bottle" });
      const soap = await as.mutation(api.commercialSupplies.track, { companyId, propertyId: hq, itemId: theirs, suppliedBy: "client", reorderAt: 1, reorderTo: null });
      expect(await refusal(as.mutation(api.commercialSupplies.transfer, { companyId, stockId: soap, to: annex, quantity: 1, key: key() }))).toMatch(/client supplies/);
    });
  });

  it("follows a repair from the machine to its return to work", async () => {
    await withLinkSecret(async () => {
      const s = await setup("expand");
      const { hq } = await sites(s);
      const { companyId, as } = s;
      const equipmentId = await as.mutation(api.commercialSupplies.saveEquipment, { companyId, propertyId: hq, name: "Floor scrubber", identifier: "SN-204", suppliedBy: "company", status: "needs_repair", note: "Loud bearing" });
      const { orderId } = await as.mutation(api.commercialWorkOrders.create, { companyId, propertyId: hq, kind: "repair", title: "Repair the floor scrubber", equipmentId, key: key() });
      expect(await refusal(as.mutation(api.commercialWorkOrders.decide, { companyId, orderId, revision: 1, approve: false, assigneeId: null, dueAt: null }))).toMatch(/Say why/);
      await as.mutation(api.commercialWorkOrders.decide, { companyId, orderId, revision: 1, approve: true, assigneeId: null, dueAt: null });
      expect(await refusal(as.mutation(api.commercialWorkOrders.finish, { companyId, orderId, revision: 1, outcome: "New bearing" }))).toMatch(/Someone else changed/);
      await as.mutation(api.commercialWorkOrders.finish, { companyId, orderId, revision: 2, outcome: "New bearing fitted", equipmentWorks: true });
      const answer = await as.query(api.commercialSupplies.forPlace, { companyId, propertyId: hq });
      expect(answer.allowed && answer.equipment).toMatchObject([{ status: "working", last: { text: "Working: work order 1" } }]);
      expect(await refusal(as.mutation(api.commercialWorkOrders.cancel, { companyId, orderId, revision: 3, reason: "Not needed" }))).toMatch(/already done/);
    });
  });

  it("shows a contact only the sites they were given, whatever they change in the link or a request", async () => {
    await withLinkSecret(async () => {
      const s = await setup("expand");
      const { setupId, contractId, hq, annex, plans, contact } = await sites(s);
      const { companyId, customerId, as, t } = s;
      const open = async (propertyIds: Id<"properties">[], name: string, can = ALL) => {
        const { grantId } = await as.mutation(api.commercialPortal.give, { companyId, contactId: await contact(name), propertyIds, can, days: 90 });
        return { grantId, token: (await as.mutation(api.commercialPortal.link, { companyId, grantId, revision: 1, fresh: false })).split("/c/facility/")[1]! };
      };
      const one = await open([hq], "Kim");
      const both = await open([hq, annex], "Lee");
      const look = async (token: string) => {
        const view = await t.query(api.commercialPortalPublic.view, { token, asOf: Date.now() });
        if (view?.state !== "open") throw new Error(`expected an open portal, got ${view?.state}`);
        return view;
      };

      const days = await shifts(s, plans[0]!);
      const annexDays = await shifts(s, plans[1]!);
      at("2027-03-30T03:00:00Z");
      await finish(s, days["2027-03-29"]!.jobId, { hours: 2 });
      await finish(s, annexDays["2027-03-29"]!.jobId, { hours: 2 });
      at("2027-04-01T12:00:00Z");
      await t.mutation(internal.commercialBilling.one, { contractId });
      await t.run(async (ctx) => {
        const agreement = (await ctx.db.get(setupId))!.agreementId!;
        await ctx.db.patch(agreement, { workflow: "signed" });
        for (const invoice of await ctx.db.query("invoices").collect()) if (invoice.contractFee?.period === "2027-03") await ctx.db.patch(invoice._id, { status: "open", number: "INV-1", publicId: "abcdefghijklmnopqrstuv", issuedAt: Date.now() });
        await ctx.db.insert("clientReports", { companyId, contractId, month: "2027-03", note: "INTERNAL DRAFT NOTE", revision: 2, sent: [{ to: "lee@northwind.example", name: "Lee", subject: "March 2027 service report", body: "HQ and ANNEX visits", messageId: (await ctx.db.insert("messages", { companyId } as never).catch(() => "x")) as never, by: (await ctx.db.query("members").first())!._id, at: Date.now() }], createdAt: Date.now(), updatedAt: Date.now() } as never).catch(() => null);
        await ctx.db.patch(hq, { accessInstructions: "Gate code 4411" } as never).catch(() => null);
      });

      const narrow = await look(one.token);
      expect(narrow.sites.map((site) => site.id)).toEqual([hq]);
      expect(narrow.schedule!.map((row) => row.siteId)).toEqual([hq]);
      expect(narrow.schedule![0]!.completed).toMatchObject([{ service: "Office cleaning", tasks: 3, done: 3 }]);
      expect(narrow.schedule![0]!.upcoming.length).toBeGreaterThan(5);
      // The contract, its invoice and its report also cover the annex, so they are left out whole.
      expect([narrow.agreements, narrow.invoices, narrow.reports]).toEqual([[], [], []]);
      const wide = await look(both.token);
      expect(wide.agreements).toHaveLength(1);
      expect(wide.invoices).toMatchObject([{ number: "INV-1", totalCents: expect.any(Number) }]);
      const all = JSON.stringify([narrow, wide]);
      expect(all).not.toMatch(/4411|INTERNAL|payCents|Ana\b|Bo\b|margin|accessInstructions/);
      expect(JSON.stringify(narrow)).not.toMatch(new RegExp(`${annex}|ANNEX|2 Main St`));

      // Changing the link, or naming the other site or its visit in a request, opens nothing.
      const [publicId, signature] = one.token.split(".");
      expect(await t.query(api.commercialPortalPublic.view, { token: `${publicId}x.${signature}`, asOf: Date.now() })).toBeNull();
      expect(await t.query(api.commercialPortalPublic.view, { token: (await linkToken("proposal", publicId))!, asOf: Date.now() })).toBeNull();
      const ask = { token: one.token, siteId: hq, kind: "issue" as const, words: "The lobby glass was streaky.", urgent: false, key: key() };
      expect(await t.mutation(api.commercialPortalPublic.ask, { ...ask, siteId: annex })).toEqual({ ok: false, why: "Choose one of your sites." });
      expect(await t.mutation(api.commercialPortalPublic.ask, { ...ask, visitId: annexDays["2027-03-29"]!.jobId })).toMatchObject({ ok: false });
      expect(await t.mutation(api.commercialPortalPublic.ask, { ...ask, words: "The gate code is 4411 now" })).toMatchObject({ ok: false, why: expect.stringMatching(/leave out door codes/) });

      // One press is one Care request, linked to the visit, and only its own words come back.
      expect(await t.mutation(api.commercialPortalPublic.ask, { ...ask, visitId: days["2027-03-29"]!.jobId })).toEqual({ ok: true });
      expect(await t.mutation(api.commercialPortalPublic.ask, { ...ask, visitId: days["2027-03-29"]!.jobId })).toEqual({ ok: true });
      const cared = await t.run((ctx) => ctx.db.query("careRequests").collect());
      expect(cared).toMatchObject([{ category: "complaint", origin: "portal", propertyId: hq, jobId: days["2027-03-29"]!.jobId, conversation: { address: "kim@northwind.example" }, status: "new" }]);
      expect((await look(one.token)).requests).toMatchObject([{ words: ask.words, state: "Received", mine: true }]);
      expect((await look(both.token)).requests).toMatchObject([{ words: ask.words, mine: false }]);

      // Money and terms are the Owner's to share; a Manager can give the rest.
      const manager = await addMember(t, as, companyId, "manager", "manager");
      expect(await refusal(manager.mutation(api.commercialPortal.give, { companyId, contactId: await contact("Max"), propertyIds: [hq], can: ALL, days: 90 }))).toMatch(/Only the Owner/);
      const office = await addMember(t, as, companyId, "office", "office");
      expect(await refusal(office.query(api.commercialPortal.forClient, { companyId, customerId, asOf: Date.now() }))).toMatch(/allowed|permission/i);

      // Narrowing, a new link and ending it all take effect at once.
      await as.mutation(api.commercialPortal.change, { companyId, grantId: both.grantId, revision: 1, propertyIds: [annex], can: { ...ALL, invoices: false }, days: null });
      const less = await look(both.token);
      expect([less.sites.map((site) => site.id), less.invoices, less.agreements, less.requests]).toEqual([[annex], null, [], []]);
      await as.mutation(api.commercialPortal.link, { companyId, grantId: one.grantId, revision: 1, fresh: true });
      expect(await t.query(api.commercialPortalPublic.view, { token: one.token, asOf: Date.now() })).toBeNull();
      await as.mutation(api.commercialPortal.end, { companyId, grantId: both.grantId, reason: "Left the client" });
      expect(await t.query(api.commercialPortalPublic.view, { token: both.token, asOf: Date.now() })).toMatchObject({ state: "closed", why: "ended" });
    });
  });

  it("times each request against the contract, stops for the client, and never says late without a promise", async () => {
    await withLinkSecret(async () => {
      const s = await setup("expand");
      const { contractId, hq, contact } = await sites(s);
      const { companyId, as, t } = s;
      const kim = await contact("Kim");
      const { grantId } = await as.mutation(api.commercialPortal.give, { companyId, contactId: kim, propertyIds: [hq], can: ALL, days: 90 });
      const token = (await as.mutation(api.commercialPortal.link, { companyId, grantId, revision: 1, fresh: false })).split("/c/facility/")[1]!;
      const ask = (words: string, urgent = false) => t.mutation(api.commercialPortalPublic.ask, { token, siteId: hq, kind: "issue", words, urgent, key: key() });
      const read = async () => {
        const answer = await as.query(api.commercialCommitments.forContract, { companyId, contractId, asOf: Date.now() });
        if (!answer.allowed) throw new Error("expected commitments");
        return answer;
      };
      const newest = () => t.run(async (ctx) => (await ctx.db.query("careRequests").order("desc").first())!);

      // Before anything is promised, nothing is timed.
      at("2027-04-05T14:00:00Z");
      await ask("The bins were left out.");
      expect((await read()).requests).toEqual([]);

      const terms = { companyId, contractId, version: 0, targets: { normal: { respondMinutes: 120, resolveMinutes: 960 }, urgent: { respondMinutes: 30 } }, calendar: { kind: "hours" as const, days: [1, 2, 3, 4, 5], startMinute: 480, endMinute: 1_020 }, pauseForClient: true, automaticCounts: false, warnMinutes: 60, agreed: "Exhibit B, section 3" };
      const manager = await addMember(t, as, companyId, "manager", "manager");
      expect(await refusal(manager.mutation(api.commercialCommitments.save, terms))).toMatch(/allowed|Owner/i);
      await as.mutation(api.commercialCommitments.save, terms);
      expect(await refusal(as.mutation(api.commercialCommitments.save, terms))).toMatch(/Someone else changed/);

      // Monday 4 pm in Chicago: two hours to answer is Tuesday 9 am.
      at("2027-04-05T21:00:00Z");
      await ask("The lobby glass was streaky.");
      expect((await read()).requests).toMatchObject([{ respond: { due: Date.parse("2027-04-06T14:00:00Z"), state: "running" }, resolve: { state: "running" } }]);
      const sweep = () => t.mutation(internal.commercialCommitments.sweep, {});
      at("2027-04-06T13:10:00Z");
      await sweep();
      await sweep();
      expect((await tasks(s, "commitment:")).map((row) => row.title)).toEqual(["Due soon for Northwind Offices: first response"]);

      // Answered by phone, on time.
      at("2027-04-06T13:40:00Z");
      const [first] = (await read()).requests;
      await as.mutation(api.commercialCommitments.recordResponse, { companyId, clockId: first!.id, at: Date.now(), how: "By phone" });
      expect((await read()).requests[0]!.respond.state).toBe("met");
      expect((await tasks(s, "commitment:")).map((row) => row.status)).toEqual(["done"]);

      // Waiting for the client stops the time to resolve. It runs again when they answer.
      const resolveDue = (await read()).requests[0]!.resolve.due!;
      const request = await newest();
      await t.run(async (ctx) => void (await moveRequest(ctx as never, (await ctx.db.get(request._id))!, { status: "waiting_customer", waiting: { on: "customer", reason: "Which panel?", since: Date.now() } as never })));
      expect((await read()).requests[0]!.resolve).toEqual({ due: null, state: "paused" });
      at("2027-04-06T15:40:00Z");
      await t.run(async (ctx) => void (await moveRequest(ctx as never, (await ctx.db.get(request._id))!, { status: "in_progress" })));
      const moved = (await read()).requests[0]!.resolve;
      expect(moved.state).toBe("running");
      expect(Math.abs(moved.due! - resolveDue - 2 * 3_600_000)).toBeLessThan(1_000);

      // Resolved, reopened, then finished late: the days it was resolved don't count, and late stays late.
      await t.run(async (ctx) => void (await resolveRequest(ctx as never, (await ctx.db.get(request._id))!, "Cleaned again.", [])));
      expect((await read()).requests[0]).toMatchObject({ closed: true, resolve: { state: "met" } });
      at("2027-04-08T15:40:00Z");
      await t.run(async (ctx) => void (await reopenRequest(ctx as never, (await ctx.db.get(request._id))!, "Still streaky")));
      expect((await read()).requests[0]!.resolve.state).toBe("running");
      at("2027-04-12T15:40:00Z");
      await sweep();
      expect((await read()).requests[0]!.resolve.state).toBe("missed");
      await t.run(async (ctx) => void (await resolveRequest(ctx as never, (await ctx.db.get(request._id))!, "Cleaned by a specialist.", [])));
      const done = (await read()).requests[0]!;
      expect(done.resolve.state).toBe("late");
      const history = done.log.map((row) => row.text).join(" | ");
      for (const word of [/came in/, /By phone/, /the clock stopped/, /clock is running/, /Resolved/, /Reopened: Still streaky/, /time to resolve passed/]) expect(history).toMatch(word);

      // Urgent has a time to answer and no time to resolve, so only one of them can ever be late.
      await ask("There is water on the floor.", true);
      at("2027-05-12T15:40:00Z");
      await sweep();
      expect((await read()).requests[0]).toMatchObject({ urgent: true, respond: { state: "missed" }, resolve: { due: null, state: "none" } });

      // Ending the times stops new clocks and leaves the record.
      await as.mutation(api.commercialCommitments.end, { companyId, contractId, version: 1 });
      await ask("Please empty the recycling.");
      expect((await read()).requests).toHaveLength(2);
    });
  });

  it("puts every site beside the others for the Owner, from the same figures as its contract", async () => {
    await withLinkSecret(async () => {
      const s = await setup("expand");
      const { contractId, plans, setupId } = await sites(s);
      const { companyId, as } = s;
      const days = await shifts(s, plans[0]!);
      at("2027-04-01T03:00:00Z");
      for (const day of ["2027-03-29", "2027-03-31"]) await finish(s, days[day]!.jobId, { hours: 3 });
      const answer = await as.query(api.commercialPortfolio.sites, { companyId, month: "2027-03" });
      if (!answer.allowed) throw new Error("expected the portfolio");
      expect(answer.rows).toMatchObject([{ client: "Northwind Offices", siteKey: "hq", region: "Austin, TX", setupId }, { siteKey: "annex" }]);
      expect(answer.contracts).toMatchObject([{ undividedCents: null, renewal: { decided: false } }]);
      const site = (await as.query(api.commercialPortfolio.site, { companyId, contractId, siteKey: "hq", month: "2027-03" }))!;
      const own = await as.query(api.commercialBilling.month, { companyId, contractId, month: "2027-03" });
      const same = own.allowed ? own.sites.find((row) => row.siteKey === "hq")! : null;
      expect(site).toMatchObject({ visits: { scheduled: same!.visits.scheduled, done: 2 }, hours: { actual: 12, bid: 8 }, valueCents: same!.money.scheduledCents, costCents: null, waiting: same!.waiting });
      const manager = await addMember(s.t, as, companyId, "manager", "manager");
      expect(await refusal(manager.query(api.commercialPortfolio.sites, { companyId }))).toMatch(/allowed|Owner/i);
      expect((await as.query(api.commercialPortfolio.sites, { companyId, month: "2027-01" })) as object).toMatchObject({ rows: [], contracts: [] });
    });
  });

  it.runIf(process.env.EXPAND_SCREENS_OUT)("records what each new screen reads", async () => {
    await withLinkSecret(async () => {
      const s = await setup("expand");
      const { setupId, contractId, hq, annex, plans, contact } = await sites(s);
      const { companyId, customerId, as, t } = s;
      await as.mutation(api.properties.update, { companyId, propertyId: hq, label: "Northwind HQ" } as never).catch(() => null);
      const { grantId } = await as.mutation(api.commercialPortal.give, { companyId, contactId: await contact("Kim"), propertyIds: [hq, annex], can: ALL, days: 90 });
      const token = (await as.mutation(api.commercialPortal.link, { companyId, grantId, revision: 1, fresh: false })).split("/c/facility/")[1]!;
      await as.mutation(api.commercialCommitments.save, { companyId, contractId, version: 0, targets: { normal: { respondMinutes: 240, resolveMinutes: 960 }, urgent: { respondMinutes: 60 } }, calendar: { kind: "hours", days: [1, 2, 3, 4, 5], startMinute: 480, endMinute: 1_020 }, pauseForClient: true, automaticCounts: false, warnMinutes: 60, agreed: "Exhibit B, section 3" });
      const item = async (name: string, unit: string, cost: number | null) => {
        const id = await as.mutation(api.commercialSupplies.saveItem, { companyId, name, unit, supplier: "Acme Paper" });
        if (cost !== null) await as.mutation(api.commercialSupplies.setCost, { companyId, itemId: id, unitCostCents: cost });
        return id;
      };
      const [liners, towels, soap] = [await item("Trash liners", "case", 2_450), await item("Paper towels", "case", 3_100), await item("Hand soap", "bottle", null)];
      const track = (propertyId: Id<"properties"> | null, itemId: Id<"supplyItems">, reorderAt: number | null, reorderTo: number | null, suppliedBy: "company" | "client" = "company") => as.mutation(api.commercialSupplies.track, { companyId, propertyId, itemId, suppliedBy, reorderAt, reorderTo });
      const put = (stockId: Id<"siteSupplies">, kind: "receive" | "use", quantity: number) => as.mutation(api.commercialSupplies.record, { companyId, stockId, kind, quantity, key: key() });
      const store = await track(null, liners, null, null);
      await put(store, "receive", 24);
      await put(await track(null, towels, 4, 12), "receive", 9);
      const site = await track(hq, liners, 2, 8);
      await as.mutation(api.commercialSupplies.transfer, { companyId, stockId: store, to: hq, quantity: 6, key: key() });
      await put(site, "use", 5);
      await put(await track(hq, towels, 1, 4), "receive", 3);
      await put(await track(hq, soap, 2, null, "client"), "receive", 6);
      const equipmentId = await as.mutation(api.commercialSupplies.saveEquipment, { companyId, propertyId: hq, name: "Floor scrubber", identifier: "SN-204", suppliedBy: "company", status: "needs_repair", note: "Loud bearing" });
      await as.mutation(api.commercialSupplies.saveEquipment, { companyId, propertyId: hq, name: "Upright vacuum", suppliedBy: "client", status: "working" });
      await as.mutation(api.commercialWorkOrders.create, { companyId, propertyId: hq, kind: "restock", title: "Restock liners", lines: [{ itemId: liners, quantity: 7 }], key: key() });
      const repair = await as.mutation(api.commercialWorkOrders.create, { companyId, propertyId: hq, kind: "repair", title: "Repair the floor scrubber", equipmentId, key: key() });
      await as.mutation(api.commercialWorkOrders.decide, { companyId, orderId: repair.orderId, revision: 1, approve: true, assigneeId: null, dueAt: Date.parse("2027-04-07T22:00:00Z"), note: "Use the dealer" });

      const days = await shifts(s, plans[0]!);
      at("2027-03-31T14:00:00Z");
      await finish(s, days["2027-03-29"]!.jobId, { hours: 2 });
      const ask = (kind: "issue" | "extra", words: string, visitId?: Id<"jobs">) => t.mutation(api.commercialPortalPublic.ask, { token, siteId: hq, kind, words, ...(visitId ? { visitId } : {}), urgent: false, key: key() });
      await ask("issue", "The lobby glass was streaky on Monday.", days["2027-03-29"]!.jobId);
      const first = await t.run(async (ctx) => (await ctx.db.query("careRequests").first())!);
      at("2027-03-31T16:00:00Z");
      const clocks = async () => {
        const answer = await as.query(api.commercialCommitments.forContract, { companyId, contractId, asOf: Date.now() });
        if (!answer.allowed) throw new Error("expected commitments");
        return answer;
      };
      await as.mutation(api.commercialCommitments.recordResponse, { companyId, clockId: (await clocks()).requests[0]!.id, at: Date.now(), how: "By phone" });
      await t.run(async (ctx) => void (await resolveRequest(ctx as never, (await ctx.db.get(first._id))!, "Cleaned again.", [])));
      at("2027-04-01T12:00:00Z");
      await t.mutation(internal.commercialBilling.one, { contractId });
      await ask("extra", "Could you price a carpet clean for the board room?");
      const screens: Record<string, unknown> = {};
      const report = await as.query(api.commercialReports.preview, { companyId, contractId, month: "2027-03" });
      await t.run(async (ctx) => {
        const member = (await ctx.db.query("members").first())!;
        const message = (await ctx.db.query("messages").first()) ?? null;
        if (report.allowed && message) await ctx.db.insert("clientReports", { companyId, contractId, month: "2027-03", revision: 1, sent: [{ to: "kim@northwind.example", name: "Kim", subject: report.email.subject, body: report.email.body, messageId: message._id, by: member._id, at: Date.now() }], createdAt: Date.now(), updatedAt: Date.now() });
        for (const [i, invoice] of (await ctx.db.query("invoices").collect()).entries()) await ctx.db.patch(invoice._id, { status: "open", number: `INV-${104 + i}`, publicId: `abcdefghijklmnopqrstu${i}`, issuedAt: Date.now(), dueAt: Date.parse("2027-05-01T12:00:00Z") });
      });
      at("2027-04-02T17:30:00Z");
      for (const [name, propertyId] of [["store", null], ["hq", hq]] as const) screens[`place:${name}`] = await as.query(api.commercialSupplies.forPlace, { companyId, propertyId });
      const view = (await t.query(api.commercialPortalPublic.view, { token, asOf: Date.now() })) as { state: string; reports: unknown[] };
      expect(view.state).toBe("open");
      if (!view.reports.length && report.allowed) view.reports = [{ id: "visual-report", month: "2027-03", ...report.email, at: Date.now() }];
      const portfolio = await as.query(api.commercialPortfolio.sites, { companyId, month: "2027-03" });
      writeFileSync(
        process.env.EXPAND_SCREENS_OUT!,
        `${JSON.stringify(
          {
            recordedAt: Date.now(),
            setupId,
            contractId,
            customerId,
            propertyId: hq,
            places: screens,
            "commercialPortfolio:pages": await as.query(api.commercialPortfolio.pages, { companyId }),
            "commercialSupplies:overview": await as.query(api.commercialSupplies.overview, { companyId }),
            "commercialWorkOrders:list": await as.query(api.commercialWorkOrders.list, { companyId }),
            "commercialPortal:forClient": await as.query(api.commercialPortal.forClient, { companyId, customerId, asOf: Date.now() }),
            "commercialPortalPublic:view": view,
            "commercialCommitments:forContract": await clocks(),
            "commercialPortfolio:sites": portfolio,
            "commercialPortfolio:site:hq": await as.query(api.commercialPortfolio.site, { companyId, contractId, siteKey: "hq", month: "2027-03" }),
            "commercialPortfolio:site:annex": await as.query(api.commercialPortfolio.site, { companyId, contractId, siteKey: "annex", month: "2027-03" }),
          },
          null,
          1,
        )}\n`,
      );
    });
  });
});
