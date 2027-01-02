/**
 * @vitest-environment edge-runtime
 *
 * A company's own account stops accepting Selestial: HighLevel or Quo, which its agents text through, or Square, which
 * its customers pay through. The provider breaker leaves these alone, so staff and the Owner must see them here, for
 * that company only, and the problem must close by itself once the Owner has fixed it.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { company, start, type T } from "../tests/harness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, install } from "../tests/highlevelHarness";
import { flush, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const check = (t: T) => t.mutation(internal.operations.runCheck, { check: "company_accounts" });
const open = (t: T) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.check === "company_accounts" && !row.resolvedAt));

describe("HighLevel ends a company's access", () => {
  let undo: () => void;
  let env: Awaited<ReturnType<typeof highLevelEnv>>;
  beforeEach(async () => {
    undo = dispatchTestEnv();
    env = await highLevelEnv();
  });
  afterEach(() => {
    env.undo();
    undo();
  });

  it("raises one incident and one card with the way back, and both close once the Owner reconnects", async () => {
    const s = await qualitySetup();
    const hl = fakeHighLevel();
    await connectAndActivate(s);
    await check(s.t);
    expect(await open(s.t)).toEqual([]);

    hl.refuse = true;
    await s.as.mutation(api.highlevel.recheck, { companyId: s.companyId });
    await flush(s.t);
    await check(s.t);
    await check(s.t);
    const during = await open(s.t);
    expect(during).toHaveLength(1);
    expect(during[0]).toMatchObject({ kind: "company_account_stopped", provider: "highlevel", state: "waiting_owner", companyId: s.companyId });
    const { open: cards } = await s.as.query(api.operations.issues, { companyId: s.companyId });
    expect(cards.map((row) => [row.title, row.action])).toEqual([["HighLevel needs reconnecting", { kind: "link", label: "Reconnect HighLevel", href: "/app/settings/connected-apps/highlevel" }]]);

    hl.refuse = false;
    await install(s, "another-code");
    await check(s.t);
    expect(await open(s.t)).toEqual([]);
  });
});

describe("Quo and Square", () => {
  async function owned(t: T, name: string) {
    const made = await company(t, `owner-${name}`, `${name} Cleaning`);
    const memberId = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", made.companyId)).first())!._id);
    return { ...made, memberId };
  }
  const quo = (t: T, companyId: Id<"companies">, memberId: Id<"members">, patch: object) =>
    t.run((ctx) => ctx.db.insert("quoConnections", { companyId, status: "ready", keyHint: "abcd", keySetAt: 1, keySetBy: memberId, available: [], selected: [], useForNew: false, registration: { status: "unknown" }, agents: [], errors: [], updatedAt: 1, ...patch }));

  it("a refused Quo key is an incident; one the Owner disconnected, a passing outage and a working one are not", async () => {
    const t = start();
    const at = Date.now();
    const refused = await owned(t, "Alpha");
    const left = await owned(t, "Beta");
    const slow = await owned(t, "Gamma");
    const fine = await owned(t, "Delta");
    const id = await quo(t, refused.companyId, refused.memberId, { status: "disconnected", problem: { kind: "key_rejected", words: "Quo no longer accepts this key.", at } });
    await quo(t, left.companyId, left.memberId, { status: "disconnected", disconnectedAt: at, problem: { kind: "key_rejected", words: "Quo no longer accepts this key.", at } });
    await quo(t, slow.companyId, slow.memberId, { status: "degraded", problem: { kind: "outage", words: "Quo didn't answer.", at } });
    await quo(t, fine.companyId, fine.memberId, {});
    await check(t);
    expect((await open(t)).map((row) => [row.companyId, row.provider])).toEqual([[refused.companyId, "quo"]]);
    expect((await refused.as.query(api.operations.issues, { companyId: refused.companyId })).open[0]).toMatchObject({ title: "Quo no longer accepts your key" });
    expect((await fine.as.query(api.operations.issues, { companyId: fine.companyId })).open).toEqual([]);

    await t.run((ctx) => ctx.db.patch(id, { status: "ready", problem: undefined }));
    await check(t);
    expect(await open(t)).toEqual([]);
  });

  it("Square that needs reconnecting is high: customers can't pay", async () => {
    const t = start();
    const a = await owned(t, "Alpha");
    const id = await t.run((ctx) => ctx.db.insert("squareConnections", { companyId: a.companyId, environment: "sandbox", status: "needs_reconnect", merchantId: "M1", sealedAccessToken: "x", sealedRefreshToken: "x", accessExpiresAt: 0, tokenVersion: 1, scopes: [], problem: "Square ended the authorization.", connectedBy: a.memberId, confirmedAt: 1, createdAt: 1, updatedAt: Date.now() }));
    await check(t);
    expect(await open(t)).toMatchObject([{ provider: "square", severity: "high", companyId: a.companyId }]);
    await t.run((ctx) => ctx.db.patch(id, { status: "ready" }));
    await check(t);
    expect(await open(t)).toEqual([]);
  });
});
