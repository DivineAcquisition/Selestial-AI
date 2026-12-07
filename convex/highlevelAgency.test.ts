/**
 * @vitest-environment edge-runtime
 *
 * HighLevel installs made by an agency, or on several sub-accounts at once (convex/highlevel.ts agencyInstall). HighLevel
 * then gives a Company token and the sub-accounts it covers; each company connects the one sub-account its Owner chooses.
 * Against the real backend (convex-test) with a fake HighLevel (tests/highlevelHarness.ts): nothing reaches HighLevel.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { addMember, company } from "../tests/harness";
import { fakeHighLevel, highLevelEnv, install, signed } from "../tests/highlevelHarness";
import { flush, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";

let undoDispatch: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;

beforeEach(async () => {
  undoDispatch = dispatchTestEnv();
  env = await highLevelEnv();
});
afterEach(() => {
  env.undo();
  undoDispatch();
});

type Setup = Awaited<ReturnType<typeof qualitySetup>>;
const connections = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelConnections").collect());
const credentials = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelCredentials").collect());
const agencies = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelAgencies").collect());
const choices = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelLocationChoices").collect());
const fromMarketplace = async (s: Setup, query: string) => {
  const back = await s.t.fetch(`/oauth/highlevel/callback?${query}`, { method: "GET" });
  await flush(s.t);
  return back.headers.get("location") ?? "";
};
const claimIn = (to: string) => new URL(to, "https://app.test").searchParams.get("claim")!;

async function secondCompany(s: Setup) {
  const other = await company(s.t, "owner-2", "Bright Homes");
  await s.t.run(async (ctx) => ctx.db.patch(other.companyId, { plan: "expand" }));
  return other;
}

describe("Installs made by an agency", () => {
  it("connects the one free sub-account at once, with a token made for it alone; nothing raw is stored", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    const { back } = await install(s, "agency-code");
    expect(back.headers.get("location")).toContain("highlevel=installed");
    const [connection] = await connections(s);
    expect(connection).toMatchObject({ companyId: s.companyId, locationId: "LOC1", locationName: "Sparkle Cleaning", status: "connected" });
    expect(connection.scopes).toContain("oauth.write");
    // The check opened the sub-account with a token made for it from the agency's.
    expect(fake.minted).toEqual(["LOC1"]);
    const [credential] = await credentials(s);
    expect(credential).toMatchObject({ agencyId: "AGENCY1", sealedRefresh: "" });
    expect(credential.sealedAccess).not.toContain("access-");
    const [agency] = await agencies(s);
    expect(agency.agencyId).toBe("AGENCY1");
    expect(JSON.stringify(agency)).not.toMatch(/access-|refresh-/);
    expect(await choices(s)).toEqual([]);
  });

  it("several sub-accounts: the Owner chooses theirs by name; a manager can't", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    fake.agencyLocations = ["LOC1", "LOC2"];
    fake.agencyNames.LOC2 = "Sparkle Dallas";
    const { back } = await install(s, "agency-code");
    const to = back.headers.get("location")!;
    expect(to).toContain("highlevel=choose&claim=");
    expect(await connections(s)).toEqual([]);
    const claim = claimIn(to);
    expect(await s.as.query(api.highlevel.locationChoices, { companyId: s.companyId, claim })).toEqual({
      locations: [
        { id: "LOC1", name: "Sparkle Cleaning" },
        { id: "LOC2", name: "Sparkle Dallas" },
      ],
      forThisCompany: true,
      canChoose: true,
      alreadyConnected: false,
    });
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    await expect(manager.mutation(api.highlevel.chooseLocation, { companyId: s.companyId, claim, locationId: "LOC2" })).rejects.toThrow();
    expect(await s.as.mutation(api.highlevel.chooseLocation, { companyId: s.companyId, claim, locationId: "LOC9" })).toBe("failed");
    expect(await s.as.mutation(api.highlevel.chooseLocation, { companyId: s.companyId, claim, locationId: "LOC2" })).toBe("installed");
    await flush(s.t);
    const [connection] = await connections(s);
    expect(connection).toMatchObject({ locationId: "LOC2", locationName: "Sparkle Dallas", status: "connected" });
    expect(fake.minted).toEqual(["LOC2"]);
    // Started from this company: the choice is used up.
    expect(await choices(s)).toEqual([]);
    expect(await s.as.mutation(api.highlevel.chooseLocation, { companyId: s.companyId, claim, locationId: "LOC1" })).toBe("expired");
  });

  it("from the Marketplace, each company's Owner chooses its own sub-account; one agency token serves both", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    fake.agencyLocations = ["LOC1", "LOC2"];
    fake.listApproved = false; // HighLevel's answer lists none: the installed sub-accounts are read instead.
    const to = await fromMarketplace(s, "code=agency-code");
    expect(to).toContain("highlevel=choose&claim=");
    const claim = claimIn(to);
    expect(await s.as.mutation(api.highlevel.chooseLocation, { companyId: s.companyId, claim, locationId: "LOC1" })).toBe("installed");
    const other = await secondCompany(s);
    // The sub-account already taken is no longer offered.
    expect((await other.as.query(api.highlevel.locationChoices, { companyId: other.companyId, claim }))?.locations.map((l) => l.id)).toEqual(["LOC2"]);
    expect(await other.as.mutation(api.highlevel.chooseLocation, { companyId: other.companyId, claim, locationId: "LOC1" })).toBe("failed");
    expect(await other.as.mutation(api.highlevel.chooseLocation, { companyId: other.companyId, claim, locationId: "LOC2" })).toBe("installed");
    await flush(s.t);
    expect((await connections(s)).map((c) => [c.companyId, c.locationId, c.status])).toEqual([
      [s.companyId, "LOC1", "connected"],
      [other.companyId, "LOC2", "connected"],
    ]);
    expect(await agencies(s)).toHaveLength(1);
    expect(await choices(s)).toEqual([]);

    // Both sub-account tokens expire with the agency's: the agency's is refreshed once, as a Company token.
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("highlevelCredentials").collect()) await ctx.db.patch(row._id, { accessExpiresAt: Date.now() - 1 });
      for (const row of await ctx.db.query("highlevelAgencies").collect()) await ctx.db.patch(row._id, { accessExpiresAt: Date.now() - 1 });
    });
    for (const connection of await connections(s)) await s.t.action(internal.highlevel.check, { connectionId: connection._id });
    expect(fake.agencyRefreshes).toBe(1);
    // The two installs run as background jobs that can finish in either order; the two checks above run in turn.
    expect(fake.minted).toHaveLength(4);
    expect(fake.minted.slice(0, 2).sort()).toEqual(["LOC1", "LOC2"]);
    expect(fake.minted.slice(2)).toEqual(["LOC1", "LOC2"]);
    expect((await connections(s)).every((c) => c.status === "connected")).toBe(true);
  });

  it("reconnects the company's own sub-account; refuses one another company uses", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    fake.agencyLocations = ["LOC1", "LOC2"];
    const claim = claimIn(await fromMarketplace(s, "code=agency-code"));
    expect(await s.as.mutation(api.highlevel.chooseLocation, { companyId: s.companyId, claim, locationId: "LOC1" })).toBe("installed");
    // (Fake timers: the next install's check would otherwise wait on this one's token forever.)
    await flush(s.t);
    // Installing again from this company: its sub-account is among those covered, so it is reconnected.
    expect((await install(s, "agency-code")).back.headers.get("location")).toContain("highlevel=reconnected");
    // Another company, with LOC2 already taken too: nothing is free for it.
    const other = await secondCompany(s);
    const claim2 = claimIn(await fromMarketplace(s, "code=agency-code"));
    expect(await other.as.mutation(api.highlevel.chooseLocation, { companyId: other.companyId, claim: claim2, locationId: "LOC2" })).toBe("installed");
    expect(await fromMarketplace(s, "code=agency-code")).toContain("highlevel=agency_renewed");
  });

  it("an agency-level uninstall ends every sub-account connected through it and forgets the agency's token", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await install(s, "agency-code");
    const body = JSON.stringify({ type: "UNINSTALL", companyId: "AGENCY1", appId: "client", webhookId: "wh-agency" });
    const response = await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body));
    expect(response.status).toBe(200);
    await flush(s.t);
    const [connection] = await connections(s);
    expect(connection.status).toBe("reconnect_required");
    expect(await credentials(s)).toEqual([]);
    expect(await agencies(s)).toEqual([]);
  });

  it("HighLevel refusing the agency's token, or no longer covering the sub-account, asks for a reconnect", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await install(s, "agency-code");
    const [connection] = await connections(s);
    // The sub-account was taken out of the install: its token can't be made.
    fake.agencyLocations = [];
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("highlevelCredentials").collect()) await ctx.db.patch(row._id, { accessExpiresAt: Date.now() - 1 });
    });
    await s.t.action(internal.highlevel.check, { connectionId: connection._id });
    expect((await connections(s))[0].status).toBe("reconnect_required");

    const t = await qualitySetup();
    const fake2 = fakeHighLevel();
    await install(t, "agency-code");
    fake2.refuse = true;
    await t.t.run(async (ctx) => {
      for (const row of await ctx.db.query("highlevelCredentials").collect()) await ctx.db.patch(row._id, { accessExpiresAt: Date.now() - 1 });
      for (const row of await ctx.db.query("highlevelAgencies").collect()) await ctx.db.patch(row._id, { accessExpiresAt: Date.now() - 1 });
    });
    const [second] = await connections(t);
    await t.t.action(internal.highlevel.check, { connectionId: second._id });
    expect((await connections(t))[0].status).toBe("reconnect_required");
    expect(await agencies(t)).toEqual([]);
  });

  it("disconnecting the last sub-account forgets the agency's token", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await install(s, "agency-code");
    await s.as.mutation(api.highlevel.disconnect, { companyId: s.companyId });
    expect(await credentials(s)).toEqual([]);
    expect(await agencies(s)).toEqual([]);
  });
});
