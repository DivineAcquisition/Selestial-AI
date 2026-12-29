/**
 * @vitest-environment edge-runtime
 *
 * The times a quote offers, at a company whose larger team is fully booked. Looking for one reads two weeks: asked again for
 * each time, it read more than Convex allows in one call, and the customer's quote and the lead's own page wouldn't open.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AREA, dispatchPlace, NOW, start } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT, quoteLink } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { checkCapacity, crewBetween } from "./lib/sales/capacity";

let undo = () => {};
beforeEach(() => {
  undo = agentTestEnv();
});
afterEach(() => undo());

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type S = Awaited<ReturnType<typeof agentSetup>>;

/** A quote the customer has, at a company with this many cleaners, each on two visits a day for the next 17 days. */
async function booked(cleaners: number) {
  const s = await agentSetup({ autonomous: true, t: start(true) });
  await s.text(PROSPECT.phone, `Hi, a house cleaning please: 3 bedrooms and 2 bathrooms, in ${AREA}.`);
  await flush(s.t);
  return { s, token: quoteLink(PROSPECT.phone), fill: () => fill(s, cleaners) };
}
async function fill(s: S, cleaners: number) {
  const team = await s.t.run(async (ctx) => {
    const lena = (await ctx.db.query("cleaners").collect()).find((row) => row.companyId === s.companyId)!;
    const windows = (await ctx.db.query("availabilityWindows").collect()).filter((row) => row.cleanerId === lena._id);
    const needs = (await ctx.db.query("workerRequirements").collect()).filter((row) => row.cleanerId === lena._id);
    for (const row of windows) await ctx.db.delete(row._id);
    const ids: Id<"cleaners">[] = [lena._id];
    for (let i = 1; i < cleaners; i += 1) {
      const { _id, _creationTime, ...rest } = lena;
      void [_id, _creationTime];
      const id = await ctx.db.insert("cleaners", { ...rest, name: `Cleaner ${i}`, email: undefined, phone: undefined });
      ids.push(id);
      for (const { _id: a, _creationTime: b, ...need } of needs) {
        void [a, b];
        await ctx.db.insert("workerRequirements", { ...need, cleanerId: id });
      }
    }
    for (const id of ids) for (let weekday = 0; weekday < 7; weekday += 1) await ctx.db.insert("availabilityWindows", { companyId: s.companyId, cleanerId: id, weekday, startMinute: 7 * 60, endMinute: 20 * 60 });
    return ids;
  });
  const place = await dispatchPlace(s.as, s.companyId);
  for (let day = -1; day < 16; day += 1) {
    await s.t.run(async (ctx) => {
      const midnight = NOW - (NOW % DAY) + day * DAY;
      for (const cleanerId of team) for (const from of [12, 18]) {
        const [startsAt, endsAt] = [midnight + from * HOUR, midnight + (from + 6) * HOUR + 2 * HOUR];
        const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, ...place, serviceType: "standard", scope: "As booked", requiredSkills: [], requiredCrew: 1, startsAt, endsAt, status: "scheduled", createdAt: NOW });
        await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId, status: "accepted", scope: "x", payCents: 5000, offeredAt: NOW, respondBy: NOW + HOUR, respondedAt: NOW, jobStartsAt: startsAt });
      }
    });
  }
}

describe("a larger team, fully booked for two weeks", () => {
  it("still opens the customer's quote and the lead's page, and says no time is open", async () => {
    const { s, token, fill } = await booked(30);
    expect((await s.t.query(api.quotePage.view, { token }))!.times.length).toBeGreaterThan(0);
    await fill();
    expect((await s.t.query(api.quotePage.view, { token }))!.times).toEqual([]);
    const [lead] = await s.opportunities();
    await s.t.run((ctx) => ctx.db.patch(lead!.quoteId!, { status: "accepted", acceptance: { name: "Dana Reed", at: NOW } }));
    const page = await s.opportunity(lead!._id);
    expect(JSON.stringify(page)).toContain("No time in the next two weeks is open for this visit");
  }, 60_000);

  it("answers each time as it does when asked for that one alone", async () => {
    const s = await agentSetup({ autonomous: true, cleaners: 3 });
    const place = await dispatchPlace(s.as, s.companyId);
    const team = (await s.t.run((ctx) => ctx.db.query("cleaners").collect())).map((row) => row._id);
    // A busy fortnight of every kind the check reads, the same each run.
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    await s.t.run(async (ctx) => {
      for (const cleanerId of team) for (let weekday = 0; weekday < 7; weekday += 1) await ctx.db.insert("availabilityWindows", { companyId: s.companyId, cleanerId, weekday, startMinute: 7 * 60, endMinute: 20 * 60 });
      for (let i = 0; i < 40; i += 1) {
        const startsAt = NOW + next(15 * 24) * HOUR;
        const endsAt = startsAt + (2 + next(5)) * HOUR;
        const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, ...place, serviceType: "standard", scope: "As booked", requiredSkills: [], requiredCrew: 1 + next(2), startsAt, endsAt, status: (["scheduled", "scheduled", "scheduled", "cancelled"] as const)[next(4)]!, createdAt: NOW });
        if (next(3)) await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: team[next(3)]!, status: (["accepted", "offered", "declined"] as const)[next(3)]!, scope: "x", payCents: 5000, offeredAt: NOW, respondBy: NOW + HOUR, jobStartsAt: startsAt });
      }
      for (let i = 0; i < 4; i += 1) {
        const startsAt = NOW + next(14 * 24) * HOUR;
        await ctx.db.insert("timeOff", { companyId: s.companyId, cleanerId: team[next(3)]!, startsAt, endsAt: startsAt + (4 + next(30)) * HOUR, createdAt: NOW });
      }
    });
    const seen = new Set<string>();
    await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId))!;
      const whole = await crewBetween(ctx, company, NOW, NOW + 14 * DAY);
      for (let hour = 1; hour < 14 * 24; hour += 3) {
        const span = { startsAt: NOW + hour * HOUR, endsAt: NOW + (hour + 3) * HOUR };
        for (const at of [undefined, { postalCode: AREA, skills: [] }, { postalCode: AREA, skills: [], byPerson: true }]) {
          const { calendarBusy, calendarNote, ...alone } = await checkCapacity(ctx, company, span, 1, undefined, at);
          void [calendarBusy, calendarNote];
          expect(whole.at(span, 1, at)).toEqual(alone);
          seen.add(alone.close ? "close" : alone.state);
        }
      }
    });
    expect([...seen].sort()).toEqual(["close", "fits", "full", "tight"]);
  }, 60_000);
});
