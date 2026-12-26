/**
 * @vitest-environment edge-runtime
 *
 * The public calculator's numbers, carried to a proposal draft once, by someone signed in, and otherwise deleted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bidFor } from "../src/lib/resources/bid";
import { addMember, company, NOW, refusal, start } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";

const secret = "form-secret-for-tests-0123456789";
const key = "k".repeat(32);
const numbers = { people: 2, hours: 2, visits: 3, area: 8_000, pay: 2_400, payroll: 0, supplies: 15_200, other: 0, overhead: 10_000, margin: 30 };

describe("continuing a bid from the calculator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.PUBLIC_FORM_SECRET = secret;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.PUBLIC_FORM_SECRET;
  });

  async function setup(plan: "essentials" | "operate" = "operate") {
    const t = start();
    const owner = await company(t, "owner-h", "Hand Cleaning");
    billing.seed(owner.companyId, { plan, grant: 10 });
    await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
    const send = (patch: object = {}, k = key) => t.mutation(api.commercialHandoff.start, { secret, key: k, numbers: { ...numbers, ...patch }, visitorKey: "v" });
    return { t, ...owner, send };
  }

  it("shows the calculator's own price, adds the bid once, and keeps nothing afterwards", async () => {
    const { t, as, companyId, send } = await setup();
    expect(await send()).toEqual({ status: "started" });
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query("bidHandoffs").collect()))).not.toContain(key);
    const waiting = (await as.query(api.commercialHandoff.waiting, { companyId, key }))!;
    const page = bidFor({ people: "2", hours: "2", visits: "3", area: "8000", pay: "24", payroll: "0", supplies: "152", other: "0", overhead: "100", margin: "30" }).answer!;
    expect(waiting.covering!.priceCents).toBe(page.priceCents);
    const draftId = await as.mutation(api.commercialHandoff.claim, { companyId, key });
    const { bids } = await as.query(api.commercialBids.list, { companyId, draftId, siteKey: "s1" });
    expect(bids).toHaveLength(1);
    expect(bids[0]!.decision).toBeNull();
    expect(await refusal(as.mutation(api.commercialHandoff.claim, { companyId, key }))).toMatch(/already added/);
    expect(await t.run(async (ctx) => (await ctx.db.query("bidHandoffs").collect()).length)).toBe(0);
  });

  it("expires after a day, and is refused to Office users, Launch and strangers", async () => {
    const { t, as, companyId, send } = await setup();
    await send();
    const office = await addMember(t, as, companyId, "office-h", "office");
    expect(await refusal(office.query(api.commercialHandoff.waiting, { companyId, key }))).toBeTruthy();
    expect(await as.query(api.commercialHandoff.waiting, { companyId, key: "z".repeat(32) })).toBeNull();
    vi.setSystemTime(NOW + 25 * 3_600_000);
    expect(await as.query(api.commercialHandoff.waiting, { companyId, key })).toBeNull();
    await t.mutation(internal.commercialHandoff.sweep, {});
    expect(await t.run(async (ctx) => (await ctx.db.query("bidHandoffs").collect()).length)).toBe(0);
    const launch = await setup("essentials");
    await launch.send();
    expect(await launch.as.query(api.commercialHandoff.waiting, { companyId: launch.companyId, key })).toMatchObject({ allowed: false });
    expect(await refusal(launch.as.mutation(api.commercialHandoff.claim, { companyId: launch.companyId, key }))).toMatch(/Launch plan/);
  });

  it("takes only usable numbers, from Selestial's own site, a few at a time", async () => {
    const { t, send } = await setup();
    expect(await refusal(t.mutation(api.commercialHandoff.start, { secret: "wrong", key, numbers, visitorKey: "v" }))).toBeTruthy();
    expect(await send({ margin: 100 })).toEqual({ status: "invalid" });
    expect(await send({ people: 60, hours: 24, visits: 21 })).toEqual({ status: "invalid" });
    for (let i = 0; i < 10; i += 1) await send({}, `${i}`.padStart(32, "a"));
    expect(await send({}, "b".repeat(32))).toEqual({ status: "limited" });
  });
});
