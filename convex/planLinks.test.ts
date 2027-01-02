/**
 * R11 and part of R12: a client's own page for one plan (docs/recurring/06-client-page.md). Looked at by a mail program, sent
 * to somebody else, ended, out of date, for an address that isn't theirs any more, and asked to do more than it may.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, refusal } from "../tests/harness";
import { client, clientsPlan, effects, jobsOf, recurringEnv, salesPlan, settle, shop, type Shop } from "../tests/recurringHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());
const DAY = 86_400_000;
const ALL = { skip: true, move: true, pause: true, end: true, extra: true, money: true };

async function page(can: Partial<typeof ALL> = {}, source: "service" | "sales" = "service") {
  const s = await shop();
  const where = await client(s);
  const ref = source === "service" ? `service:${await clientsPlan(s, where)}` : `sales:${await salesPlan(s, where)}`;
  await settle(s.t);
  await s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control: "client_changes", on: true, reason: "Starting" });
  const { linkId } = await s.as.mutation(api.planLinks.make, { companyId: s.companyId, ref, can: { ...ALL, ...can }, days: 30 });
  const { url } = await s.as.mutation(api.planLinks.address, { companyId: s.companyId, linkId });
  const token = url.split("/c/plan/")[1]!;
  const view = async (at = token) => s.t.query(api.planLinks.view, { token: at });
  const open = async () => {
    const seen = await view();
    if (seen?.state !== "open") throw new Error("expected an open page");
    return seen;
  };
  let keys = 0;
  const ask = (what: Record<string, unknown>, key = `ask-key-${(keys += 1)}-0000`) => s.t.mutation(api.planLinks.ask, { token, ask: what, key } as never) as Promise<{ ok: boolean; why?: string; askId?: string }>;
  return { s, where, ref, linkId, url, token, view, open, ask };
}
const asks = (s: Shop) => s.t.run((ctx) => ctx.db.query("planAsks").collect());

describe.each(["service", "sales"] as const)("A client's page for a %s plan", (source) => {
  it("changes nothing by being opened, and says nothing private", async () => {
    const { s, url, open, view } = await page({}, source);
    const before = await effects(s);
    for (let i = 0; i < 10; i += 1) await view();
    expect(await effects(s)).toEqual(before);
    expect(await asks(s)).toEqual([]);
    const seen = await open();
    // Its address names nobody and no place, and what it shows has no crew, pay, note or other client.
    expect(decodeURIComponent(url)).not.toMatch(/dana|elm|whitfield|512|@/i);
    expect(JSON.stringify(seen)).not.toMatch(/cleaner|payCents|margin|privateNotes|scopeNote|token"/i);
    expect(seen.visits.length).toBeGreaterThan(0);
  });

  it("turns what is pressed into one request for a person, pressed twice or ten times", async () => {
    const { s, ref, open, ask } = await page({}, source);
    const visit = (await open()).visits.find((row) => row.mayAsk)!;
    const before = await effects(s);
    const key = "ask-key-same-0000";
    const answers = await Promise.all(Array.from({ length: 10 }, () => ask({ kind: "skip", jobId: visit.id }, key)));
    expect(answers.every((one) => one.ok)).toBe(true);
    expect(await asks(s)).toHaveLength(1);
    expect(await ask({ kind: "skip", jobId: visit.id })).toMatchObject({ ok: false, why: expect.stringContaining("already asked") });
    expect((await ask({ kind: "pause", from: "2027-03-20", until: "2027-04-10" })).ok).toBe(true);
    // Nothing moved: no visit, plan, bill or message.
    expect(await effects(s)).toEqual(before);
    const tasks = (await s.t.run((ctx) => ctx.db.query("tasks").collect())).filter((task) => task.key?.startsWith("plan-ask:"));
    expect(tasks).toHaveLength(2);
    expect((await s.as.query(api.planLinks.forPlan, { companyId: s.companyId, ref })).asks).toHaveLength(2);
  });
});

describe("What it refuses", () => {
  it("is closed once ended, once out of date, and for a made-up address, and says the same of each", async () => {
    const { s, linkId, token, view, ask } = await page();
    expect(await view(`${token.slice(0, -4)}aaaa`)).toBeNull();
    await s.as.mutation(api.planLinks.end, { companyId: s.companyId, linkId });
    expect(await view()).toMatchObject({ state: "closed", why: "ended" });
    expect(JSON.stringify(await view())).not.toMatch(/Dana|Elm/);
    expect(await ask({ kind: "extra", words: "Windows please" })).toMatchObject({ ok: false });
    const other = await page();
    vi.setSystemTime(Date.now() + 31 * DAY);
    expect(await other.view()).toMatchObject({ state: "closed", why: "expired" });
    expect(await other.ask({ kind: "extra", words: "Windows please" })).toMatchObject({ ok: false });
  });

  it("closes when the plan moved to another address, the client was archived, or the company is suspended", async () => {
    const one = await page();
    const elsewhere = await client(one.s, "Ravi Patel", "90 Oak Ave");
    await one.s.t.run((ctx) => ctx.db.patch(one.linkId, { propertyId: elsewhere.propertyId }));
    expect(await one.view()).toMatchObject({ state: "closed" });
    const two = await page();
    await two.s.t.run((ctx) => ctx.db.patch(two.where.customerId, { status: "archived" }));
    expect(await two.view()).toMatchObject({ state: "closed" });
    const three = await page();
    await three.s.t.run((ctx) => ctx.db.patch(three.s.companyId, { suspendedAt: Date.now() }));
    expect(await three.view()).toBeNull();
  });

  it("only takes what the company allowed, for this client's own visits, with a day's notice", async () => {
    const { s, ask, open } = await page({ end: false, move: false });
    const other = await client(s, "Ravi Patel", "90 Oak Ave");
    const theirs = (await jobsOf(s, `service:${await clientsPlan(s, other, { startsOn: "2027-03-10" })}`))[0]!;
    const [first, second] = (await open()).visits;
    expect(await ask({ kind: "end", from: "2027-04-01", words: "Moving" })).toMatchObject({ ok: false });
    expect(await ask({ kind: "move", jobId: second!.id, day: "2027-03-12" })).toMatchObject({ ok: false });
    expect(await ask({ kind: "skip", jobId: theirs._id })).toMatchObject({ ok: false, why: expect.stringContaining("isn't on your schedule") });
    vi.setSystemTime(first!.startsAt - 3 * 3_600_000);
    expect(await ask({ kind: "skip", jobId: first!.id })).toMatchObject({ ok: false, why: expect.stringContaining("less than a day") });
    expect(await ask({ kind: "pause", from: "2020-01-01" })).toMatchObject({ ok: false });
    expect(await ask({ kind: "pause", from: "2027-03-20", until: "2027-03-19" })).toMatchObject({ ok: false });
    expect(await ask({ kind: "resume" })).toMatchObject({ ok: false });
    expect(await asks(s)).toEqual([]);
  });

  it("stops taking requests when the Owner switches them off, and after a dozen in a day", async () => {
    const { s, open, ask } = await page();
    let taken = 0;
    for (let i = 0; i < 16; i += 1) {
      const answer = await ask({ kind: "extra", words: `Number ${i}` });
      if (answer.ok) taken += 1;
      for (const row of await asks(s)) if (row.state === "waiting") await s.as.mutation(api.planLinks.answer, { companyId: s.companyId, askId: row._id, done: true });
    }
    expect(taken).toBe(12);
    await s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control: "client_changes", on: false, reason: "Too many" });
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect((await open()).can).toMatchObject({ skip: false, pause: false });
    expect(await ask({ kind: "extra", words: "One more" })).toMatchObject({ ok: false });
  });

  it("shows bills only when the Owner said so, and lets only the Owner say so", async () => {
    const { s, ref, open } = await page({ money: false });
    expect((await open()).bills).toBeNull();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    expect(await refusal(manager.mutation(api.planLinks.make, { companyId: s.companyId, ref, can: ALL, days: 30 }))).toMatch(/Only the Owner/);
    expect(await refusal(office.mutation(api.planLinks.make, { companyId: s.companyId, ref, can: { ...ALL, money: false }, days: 30 }))).toBeTruthy();
    expect(await refusal(s.as.mutation(api.planLinks.make, { companyId: s.companyId, ref, can: ALL, days: 9_999 }))).toBeTruthy();
  });

  it("belongs to one company: another can't see, end, answer or make it", async () => {
    const { s, ref, linkId, ask } = await page();
    await ask({ kind: "extra", words: "Windows please" });
    const askId = (await asks(s))[0]!._id;
    const beta = await company(s.t, "owner-b", "Beta Cleaning");
    const theirs = { companyId: beta.companyId };
    expect(await refusal(beta.as.mutation(api.planLinks.address, { ...theirs, linkId }))).toBe("Not found.");
    expect(await refusal(beta.as.mutation(api.planLinks.end, { ...theirs, linkId }))).toBe("Not found.");
    expect(await refusal(beta.as.mutation(api.planLinks.answer, { ...theirs, askId, done: true }))).toBe("Not found.");
    expect(await refusal(beta.as.mutation(api.planLinks.make, { ...theirs, ref, can: ALL, days: 30 }))).toBe("Not found.");
    expect((await beta.as.query(api.planLinks.forPlan, { ...theirs, ref })).asks).toEqual([]);
  });

  it("is closed and holds nothing of theirs once the client is erased", async () => {
    const { s, where, linkId, view, ask } = await page();
    await ask({ kind: "extra", words: "My gate code is 4411" });
    await s.as.mutation(api.recurring.prepare, { companyId: s.companyId });
    await settle(s.t);
    const { eraseCustomerRecords } = await import("./lib/trust/erase");
    await s.t.run(async (ctx) => {
      const [customer, row, member] = [(await ctx.db.get(where.customerId))!, (await ctx.db.get(s.companyId))!, (await ctx.db.query("members").collect())[0]!];
      await eraseCustomerRecords({ ...ctx, companyId: row._id, company: row, member, role: "owner", actor: { kind: "member", memberId: member._id } } as never, customer);
    });
    const left = await s.t.run(async (ctx) => JSON.stringify([await ctx.db.query("recurringPlanIndex").collect(), await ctx.db.query("planAsks").collect(), await ctx.db.query("recurringDrafts").collect()]));
    expect(left).not.toMatch(/Dana|Elm|4411/);
    expect((await s.t.run((ctx) => ctx.db.get(linkId as Id<"planLinks">)))!.revoked).toBeTruthy();
    expect(await view()).toMatchObject({ state: "closed" });
  });
});
