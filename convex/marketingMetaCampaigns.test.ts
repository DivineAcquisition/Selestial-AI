/**
 * The connected ad account as it already is, and what its campaigns led to (docs/marketing/04-meta-ads.md, "Numbers"): existing
 * campaigns followed without rebuilding them, days read twice counted once, and cost, booking and money figures checked by hand.
 * Meta is a stand-in: mocked, not live provider verification.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, NOW, refusal, start, type T } from "../tests/harness";
import { booked, connectMeta, fakeMeta, META_ENV, metaCompany, notice, person, post, settle, SIM, withForm, type FakeMeta, type M } from "../tests/metaHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { economics, outcomesOf } from "./lib/marketing/outcomes";

vi.setConfig({ testTimeout: 60_000 });
const DAY = 86_400_000;
const HOUR = DAY / 24;
let t: T;
let meta: FakeMeta;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(META_ENV)) vi.stubEnv(name, value);
  meta = fakeMeta();
  t = start();
});
afterEach(async () => {
  await settle(t);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const follow = async (s: M, externalId: string, channel: "meta_lead_form" | "meta_to_booking", alias?: string) => (await s.as.mutation(api.marketingAdCampaigns.follow, { companyId: s.companyId, campaigns: [{ externalId, channel, ...(alias ? { alias } : {}) }] }))[0];
const detail = (s: M, campaignId: Id<"marketingCampaigns">) => s.as.query(api.marketingAdCampaigns.detail, { companyId: s.companyId, campaignId });
const figure = (d: Awaited<ReturnType<typeof detail>>, name: string) => d.figures.find((f) => f.name === name)!.value;
describe("an existing ad account", () => {
  it("connects for reading alone, lists what is there, and proves itself with a real read", async () => {
    const s = await metaCompany(t);
    const { url } = await s.as.mutation(api.marketingMeta.startConnect, { companyId: s.companyId });
    expect(new URL(url).searchParams.get("scope")).toBe("ads_read");
    await connectMeta(s, "reporting", SIM.account);
    const list = await s.as.query(api.marketingAdCampaigns.list, { companyId: s.companyId });
    expect(list).toMatchObject({ connected: true, account: { name: "Harborview Ads", currency: "USD", timezone: "America/New_York" }, problem: null });
    expect(list.campaigns.map((c) => [c.name, c.followed, c.suggested])).toEqual(expect.arrayContaining([["Recurring home cleaning | Baltimore", false, "meta_lead_form"], ["Office walkthroughs | Instagram", false, "meta_to_booking"], ["Boosted post: spring hours", false, "meta_to_booking"]]));
    // Reading only: every request was a GET, and no Page, form or ad permission appeared with it.
    expect(meta.writes()).toEqual([]);
    const { capabilities } = await s.as.query(api.marketingMetaAccess.overview, { companyId: s.companyId });
    expect(Object.fromEntries(capabilities.map((c) => [c.key, c.state]))).toMatchObject({ reporting: "active", leads: "configured", conversions: "unavailable", ads: "unavailable", organic: "configured" });
  });

  it("counts an empty account as working, and a failed read as delayed with the last good numbers still there", async () => {
    const s = await metaCompany(t);
    await connectMeta(s, "reporting", SIM.account);
    const before = (await s.as.query(api.marketingAdCampaigns.list, { companyId: s.companyId })).reported;
    expect(before!.spendCents).toBeGreaterThan(0);
    vi.setSystemTime(NOW + 6 * HOUR);
    meta.rules.push({ when: (c) => c.path.includes("/insights"), times: 1, status: 400, error: { message: "(#80000) too many calls", code: 80000 } });
    await t.mutation(internal.marketingAdCampaigns.sweep, {});
    await settle(t);
    const after = await s.as.query(api.marketingAdCampaigns.list, { companyId: s.companyId });
    expect(after).toMatchObject({ reported: { spendCents: before!.spendCents }, problem: "Meta asked Selestial to slow down. What you see is the last good read." });
    const state = async () => (await s.as.query(api.marketingMetaAccess.overview, { companyId: s.companyId })).capabilities[0].state;
    expect(await state()).toBe("delayed");
    await t.mutation(internal.marketingAdCampaigns.sweep, {});
    await settle(t);
    expect(await state()).toBe("active");
  });

  it("reads the same days again without adding them up, drops what Meta took back, and never sums its overlapping lead counts", async () => {
    const s = await metaCompany(t);
    await connectMeta(s, "reporting", SIM.account);
    const campaignId = await follow(s, SIM.homeCampaign, "meta_lead_form");
    const first = await detail(s, campaignId);
    for (let i = 1; i <= 2; i += 1) {
      vi.setSystemTime(NOW + i * 60_000);
      await t.mutation(internal.marketingAdCampaigns.sweep, {});
      await settle(t);
    }
    const again = await detail(s, campaignId);
    expect([again.reported.spendCents, again.reported.days, again.reported.platformLeads]).toEqual([first.reported.spendCents, first.reported.days, first.reported.platformLeads]);
    // The simulator reports each lead under two of Meta's names on alternate days: at most one a day is counted.
    expect(first.reported.platformLeads).toBeLessThanOrEqual(first.reported.days);
    // A file for the same days doesn't add to them either.
    const [day] = (await s.as.query(api.marketingResults.reported, { companyId: s.companyId, campaignId })).rows.map((r) => r.day);
    await s.as.mutation(api.marketingResults.importResults, { companyId: s.companyId, campaignId, fileName: "x.csv", text: `Day,Amount spent (USD),Impressions,Link clicks,Results\n${day},999.00,10,1,9` });
    expect((await detail(s, campaignId)).reported.spendCents).toBe(first.reported.spendCents);
    // Drill down to the ad set and the ad.
    expect(again.adSets).toMatchObject([{ id: SIM.homeAdSet, name: "Baltimore homeowners" }]);
    expect(again.ads).toMatchObject([{ id: SIM.homeAd, adSetId: SIM.homeAdSet }]);
    expect(again.reported.attribution).toEqual(["7d_click_1d_view"]);
  });

  it("follows a campaign once, keeps it read-only, and refuses one that isn't in the account or a link word used twice", async () => {
    const s = await metaCompany(t);
    await connectMeta(s, "reporting", SIM.account);
    const id = await follow(s, SIM.homeCampaign, "meta_lead_form", "spring-homes");
    expect(await follow(s, SIM.homeCampaign, "meta_lead_form")).toBe(id);
    expect(await refusal(follow(s, "123456789", "meta_lead_form"))).toMatch(/isn't in the connected ad account/);
    expect(await refusal(follow(s, SIM.officeCampaign, "meta_to_booking", "Spring-Homes"))).toMatch(/already names/);
    expect(await refusal(s.as.mutation(api.marketingWork.startDraft, { companyId: s.companyId, campaignId: id }))).toBeTruthy();
    expect(await refusal(s.as.mutation(api.marketingExecution.pauseCampaign, { companyId: s.companyId, campaignId: id }))).toBeTruthy();
    expect(meta.writes()).toEqual([]);
    const office = await addMember(t, s.as, s.companyId, "office-c", "office");
    expect((await office.query(api.marketingAdCampaigns.detail, { companyId: s.companyId, campaignId: id })).canEdit).toBe(false);
    await expect(office.mutation(api.marketingAdCampaigns.unfollow, { companyId: s.companyId, campaignId: id })).rejects.toThrow();
    const other = await metaCompany(t, "owner-z", "Elsewhere");
    await expect(other.as.query(api.marketingAdCampaigns.detail, { companyId: other.companyId, campaignId: id })).rejects.toThrow();
  });

  it("starts over with another account: the old numbers stay the old account's, and a read that was under way is dropped", async () => {
    const s = await metaCompany(t);
    meta.state.accounts = [...meta.state.accounts, { account_id: "900000000000002", name: "Second", currency: "CAD", timezone_name: "America/Toronto", account_status: 1 }];
    await connectMeta(s, "reporting", SIM.account);
    const [connection] = await t.run((ctx) => ctx.db.query("marketingConnections").collect());
    await s.as.mutation(api.marketingMeta.chooseAccount, { companyId: s.companyId, accountId: "900000000000002" });
    await t.mutation(internal.marketingAdCampaigns.syncDone, { connectionId: connection._id, accountId: SIM.account, problem: null, lost: false, proven: true });
    expect((await t.run((ctx) => ctx.db.get(connection._id)))!.provenAt).toBeUndefined();
    expect((await s.as.query(api.marketingAdCampaigns.list, { companyId: s.companyId })).campaigns).toEqual([]);
    expect((await t.run((ctx) => ctx.db.query("marketingExternalCampaigns").collect())).length).toBe(3);
  });
});

describe("from spend to money", () => {
  /** $300, 20 inquiries, 5 confirmed bookings, 3 first-time paying customers and $900 collected. */
  async function cohort() {
    const s = await metaCompany(t);
    await withForm(s, meta);
    meta.state.scopes = ["ads_read"];
    await connectMeta(s, "reporting", SIM.account);
    const campaignId = await follow(s, SIM.homeCampaign, "meta_lead_form");
    await t.run(async (ctx) => {
      const rows = (await ctx.db.query("marketingResults").collect()).filter((r) => r.campaignId === campaignId).sort((a, b) => a.day.localeCompare(b.day));
      for (const [i, row] of rows.entries()) if (i < 10) await ctx.db.patch(row._id, { spendCents: 3000, impressions: 1000, clicks: 20 });
        else await ctx.db.delete(row._id);
    });
    const ids = Array.from({ length: 20 }, (_, i) => `4444444444441${String(i + 10)}`);
    for (const [i, id] of ids.entries()) meta.add({ id, answers: person(100 + i), ticked: ["text_ok"], at: NOW - HOUR });
    await post(t, notice(...ids.map((id) => ({ id }))));
    await settle(t);
    const paid = [];
    for (const [i, id] of ids.slice(0, 5).entries()) paid.push(await booked(s, id, i < 3 ? { paidCents: 30_000, completed: true } : {}));
    return { s, campaignId, ids, paid };
  }

  it("gives $15 a lead, 25% booked, $60 a booking, $100 a new customer and 3.0× collected, and keeps them after duplicates", async () => {
    const { s, campaignId, ids, paid } = await cohort();
    const check = async () => {
      const d = await detail(s, campaignId);
      expect(d.outcomes).toMatchObject({ inquiries: 20, asked: 20, booked: 5, completed: 3, newCustomers: 3, collectedCents: 90_000 });
      expect([figure(d, "cplCents"), figure(d, "bookingRate"), figure(d, "costPerBookingCents"), figure(d, "cacCents"), figure(d, "roas")]).toEqual([1500, 0.25, 6000, 10_000, 3]);
      expect([figure(d, "ctr"), figure(d, "cpcCents")]).toEqual([0.02, 150]);
      return d;
    };
    const d = await check();
    expect(d.people.filter((p) => p.collectedCents > 0)).toHaveLength(3);
    expect(d.figures.every((f) => f.means.length > 10)).toBe(true);
    // The same notices again, the file, and another read of the same days.
    await post(t, notice(...ids.map((id) => ({ id }))));
    await settle(t);
    await check();
    // A refund comes out of what was collected. A customer refunded in full hasn't paid.
    await t.run((ctx) => ctx.db.patch(paid[0]!, { refundedCents: 15_000 }));
    expect(figure(await detail(s, campaignId), "roas")).toBe(2.5);
    expect(figure(await detail(s, campaignId), "cacCents")).toBe(10_000);
    await t.run((ctx) => ctx.db.patch(paid[0]!, { refundedCents: 30_000 }));
    const after = await detail(s, campaignId);
    expect([after.outcomes.newCustomers, after.outcomes.collectedCents, after.outcomes.refundedCents, figure(after, "cacCents"), figure(after, "roas")]).toEqual([2, 60_000, 30_000, 15_000, 2]);
  });

  it("doesn't call a request a booking, a cancelled visit a booking, or a returning customer a new one", async () => {
    const { s, campaignId, ids } = await cohort();
    await booked(s, ids[5], { status: "requested" });
    await booked(s, ids[6], { status: "cancelled" });
    await booked(s, ids[7], { paidCents: 10_000, completed: true, earlierPayment: true });
    const d = await detail(s, campaignId);
    expect(d.outcomes).toMatchObject({ booked: 6, cancelled: 1, requested: 1, newCustomers: 3, payingCustomers: 4, collectedCents: 100_000 });
  });

  it("leaves a figure out, with why, instead of showing zero or mixing currencies", () => {
    const nobody = outcomesOf([]);
    const none = economics({ spendCents: null, impressions: null, linkClicks: null, currency: null, platformLeads: null }, nobody);
    expect([none.cplCents, none.roas, none.bookingRate]).toEqual([null, null, null]);
    expect(none.why).toMatchObject({ cplCents: "No spend has been reported.", bookingRate: "Nobody has asked yet." });
    const one = outcomesOf([{ kind: "inquiry", recordId: "a", at: 0, name: "A", customerId: "c", qualified: true, requested: false, walkthrough: false, bookings: [{ key: "job:1", status: "completed", at: 0 }], responseMinutes: 5, collectedCents: 10_000, refundedCents: 0, firstTime: true, payments: [{ id: "p", amountCents: 10_000, refundedCents: 0, at: 0 }], opportunityId: null }]);
    const canada = economics({ spendCents: 5000, impressions: 10, linkClicks: 1, currency: "CAD", platformLeads: 1 }, one);
    expect(canada.cplCents).toBe(5000);
    expect(canada.roas).toBeNull();
    expect(canada.why.roas).toMatch(/CAD.*USD.*aren't mixed/);
  });

  it("says what to look at, with the evidence, and changes nothing", async () => {
    const { s, campaignId } = await cohort();
    const d = await detail(s, campaignId);
    expect(d.signals.map((x) => x.key)).toContain("slow_reply");
    expect(d.signals.find((x) => x.key === "slow_reply")!.says).toMatch(/20 of 20 people haven't had a reply/);
    expect(meta.writes().filter((c) => !c.path.endsWith("/subscribed_apps"))).toEqual([]);
  });
});
