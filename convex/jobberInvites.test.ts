/**
 * @vitest-environment edge-runtime
 *
 * Invite-only Jobber and Phase 5's live check (docs/integrations/jobber/phase-5.md), against a stand-in Jobber.
 * **Mocked**: nothing reaches Jobber. The live check itself is meant to run against a Jobber testing account.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, refusal, start, type T } from "../tests/harness";
import { ENV, fakeJobber, invited, onOperate, settle } from "../tests/jobberFake";
import { api, internal } from "./_generated/api";
import { setConnectorFetchForTests } from "./connectors";
import { setSchemaFetchForTests } from "./jobberSchema";
import { setJobberSyncFetchForTests } from "./jobberSync";
import { WRITES } from "./lib/jobber/writes";

const ref = (name: string) => ({ kind: "OBJECT", name, ofType: null });

describe("invite-only Jobber", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers();
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(() => {
    setConnectorFetchForTests(null);
    setJobberSyncFetchForTests(null);
    setSchemaFetchForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("lets only invited companies connect, and says so plainly to everyone else", async () => {
    fakeJobber();
    const { as, companyId } = await onOperate(t, "owner", "Alpha");
    expect((await as.query(api.connectors.status, { companyId })).jobber.available).toBe(false);
    expect((await as.query(api.jobberSync.status, { companyId })).invited).toBe(false);
    expect(await refusal(as.mutation(api.connectors.startJobber, { companyId }))).toContain("A Jobber export brings your clients and properties in from Setup.");

    await invited(t, companyId, false);
    expect((await as.query(api.connectors.status, { companyId })).jobber.available).toBe(true);
    const { url } = await as.mutation(api.connectors.startJobber, { companyId });
    // The invitation ends while the Owner is signing in to Jobber: nothing is connected.
    await t.mutation(internal.jobberInvites.revoke, { companyId });
    const response = await t.fetch(`/oauth/jobber/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=auth-code`, { method: "GET" });
    expect(response.headers.get("location")).toContain("result=not_invited");
    expect(await t.run((ctx) => ctx.db.query("connectorConnections").collect())).toEqual([]);
  });

  it("caps paying invitations at Jobber's Draft-app limit of 5, not counting testing accounts, and won't revoke a connected company", async () => {
    const fake = fakeJobber();
    const companies = [];
    for (let i = 0; i < 7; i += 1) companies.push((await company(t, `owner-${i}`, `Company ${i}`)).companyId);
    for (const id of companies.slice(0, 5)) await t.mutation(internal.jobberInvites.invite, { companyId: id });
    expect(await refusal(t.mutation(internal.jobberInvites.invite, { companyId: companies[5] }))).toContain("revoke one first");
    // A testing account doesn't count; turning it into a paying one would.
    await t.mutation(internal.jobberInvites.invite, { companyId: companies[5], testing: true });
    expect(await refusal(t.mutation(internal.jobberInvites.invite, { companyId: companies[5], testing: false }))).toContain("revoke one first");
    expect(await t.query(internal.jobberInvites.list, {})).toMatchObject({ paying: 5, limit: 5, left: 0 });

    // A connected company keeps its invitation until its Owner disconnects.
    const owner = await onOperate(t, "connected-owner", "Connected");
    fake.accountId = "account-9";
    await invited(t, owner.companyId);
    const { url } = await owner.as.mutation(api.connectors.startJobber, { companyId: owner.companyId });
    await t.fetch(`/oauth/jobber/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=auth-code`, { method: "GET" });
    await settle(t);
    expect(await refusal(t.mutation(internal.jobberInvites.revoke, { companyId: owner.companyId }))).toContain("disconnects");
  });

  it("checks live what the code relies on, read-only, and returns no business data", async () => {
    const fake = fakeJobber();
    const owner = await onOperate(t, "owner", "Alpha");
    await invited(t, owner.companyId);
    const { url } = await owner.as.mutation(api.connectors.startJobber, { companyId: owner.companyId });
    await t.fetch(`/oauth/jobber/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=auth-code`, { method: "GET" });
    await settle(t);
    fake.schema = {
      queryType: { name: "Query" },
      mutationType: { name: "Mutation" },
      types: [
        { kind: "OBJECT", name: "Mutation", fields: [{ name: "visitEditSchedule", args: [], type: ref("Payload") }, { name: "visitComplete", args: [], type: ref("Payload") }], inputFields: null, enumValues: null },
        { kind: "ENUM", name: "QuoteStatusTypeEnum", fields: null, inputFields: null, enumValues: [{ name: "awaiting_response" }, { name: "approved" }, { name: "converted" }, { name: "archived" }, { name: "draft" }] },
        { kind: "ENUM", name: "WebHookTopicEnum", fields: null, inputFields: null, enumValues: [{ name: "QUOTE_UPDATE" }, { name: "VISIT_UPDATE" }, { name: "APP_DISCONNECT" }] },
      ],
    };
    fake.broken.add("invoice");
    const result = await t.action(internal.jobberSchema.verify, { companyId: owner.companyId });
    if (!result.ok) throw new Error(result.problem);
    const { check } = result;
    expect(check.queries.find((q) => q.kind === "client")).toMatchObject({ ok: true, records: 1 });
    expect(check.queries.find((q) => q.kind === "invoice")?.ok).toBe(false);
    expect(check.statuses).toContainEqual({ kind: "quote", word: "awaiting_response", found: true });
    expect(check.statuses).toContainEqual({ kind: "quote", word: "changes_requested", found: false });
    expect(check.topics).toContainEqual({ topic: "VISIT_UPDATE", found: true });
    expect(check.topics).toContainEqual({ topic: "CLIENT_UPDATE", found: false });
    expect(check.writes).toContainEqual({ kind: "reschedule_visit", mutation: WRITES.reschedule_visit.mutation, found: true, verifiedInCode: false });
    expect(check.writes).toContainEqual({ kind: "assign_visit", mutation: WRITES.assign_visit.mutation, found: false, verifiedInCode: false });
    expect(check.visitMutations).toEqual(["visitComplete", "visitEditSchedule"]);
    // Only names, counts and errors: no client's name, address or contact detail comes back.
    expect(JSON.stringify(result)).not.toMatch(/Avery|example\.test|Sample St|555/);
    // Nothing was written to Jobber.
    expect(fake.mutations).toEqual([]);
  });
});
