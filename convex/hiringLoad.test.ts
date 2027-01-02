/** The hiring run's helper (convex/hiringLoad.ts): only on a closed sandbox, only for companies it made up, and it leaves nothing. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { company, refusal, start } from "../tests/harness";
import { sandboxForEachTest } from "../tests/sandboxSampleHarness";
import { buildSearch, FITS, hiringCompany, screened } from "../tests/screeningHarness";
import { api, internal } from "./_generated/api";
import { hiringLoadRefusals } from "./hiringLoad";
import { NOT_FOUND } from "./lib/errors";
import schema from "./schema";

const CLOSED = { EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock" };
const closed = () => { for (const [name, value] of Object.entries(CLOSED)) vi.stubEnv(name, value); };
afterEach(() => vi.unstubAllEnvs());

describe("on the sandbox", () => {
  sandboxForEachTest();

  it("goes ahead only while nothing can leave", () => {
    expect(hiringLoadRefusals({ ...CLOSED })).toEqual([]);
    for (const open of [{ SANDBOX_LIVE_AI: "on" }, { TEST_RECIPIENTS: "someone@selestial.io" }, { SANDBOX_ALLOWED_HOSTS: "api.resend.com" }, { EMAIL_PROVIDER: "resend" }, { MESSAGING_PROVIDER: "telnyx" }]) expect(hiringLoadRefusals({ ...CLOSED, ...open }), JSON.stringify(open)).toHaveLength(1);
  });

  it("lets in nobody whose address could be real, and touches no company it didn't make up", async () => {
    closed();
    const t = start();
    const real = await t.run((ctx) => ctx.db.insert("companies", { name: "Alpha Cleaning", timezone: "America/Chicago", pausedAgents: [], createdBy: "user_1", createdAt: 1 }));
    expect(await refusal(t.mutation(internal.hiringLoad.admit, { email: "someone@selestial.io" }))).toContain("made-up people");
    const manager = { subject: "hiring-load:m", issuer: "https://hiring-load.invalid", email: "m@hiring-load.invalid", name: "M" };
    expect(await refusal(t.mutation(internal.hiringLoad.equip, { companyId: real, handle: "alpha", manager }))).toBe(NOT_FOUND);
    expect(await refusal(t.query(internal.hiringLoad.facts, { companyId: real, table: "applications", cursor: null }))).toBe(NOT_FOUND);
    expect(await refusal(t.mutation(internal.hiringLoad.tidy, { companyId: real, from: 0 }))).toBe(NOT_FOUND);
    expect(await t.run((ctx) => ctx.db.get(real))).not.toBeNull();
  });

  it("puts the earlier applicants it makes in the list people search, so a fast list is a list with people in it", async () => {
    closed();
    vi.stubEnv("RECRUITER_SCREENING", "on");
    const s = await hiringCompany(start(), { subject: "owner-s" });
    await screened(s);
    await buildSearch(s);
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { createdBy: "hiring-load:x" }));
    await s.t.mutation(internal.hiringLoad.earlier, { companyId: s.companyId, needId: s.needId, from: 0, people: [{ name: "Earlier 0", answers: { ...FITS, jobsPerWeek: 4 } }, { name: "Earlier 1", answers: { ...FITS, jobsPerWeek: 1 } }] });
    const count = (filter: { open: boolean; jobsMin?: number }) => s.as.query(api.applicantSearch.count, { companyId: s.companyId, filter });
    expect(await count({ open: true })).toMatchObject({ matched: 2, looked: 2 });
    expect(await count({ open: true, jobsMin: 3 })).toMatchObject({ matched: 1, looked: 2 });
  });

  it("takes away everything it made, and only that", async () => {
    closed();
    const t = start();
    const [real, made] = await t.run(async (ctx) => {
      const row = (createdBy: string) => ({ name: createdBy, timezone: "America/Chicago", pausedAgents: [], createdBy, createdAt: 1 });
      const ids = [await ctx.db.insert("companies", row("user_1")), await ctx.db.insert("companies", row("hiring-load:x"))];
      for (const companyId of ids) for (let n = 0; n < 450; n += 1) await ctx.db.insert("applicants", { companyId, name: `Person ${n}`, createdAt: n });
      return ids;
    });
    await t.mutation(internal.hiringLoad.admit, { email: "x@hiring-load.invalid" });
    let from = 0;
    for (let step = 0; step < 10; step += 1) {
      const got: { from: number; done: boolean } = await t.mutation(internal.hiringLoad.tidy, { companyId: made, from });
      from = got.from;
      if (got.done) break;
    }
    expect(await t.mutation(internal.hiringLoad.tidyPeople, {})).toBe(1);
    const left = await t.run(async (ctx) => {
      const out: Record<string, number> = {};
      for (const table of Object.keys(schema.tables)) { const rows = await ctx.db.query(table as "jobs").collect(); if (rows.length) out[table] = rows.length; }
      return out;
    });
    expect(left).toEqual({ companies: 1, applicants: 450 });
    expect(await t.run((ctx) => ctx.db.get(real))).not.toBeNull();
  });
});

it("doesn't exist anywhere else", async () => {
  closed();
  const t = start();
  await company(t, "owner-a", "Alpha Cleaning");
  for (const call of [t.query(internal.hiringLoad.target, {}), t.query(internal.hiringLoad.left, {}), t.mutation(internal.hiringLoad.admit, { email: "x@hiring-load.invalid" }), t.mutation(internal.hiringLoad.tidyPeople, {})]) expect(await refusal(call)).toBe(NOT_FOUND);
});
