/**
 * Finding a contact at one business (docs/prospector/08-five-views.md): the price is shown first and never passed, only what was found is
 * charged, and pressing twice, from anywhere, is one lookup. Hunter and every website are stand-ins on `.example` domains.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, drainScheduled, refusal, start, type T } from "../tests/harness";
import { cleaner, load, places, record, type Cleaner } from "../tests/directoryHarness";
import { fixtures, page, prospectorTransport, type Fixtures } from "../tests/prospectorFixtures";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setProspectorTransportForTests, type Transport } from "./lib/prospector/providers/transport";

type OrgId = Id<"prospectorOrganizations">;
const SITE = "linden-dental.example";
const PAT = { first: "Pat", last: "Lee", email: `pat@${SITE}`, position: "Office Manager" };

describe("finding a contact", () => {
  let t: T;
  let fx: Fixtures;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2027, 2, 1, 15, 0));
    for (const [name, value] of Object.entries({ PROSPECTOR_VIEWS: "on", PROSPECTOR_DIRECTORY: "on", HUNTER_API_KEY: "hunter-fixture-key", HUNTER_PLATFORM_USE: "approved" })) vi.stubEnv(name, value);
    t = start();
    fx = fixtures({ people: { [SITE]: [PAT] }, verify: { [PAT.email]: "valid" } });
    fx.sites[SITE] = { home: page("Linden Dental", "A dental practice.") };
    setProspectorTransportForTests(prospectorTransport(fx));
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  /** A company that saved one business from the directory. */
  async function saved(change: Partial<Parameters<typeof record>[0]> = {}, subject = "owner-look"): Promise<{ c: Cleaner; org: OrgId }> {
    const c = await cleaner(t, subject);
    vi.useFakeTimers();
    await load(t, places([record({ name: "Linden Dental Studio", site: `https://${SITE}`, ...change })]));
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2027, 2, 1, 15, 0));
    const placeId = await t.run(async (ctx) => (await ctx.db.query("directoryPlaces").first())!._id);
    return { c, org: (await c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId })).organizationId };
  }
  const next = (c: Cleaner, org: OrgId) => c.as.query(api.prospectorDiscover.next, { companyId: c.companyId, organizationId: org });
  const press = (c: Cleaner, org: OrgId, requestId = "press-1", credits = 3) => c.as.mutation(api.prospectorDiscover.findContact, { companyId: c.companyId, organizationId: org, credits, requestId });
  const settle = async () => {
    for (let i = 0; i < 12; i += 1) await drainScheduled(t);
  };
  const receipts = (c: Cleaner) => t.run(async (ctx) => (await ctx.db.query("prospectorReceipts").collect()).filter((row) => row.companyId === c.companyId).map((row) => ({ task: row.task, status: row.status, credits: row.credits })));
  const spend = (c: Cleaner) => t.run(async (ctx) => (await ctx.db.query("prospectorSpend").collect()).find((row) => row.companyId === c.companyId) ?? { used: 0, reserved: 0 });
  const hunter = () => fx.calls.filter((call) => call.includes("api.hunter.io")).map((call) => call.split("/").at(-1));

  it("says the most it can use, finds and checks one person, charges for what it found, and writes to nobody", async () => {
    const { c, org } = await saved();
    const before = (await next(c, org))!;
    expect(before.next).toMatchObject({ do: "find_contact", label: "Find contact" });
    expect(before.quote).toMatchObject({ ok: true, credits: 3, parts: [{ credits: 2 }, { credits: 1 }], remaining: 1000, cap: 1000, starts: true });
    expect(hunter()).toEqual([]);
    await press(c, org);
    await settle();
    expect(hunter()).toEqual(["domain-search", "email-verifier"]);
    const after = (await next(c, org))!;
    expect(after.lookup).toMatchObject({ state: "done", charged: 3, held: 0, most: 3, words: "Found Pat Lee, and the address is verified. 3 credits used." });
    expect(after.next).toMatchObject({ do: "campaign", label: "Write to them" });
    expect(await spend(c)).toMatchObject({ used: 3, reserved: 0 });
    expect(await t.run((ctx) => ctx.db.query("prospectorMessages").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("prospectorSequences").collect())).toEqual([]);
  });

  it("is one lookup however often and from wherever it is pressed", async () => {
    const { c, org } = await saved();
    const manager = await addMember(t, c.as, c.companyId, "manager-look", "manager");
    await press(c, org);
    const same = await Promise.all([press(c, org), press(c, org, "another-tab"), manager.mutation(api.prospectorDiscover.findContact, { companyId: c.companyId, organizationId: org, credits: 3, requestId: "from-a-phone" })]);
    expect(same.every((one) => !one.created)).toBe(true);
    await settle();
    expect(await t.run(async (ctx) => (await ctx.db.query("prospectorRuns").collect()).length)).toBe(1);
    expect(await spend(c)).toMatchObject({ used: 3, reserved: 0 });
    // The same request, sent again once it is over, starts nothing. A new one is told there is an address already.
    expect((await press(c, org)).created).toBe(false);
    expect(await refusal(press(c, org, "press-2"))).toMatch(/verified address here already/);
    expect(hunter()).toHaveLength(2);
  });

  it("charges nothing when nobody is found, and doesn't offer to ask again next minute", async () => {
    const { c, org } = await saved();
    fx.people = {};
    await press(c, org);
    await settle();
    expect((await next(c, org))!.lookup).toMatchObject({ state: "done", charged: 0, words: "Nobody was found to write to. No credits used." });
    expect(await spend(c)).toMatchObject({ used: 0, reserved: 0 });
    expect((await next(c, org))!.quote).toMatchObject({ ok: false, code: "recent" });
    vi.setSystemTime(Date.now() + 31 * 24 * 60 * 60 * 1000);
    fx.people = { [SITE]: [PAT] };
    expect((await next(c, org))!.quote).toMatchObject({ ok: true, credits: 3 });
    await press(c, org, "a-month-later");
    await settle();
    expect((await next(c, org))!.lookup).toMatchObject({ charged: 3 });
  });

  it("never offers an address that turned out to be no good, and stops at the one it checked", async () => {
    const { c, org } = await saved();
    fx.verify = { [PAT.email]: "invalid" };
    fx.sites[SITE] = { home: page("Linden Dental", "A dental practice.", `<a href="mailto:hello@${SITE}">hello@${SITE}</a>`) };
    await press(c, org);
    await settle();
    expect(hunter().filter((call) => call === "email-verifier")).toHaveLength(1);
    expect((await spend(c)).used).toBeLessThanOrEqual(3);
    const after = (await next(c, org))!;
    expect(after.next.do).toBe("find_contact");
    expect(after.lookup!.words).toMatch(/can't be written to/);
  });

  it("ends and says so when the source is down, charges nothing, and can be pressed again", async () => {
    const { c, org } = await saved();
    fx.hunterDown = 503;
    await press(c, org);
    await settle();
    // It doesn't go on by itself, so it doesn't say it will.
    expect((await next(c, org))!.lookup).toMatchObject({ state: "failed", charged: 0, held: 0, words: "Hunter isn't answering right now. No credits used. You can look again later." });
    expect(await spend(c)).toMatchObject({ used: 0, reserved: 0 });
    // While the outage is fresh the button says so, rather than taking a press that can't work.
    expect((await next(c, org))!.quote).toMatchObject({ ok: false, code: "setup" });
    fx.hunterDown = undefined;
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    await press(c, org, "later");
    await settle();
    expect((await next(c, org))!.lookup).toMatchObject({ state: "done", charged: 3 });
    expect(await spend(c)).toMatchObject({ used: 3, reserved: 0 });
  });

  it("waits for an allowance that is used up, and never lets one odd website stop the others", async () => {
    const { c, org } = await saved();
    // Hunter can't answer for this one website. That says nothing about the rest.
    fx.hunterDown = 400;
    await press(c, org);
    await settle();
    expect((await next(c, org))!.lookup).toMatchObject({ charged: 0, held: 0 });
    const other = await t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(org))!;
      void _id, _creationTime;
      return ctx.db.insert("prospectorOrganizations", { ...row, name: "Alder Dental", nameKey: "alder dental", domain: "alder.example", website: "https://alder.example", placeId: undefined, stage: "new", doneStep: undefined });
    });
    expect((await next(c, other))!.quote).toMatchObject({ ok: true });
    // An allowance that is used up is the same for every business, and ten minutes don't bring it back.
    fx.hunterDown = 429;
    await press(c, other, "press-2");
    await settle();
    expect((await next(c, other))!.lookup).toMatchObject({ state: "failed", charged: 0, held: 0 });
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    expect((await next(c, org))!.quote).toMatchObject({ ok: false });
    vi.setSystemTime(Date.now() + 6 * 60 * 60 * 1000);
    expect((await next(c, other))!.quote).toMatchObject({ ok: true });
    expect(await spend(c)).toMatchObject({ used: 0, reserved: 0 });
  });

  it("is given back in a minute when its worker fails, and never taken from another worker", async () => {
    const { c, org } = await saved();
    const { runId } = await press(c, org);
    await t.mutation(internal.prospectorWork.plan, { runId });
    const run = () => t.run(async (ctx) => (await ctx.db.get(runId))!);
    const leasedBy = Date.now();
    expect(await run()).toMatchObject({ status: "running", attempts: 1 });
    // Late news from a worker whose run another one has had since: nothing changes.
    await t.mutation(internal.prospectorWork.workFailed, { runId, leasedBy: leasedBy - 4 * 60 * 1000 });
    expect(await run()).toMatchObject({ status: "running" });
    await t.mutation(internal.prospectorWork.workFailed, { runId, leasedBy });
    expect(await run()).toMatchObject({ status: "queued" });
    expect(Math.round(((await run()).nextAttemptAt! - leasedBy) / 1000)).toBe(60);
    vi.setSystemTime(leasedBy + 61 * 1000);
    await t.action(internal.prospectorWork.advance, { runId });
    await settle();
    expect((await next(c, org))!.lookup).toMatchObject({ state: "done", charged: 3, held: 0 });
  });

  it("finishes what was under way when the views are switched off, and it is all still there when they come back", async () => {
    const { c, org } = await saved();
    await press(c, org);
    vi.stubEnv("PROSPECTOR_VIEWS", "");
    vi.stubEnv("PROSPECTOR_DIRECTORY", "");
    await settle();
    expect(await spend(c)).toMatchObject({ used: 3, reserved: 0 });
    // Nothing new can be asked for, by the screen or by its address.
    expect(await refusal(press(c, org, "while-off"))).toBeTruthy();
    expect(await refusal(next(c, org))).toBeTruthy();
    // The business and what was found are in the Accounts everyone has, with its receipt.
    const old = await c.as.query(api.prospectorAccounts.accounts, { companyId: c.companyId });
    expect(JSON.stringify(old)).toContain("Linden Dental Studio");
    vi.stubEnv("PROSPECTOR_VIEWS", "on");
    expect((await next(c, org))!.lookup).toMatchObject({ state: "done", charged: 3, held: 0 });
    expect(hunter()).toHaveLength(2);
  });

  it("charges for neither step twice when the worker dies between them", async () => {
    const { c, org } = await saved();
    const real = prospectorTransport(fx);
    let died = false;
    const dying: Transport = async (url, init) => {
      // Hunter did the work, and its answer never arrived.
      if (!died && url.includes("email-verifier")) {
        died = true;
        await real(url, init);
        throw new Error("connection reset");
      }
      return real(url, init);
    };
    setProspectorTransportForTests(dying);
    await press(c, org);
    await settle();
    const first = await spend(c);
    expect(first.reserved).toBe(0);
    expect(first.used).toBe(2);
    setProspectorTransportForTests(real);
    vi.setSystemTime(Date.now() + 7 * 60 * 60 * 1000);
    // Only the check is left to do, and that is all that is offered.
    expect((await next(c, org))!.quote).toMatchObject({ ok: true, credits: 1 });
    await press(c, org, "again", 1);
    await settle();
    expect(await spend(c)).toMatchObject({ used: 3, reserved: 0 });
    expect(hunter().filter((call) => call === "domain-search")).toHaveLength(1);
  });

  it("starts nothing at a price the person didn't see", async () => {
    const { c, org } = await saved();
    expect(await refusal(press(c, org, "stale", 1))).toMatch(/The price changed: this can now use up to 3 credits/);
    expect(await refusal(press(c, org, "greedy", 500))).toMatch(/The price changed/);
    expect(await t.run((ctx) => ctx.db.query("prospectorRuns").collect())).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query("prospectorSettings").first())!.status)).toBe("draft");
  });

  it("is refused before any source is asked: by the limit, the pause, the stop, a plan without it, and the wrong person", async () => {
    const { c, org } = await saved();
    const manager = await addMember(t, c.as, c.companyId, "manager-look", "manager");
    const office = await addMember(t, c.as, c.companyId, "office-look", "office");
    expect(await refusal(office.mutation(api.prospectorDiscover.findContact, { companyId: c.companyId, organizationId: org, credits: 3, requestId: "x" }))).toBe("Not allowed.");
    // The first paid step sets a monthly limit, so it is the Owner's. After that a manager may.
    expect((await manager.query(api.prospectorDiscover.next, { companyId: c.companyId, organizationId: org }))!.quote).toMatchObject({ ok: false, reason: expect.stringMatching(/The Owner makes Prospector's first/) });
    const settings = (change: Record<string, unknown>) => t.run(async (ctx) => ctx.db.patch((await ctx.db.query("prospectorSettings").first())!._id, change as never));
    const limits = await t.run(async (ctx) => (await ctx.db.query("prospectorSettings").first())!.limits);
    await settings({ status: "active", campaignsAt: Date.now(), limits: { ...limits, monthlyCreditCap: 2 } });
    expect(await refusal(press(c, org))).toMatch(/This can use up to 3 credits, and 2 of Prospector's 2 are left/);
    await settings({ limits });
    expect((await manager.query(api.prospectorDiscover.next, { companyId: c.companyId, organizationId: org }))!.quote).toMatchObject({ ok: true });
    vi.stubEnv("PROSPECTOR_STOP", "lookups");
    expect(await refusal(press(c, org))).toMatch(/stopped contact lookups/);
    vi.stubEnv("PROSPECTOR_STOP", "");
    await t.run((ctx) => ctx.db.patch(c.companyId, { pausedAgents: ["prospector"] }));
    expect(await refusal(press(c, org))).toMatch(/Prospector is paused/);
    await t.run((ctx) => ctx.db.patch(c.companyId, { pausedAgents: [] }));
    await t.run((ctx) => ctx.db.patch(org, { owner: "sales" }));
    expect(await refusal(press(c, org))).toMatch(/Sales has this business/);
    expect(hunter()).toEqual([]);
    expect(await receipts(c)).toEqual([]);
  });

  it("stops before the source when the limit is reached between the press and the work", async () => {
    const { c, org } = await saved();
    await press(c, org);
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("prospectorSettings").first())!;
      await ctx.db.patch(row._id, { limits: { ...row.limits, monthlyCreditCap: 1 } });
    });
    await settle();
    expect((await next(c, org))!.lookup).toMatchObject({ state: "failed", charged: 0, words: expect.stringMatching(/1-credit limit/) });
    expect(hunter()).toEqual([]);
  });

  it("offers a call when there is no website to look anyone up by", async () => {
    const { c, org } = await saved({ site: null });
    expect((await next(c, org))!.quote).toMatchObject({ ok: false, code: "no_way", reason: expect.stringMatching(/You can call them instead/) });
  });

  it("takes back a lookup nothing has started on", async () => {
    const { c, org } = await saved();
    await press(c, org);
    expect(await c.as.mutation(api.prospectorDiscover.cancelFind, { companyId: c.companyId, organizationId: org })).toEqual({ cancelled: true });
    await settle();
    expect(hunter()).toEqual([]);
    expect((await next(c, org))!.lookup).toMatchObject({ state: "cancelled", charged: 0 });
  });

  it("never lets a saved business be taken up by paid work nobody asked for", async () => {
    const { c, org } = await saved();
    const settings = await t.run(async (ctx) => (await ctx.db.query("prospectorSettings").first())!);
    await t.run((ctx) => ctx.db.patch(settings._id, { status: "active", confirmedAt: Date.now(), senderName: "Juniper", postalAddress: "100 Congress Ave, Austin, TX 78701" }));
    fx.discover = [];
    await c.as.mutation(api.prospector.findMore, { companyId: c.companyId });
    await settle();
    expect(await t.run((ctx) => ctx.db.get(org))).toMatchObject({ stage: "new" });
    expect(hunter().filter((call) => call !== "discover")).toEqual([]);
  });

  it("puts a verified business in a draft campaign of its own kind, once, with nothing sent", async () => {
    const { c, org } = await saved();
    expect(await refusal(c.as.mutation(api.prospectorDiscover.draftFor, { companyId: c.companyId, organizationId: org }))).toMatch(/No buyer's work address found yet/);
    expect(await t.run((ctx) => ctx.db.query("prospectorCampaigns").collect())).toEqual([]);
    await press(c, org);
    await settle();
    const first = await c.as.mutation(api.prospectorDiscover.draftFor, { companyId: c.companyId, organizationId: org });
    expect(await c.as.mutation(api.prospectorDiscover.draftFor, { companyId: c.companyId, organizationId: org })).toEqual(first);
    const { rows } = await c.as.query(api.prospectorDiscover.campaigns, { companyId: c.companyId });
    expect(rows).toMatchObject([{ id: first.campaignId, standing: "draft", chosen: 1, emailed: 0, wrote: 0 }]);
    expect(await t.run(async (ctx) => (await ctx.db.get(first.campaignId))!.targets)).toEqual(["dental"]);
    expect(await t.run((ctx) => ctx.db.query("prospectorMessages").collect())).toEqual([]);
  });

  it("explains a search that found little, by count and never by name", async () => {
    const { c, org } = await saved();
    await press(c, org);
    await settle();
    fx.discover = [{ domain: "maple-offices.example", organization: "Maple Offices" }, { domain: SITE, organization: "Linden Dental" }, { domain: "gmail.com", organization: "No Site" }, { domain: "denver-co.example", organization: "Denver Co" }];
    fx.companies = { "maple-offices.example": { name: "Maple Offices", city: "Austin", state: "TX", postalCode: "78701" }, "denver-co.example": { name: "Denver Co", city: "Denver", state: "CO", postalCode: "80202" } };
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("prospectorSettings").first())!;
      await ctx.db.patch(row._id, { targets: ["office"], campaignsAt: undefined });
      // Nothing but the company's own ZIP codes, so an address alone places a business.
      const company = (await ctx.db.get(c.companyId))!;
      await ctx.db.patch(c.companyId, { businessSettings: { ...company.businessSettings!, serviceAreas: ["78701"], radii: [] } });
    });
    await c.as.mutation(api.prospector.findMore, { companyId: c.companyId });
    await settle();
    const { searches } = await c.as.query(api.prospectorDiscover.sources, { companyId: c.companyId });
    expect(searches[0]!.steps).toEqual([
      { words: "Sent back by the source", count: 4 },
      { words: "No website and no address", count: -1 },
      { words: "Already here", count: -1 },
      { words: "Outside your service area", count: -1 },
      { words: "Suitable", count: 1 },
    ]);
    expect(JSON.stringify(searches)).not.toMatch(/Maple|Denver Co|example/);
  });

  it("shows each receipt with what came of it, and Selestial's own costs to nobody", async () => {
    const { c, org } = await saved();
    await press(c, org);
    await settle();
    const { rows } = await c.as.query(api.prospectorDiscover.receipts, { companyId: c.companyId });
    expect(rows.map((row) => [row.what, row.statusWords, row.credits, row.business?.name]).sort()).toEqual([["Address checked", "Charged", 1, "Linden Dental Studio"], ["Contact found", "Charged", 2, "Linden Dental Studio"]]);
    expect(JSON.stringify(rows)).not.toMatch(/micros|providerUnits/i);
    void internal;
  });
});
