/**
 * @vitest-environment edge-runtime
 *
 * Creating a public workspace (convex/companies.ts create): the server requires a confirmed email and the Owner's
 * affirmative agreement to the Terms in force, records both with the company in one transaction, makes exactly one
 * company, Owner membership, setup record and acceptance per setup key however often it is sent, and throttles
 * creation per person while leaving a legitimate few-companies path open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, person, refusal, start, TERMS, type T } from "../tests/harness";
import { api } from "./_generated/api";
import { COMPANIES_PER_DAY, TERMS_NEEDED_WORDS, TOO_MANY_WORDS, UNVERIFIED_WORDS } from "./companies";

const DAY = 24 * 60 * 60 * 1000;
const base = { name: "Alpha Cleaning", timezone: "America/Chicago" };

const stored = (t: T) =>
  t.run(async (ctx) => ({
    companies: await ctx.db.query("companies").collect(),
    members: await ctx.db.query("members").collect(),
    setups: await ctx.db.query("companySetups").collect(),
    acceptances: await ctx.db.query("agreementAcceptances").collect(),
  }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("creating a workspace", () => {
  it("refuses a person whose email is not confirmed, and makes nothing", async () => {
    const t = start();
    const unverified = t.withIdentity(person("owner-u", { emailVerified: false }));
    expect(await refusal(unverified.mutation(api.companies.create, { ...base, acceptTerms: TERMS, setupKey: "setup-key-0001" }))).toBe(UNVERIFIED_WORDS);
    expect((await stored(t)).companies).toEqual([]);
  });

  it("refuses without an affirmative agreement to the Terms (an older tab that sends none), and makes nothing", async () => {
    const t = start();
    const owner = t.withIdentity(person("owner-a"));
    expect(await refusal(owner.mutation(api.companies.create, { ...base, setupKey: "setup-key-0001" }))).toBe(TERMS_NEEDED_WORDS);
    expect(await refusal(owner.mutation(api.companies.create, { ...base, acceptTerms: "terms-2020-01-01" }))).toBe("That is not the current version.");
    const after = await stored(t);
    expect(after.companies).toEqual([]);
    expect(after.acceptances).toEqual([]);
  });

  it("records the exact Terms version and who agreed, with the company, its Owner and its setup", async () => {
    const t = start();
    const owner = t.withIdentity(person("owner-a"));
    const companyId = await owner.mutation(api.companies.create, { ...base, acceptTerms: TERMS, setupKey: "setup-key-0001" });
    const after = await stored(t);
    expect(after.members).toMatchObject([{ companyId, userId: "owner-a", role: "owner", status: "active" }]);
    expect(after.acceptances).toMatchObject([{ companyId, documentId: TERMS, kind: "terms", acceptedBy: { memberId: after.members[0]._id, userId: "owner-a" } }]);
    expect(after.setups).toMatchObject([{ companyId, status: "in_progress" }]);
  });

  it("makes one company, one Owner, one setup and one acceptance for a double click, a retry or a second tab with the same key", async () => {
    const t = start();
    const owner = t.withIdentity(person("owner-a"));
    const results = await Promise.all([1, 2, 3].map(() => owner.mutation(api.companies.create, { ...base, acceptTerms: TERMS, setupKey: "setup-key-0001" })));
    expect(new Set(results).size).toBe(1);
    const after = await stored(t);
    expect([after.companies.length, after.members.length, after.setups.length, after.acceptances.length]).toEqual([1, 1, 1, 1]);
  });

  it(`lets one person create up to ${COMPANIES_PER_DAY} companies a day, answers retries beyond that, and opens again the next day`, async () => {
    const t = start();
    const owner = t.withIdentity(person("owner-a"));
    const ids = [];
    for (let i = 0; i < COMPANIES_PER_DAY; i += 1) ids.push(await owner.mutation(api.companies.create, { ...base, name: `Company ${i}`, acceptTerms: TERMS, setupKey: `setup-key-000${i}` }));
    expect(new Set(ids).size).toBe(COMPANIES_PER_DAY);
    expect(await refusal(owner.mutation(api.companies.create, { ...base, name: "One too many", acceptTerms: TERMS, setupKey: "setup-key-9999" }))).toBe(TOO_MANY_WORDS);
    // A retry of one already made is still answered with it.
    expect(await owner.mutation(api.companies.create, { ...base, acceptTerms: TERMS, setupKey: "setup-key-0002" })).toBe(ids[2]);
    // Someone else is not affected.
    await t.withIdentity(person("owner-b")).mutation(api.companies.create, { ...base, acceptTerms: TERMS, setupKey: "setup-key-0001" });
    vi.setSystemTime(NOW + DAY + 1);
    await owner.mutation(api.companies.create, { ...base, name: "Next day", acceptTerms: TERMS, setupKey: "setup-key-next" });
    expect((await stored(t)).companies).toHaveLength(COMPANIES_PER_DAY + 2);
  });
});
