/**
 * The proposed separate Prospector credits at work (docs/prospector/08-five-views.md, "The wallet"): real runs, receipts and screens, with Hunter and every website
 * as stand-ins. What a person is quoted is the most they pay, only a useful result is charged, and today's credits are never touched by it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, drainScheduled, refusal, start, type T } from "../tests/harness";
import { cleaner, load, places, record, type Cleaner } from "../tests/directoryHarness";
import { fixtures, page, prospectorTransport, type Fixtures } from "../tests/prospectorFixtures";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setProspectorTransportForTests, type Transport } from "./lib/prospector/providers/transport";
import { reconcile } from "./lib/prospector/wallet/ledger";
import { perBusiness } from "./prospectorCampaigns";

type OrgId = Id<"prospectorOrganizations">;
const NOW = Date.UTC(2027, 2, 1, 15, 0);
const DAY = 24 * 60 * 60 * 1000;
const site = (name: string) => `${name.toLowerCase().replace(/ /g, "-")}.example`;
const NAMES = ["Alder Dental", "Birch Dental", "Cedar Dental", "Dogwood Dental", "Elm Dental"];

describe("paid from Prospector's own credits", () => {
  let t: T;
  let fx: Fixtures;
  let c: Cleaner;
  let orgs: OrgId[];
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries({ PROSPECTOR_VIEWS: "on", PROSPECTOR_DIRECTORY: "on", PROSPECTOR_WALLET: "on", HUNTER_API_KEY: "hunter-fixture-key", HUNTER_PLATFORM_USE: "approved" })) vi.stubEnv(name, value);
    t = start();
    c = await cleaner(t, "owner-wallet-work");
    await load(t, places(NAMES.map((name, i) => record({ name, site: `https://${site(name)}`, lat: 30.267 + i * 0.01 }))));
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    fx = fixtures({
      people: Object.fromEntries(NAMES.map((name) => [site(name), [{ first: "Pat", last: "Lee", email: `pat@${site(name)}`, position: "Office Manager" }]])),
      verify: Object.fromEntries(NAMES.map((name) => [`pat@${site(name)}`, "valid" as const])),
    });
    for (const name of NAMES) fx.sites[site(name)] = { home: page(name, "A dental practice.") };
    setProspectorTransportForTests(prospectorTransport(fx));
    orgs = [];
    for (const name of NAMES) {
      const placeId = await t.run(async (ctx) => (await ctx.db.query("directoryPlaces").collect()).find((row) => row.name === name)!._id);
      orgs.push((await c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId })).organizationId);
    }
  });
  afterEach(async () => {
    await drainScheduled(t);
    expect(await t.run((ctx) => reconcile(ctx, c.companyId))).toMatchObject({ ok: true, problems: [] });
    setProspectorTransportForTests(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const settle = async () => {
    for (let i = 0; i < 12; i += 1) await drainScheduled(t);
  };
  const next = async (org: OrgId) => (await c.as.query(api.prospectorDiscover.next, { companyId: c.companyId, organizationId: org }))!;
  const press = (org: OrgId, credits = 12, requestId = `press-${org}`) => c.as.mutation(api.prospectorDiscover.findContact, { companyId: c.companyId, organizationId: org, credits, requestId });
  const look = async (org: OrgId, credits = 12, requestId?: string) => {
    await press(org, credits, requestId);
    await settle();
    return (await next(org)).lookup!;
  };
  const shell = async () => (await c.as.query(api.prospectorDiscover.shell, { companyId: c.companyId })).credits!;
  const left = async () => {
    const { wallet } = await shell();
    return { available: wallet!.available, held: wallet!.held };
  };
  const shared = async () => ({ usage: billing.customerFor(`company_${c.companyId}`).usage, held: billing.state.locks?.size ?? 0 });
  const hunter = () => fx.calls.filter((call) => call.includes("api.hunter.io")).map((call) => call.split("/").at(-1));
  const receipts = async () => (await c.as.query(api.prospectorDiscover.receipts, { companyId: c.companyId })).rows;

  it("finding and checking one contact is one price, one receipt, and none of the plan's credits", async () => {
    // Nothing is set up until the first paid step, so the shell has no credits to show yet; the price does.
    expect((await next(orgs[0]!)).quote).toMatchObject({ ok: true, credits: 12, together: true, parts: [{ credits: 12 }], left: "500 Prospector credits left" });
    expect(await refusal(press(orgs[0]!, 3))).toMatch(/price changed/);
    expect(await look(orgs[0]!)).toMatchObject({ state: "done", charged: 12, held: 0, most: 12, words: "Found Pat Lee, and the address is verified. 12 credits used." });
    expect(hunter()).toEqual(["domain-search", "email-verifier"]);
    expect(await left()).toEqual({ available: 488, held: 0 });
    expect(await receipts()).toMatchObject([{ what: "Contact found and checked", credits: 12, held: 0, note: "Found someone, and their address is verified." }]);
    expect((await shared()).usage).toBe(0);
    const work = await t.run((ctx) => ctx.db.query("aiExecutions").collect());
    expect(work).toMatchObject([{ credits: 0, charged: 0, allowance: "prospector_wallet", state: "completed", settlement: "none" }]);
    // Today's monthly count of today's credits has nothing in it. The Owner's limit counts these.
    expect(await t.run((ctx) => ctx.db.query("prospectorSpend").collect())).toMatchObject([{ ledger: "wallet", used: 12, reserved: 0 }]);
    expect(await c.as.query(api.prospectorDiscover.wallet, { companyId: c.companyId })).toMatchObject({ available: 488, rows: [{ words: "Credits for the month", change: 500 }] });
  });

  it("charges nothing for nobody found, a bad address, an address that can't be checked, or a source that is down", async () => {
    fx.people[site(NAMES[0]!)] = [];
    expect(await look(orgs[0]!)).toMatchObject({ state: "done", charged: 0, held: 0 });
    fx.verify[`pat@${site(NAMES[1]!)}`] = "invalid";
    expect(await look(orgs[1]!)).toMatchObject({ state: "done", charged: 0, held: 0 });
    fx.verify[`pat@${site(NAMES[2]!)}`] = "unknown";
    expect(await look(orgs[2]!)).toMatchObject({ charged: 0, held: 0 });
    fx.verify[`pat@${site(NAMES[3]!)}`] = "claimed";
    expect(await look(orgs[3]!)).toMatchObject({ charged: 0, held: 0 });
    fx.hunterDown = 503;
    expect(await look(orgs[4]!)).toMatchObject({ state: "failed", charged: 0, held: 0 });
    expect(await left()).toEqual({ available: 500, held: 0 });
    expect((await receipts()).every((row) => row.credits === 0)).toBe(true);
  });

  it("is one charge however often it is pressed, and from wherever", async () => {
    const manager = await addMember(t, c.as, c.companyId, "manager-wallet", "manager");
    await press(orgs[0]!);
    expect(await left()).toMatchObject({ held: 0 });
    await Promise.all([press(orgs[0]!), press(orgs[0]!, 12, "other-tab"), manager.mutation(api.prospectorDiscover.findContact, { companyId: c.companyId, organizationId: orgs[0]!, credits: 12, requestId: "phone" })]);
    await settle();
    await press(orgs[0]!);
    await settle();
    expect(await left()).toEqual({ available: 488, held: 0 });
    expect(hunter()).toHaveLength(2);
  });

  it("gives the credits back once when the worker dies after finding someone, and never leaves them set aside", async () => {
    const real = prospectorTransport(fx);
    const dying: Transport = async (url, init) => {
      if (url.includes("email-verifier")) throw new Error("gone");
      return real(url, init);
    };
    setProspectorTransportForTests(dying);
    await press(orgs[0]!);
    await settle();
    for (let i = 0; i < 12; i += 1) {
      vi.setSystemTime(Date.now() + 65 * 60 * 1000);
      await t.mutation(internal.prospectorWork.sweep, {});
      await settle();
    }
    expect(await left()).toEqual({ available: 500, held: 0 });
    expect(await t.run(async (ctx) => (await ctx.db.query("prospectorHolds").collect()).map((row) => row.state))).toEqual(["released"]);
    // Their address is on record and was never paid for or checked: checking an address you have is its own, smaller price.
    setProspectorTransportForTests(real);
    vi.setSystemTime(Date.now() + 7 * DAY);
    await t.action(internal.billing.syncCompany, { companyId: c.companyId });
    const quote = (await next(orgs[0]!)).quote;
    expect(quote).toMatchObject({ ok: true, credits: 2, together: false });
    expect(await look(orgs[0]!, 2, "later")).toMatchObject({ charged: 2 });
    expect(await left()).toEqual({ available: 498, held: 0 });
  });

  it("on a trial's 50, four are found and the fifth is refused before any source is asked", async () => {
    billing.seed(c.companyId, { plan: "operate", trialEndsAt: NOW + 7 * DAY, periodEnd: NOW + 7 * DAY });
    await t.action(internal.billing.syncCompany, { companyId: c.companyId });
    for (const org of orgs.slice(0, 4)) expect(await look(org)).toMatchObject({ charged: 12 });
    expect(await left()).toEqual({ available: 2, held: 0 });
    expect(hunter()).toHaveLength(8);
    expect((await next(orgs[4]!)).quote).toMatchObject({ ok: false, code: "limit", reason: "This can use up to 12 Prospector credits, and 2 are left." });
    expect(await refusal(press(orgs[4]!))).toMatch(/2 are left/);
    await settle();
    expect(hunter()).toHaveLength(8);
    expect(await left()).toEqual({ available: 2, held: 0 });
  });

  it("stops at the Owner's monthly limit, however many credits are left", async () => {
    await look(orgs[0]!);
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("prospectorSettings").first())!;
      await ctx.db.patch(settings._id, { limits: { ...settings.limits, monthlyCreditCap: 20 } });
    });
    expect((await next(orgs[1]!)).quote).toMatchObject({ ok: false, code: "limit", reason: expect.stringMatching(/8 of Prospector's 20 are left this month/) });
    expect(await shell()).toMatchObject({ remaining: 8, cap: 20, wallet: { available: 488 } });
  });

  it("work begun on one kind of credits ends on it, whichever way the switch is turned under it", async () => {
    vi.stubEnv("PROSPECTOR_WALLET", "");
    await press(orgs[0]!, 3);
    vi.stubEnv("PROSPECTOR_WALLET", "on");
    await press(orgs[1]!, 12);
    vi.stubEnv("PROSPECTOR_WALLET", "");
    await settle();
    expect((await next(orgs[0]!)).lookup).toMatchObject({ charged: 3 });
    expect((await next(orgs[1]!)).lookup).toMatchObject({ charged: 12 });
    const spend = await t.run((ctx) => ctx.db.query("prospectorSpend").collect());
    expect(spend.find((row) => row.ledger === undefined)).toMatchObject({ used: 3, reserved: 0 });
    expect(spend.find((row) => row.ledger === "wallet")).toMatchObject({ used: 12, reserved: 0 });
    expect((await shared()).usage).toBe(3);
    // Off again, the screen is today's, and its numbers are today's credits alone.
    expect(await shell()).toMatchObject({ used: 3, held: 0, remaining: 997, cap: 1000, wallet: null });
    expect((await next(orgs[2]!)).quote).toMatchObject({ ok: true, credits: 3, together: false, remaining: 997 });
    expect(await c.as.query(api.prospectorDiscover.wallet, { companyId: c.companyId })).toBeNull();
    expect((await receipts()).map((row) => row.credits).sort((a, b) => a - b)).toEqual([2, 1, 12].sort((a, b) => a - b));
  });

  it("prices a search a person starts on these credits, and one that repeats by itself as it was agreed", async () => {
    expect(perBusiness(c.companyId)).toBe(15);
    expect(perBusiness()).toBe(5);
    const { enqueueRun } = await import("./lib/prospector/runs");
    const [mine, weekly] = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === c.companyId)!;
      const a = await enqueueRun(ctx, { companyId: c.companyId, kind: "research_batch", key: "mine", startedBy: { kind: "member", memberId: member._id } });
      const b = await enqueueRun(ctx, { companyId: c.companyId, kind: "research_batch", key: "weekly", startedBy: { kind: "agent" } });
      return [await ctx.db.get(a.runId), await ctx.db.get(b.runId)];
    });
    expect(mine!.ledger).toBe("wallet");
    expect(weekly!.ledger).toBeUndefined();
  });

  it("says what a month on today's credits would have come to, without charging anything", async () => {
    vi.stubEnv("PROSPECTOR_WALLET", "");
    await look(orgs[0]!, 3);
    fx.verify[`pat@${site(NAMES[1]!)}`] = "invalid";
    await look(orgs[1]!, 3);
    const before = await t.run(async (ctx) => (await ctx.db.query("prospectorReceipts").collect()).length);
    const answer = await t.query(internal.prospectorWallet.dryRun, { companyId: c.companyId, month: "2027-03" });
    expect(answer).toMatchObject({ today: 6, byProduct: { find_and_verify: { times: 1, credits: 12 } }, proposed: 12, unchanged: 0, over: 0 });
    expect(await t.run(async (ctx) => (await ctx.db.query("prospectorReceipts").collect()).length)).toBe(before);
  });
});
