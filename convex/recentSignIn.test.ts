/**
 * @vitest-environment edge-runtime
 *
 * Section 23: an Owner change that would let someone keep or widen access after a session is taken over needs a
 * sign-in from the last ten minutes (convex/lib/recentSignIn.ts). Taking access away never asks. The refusal
 * carries the code `recent_sign_in`, which is what the app's "Confirm it's you" step listens for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, person, staffWith, start, withLinkSecret, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const STAFF = { subject: "staff-admin", email: "staff-admin@example.com", name: "Riley Staff" };
const SCOPES = ["inquiries:write", "inquiries:read"];

/** Minutes since each factor: 45 since the password, never a second factor. Signed in, but not recently. */
const STALE = { fva: [45, -1] };

/** The code and words of a refusal, so a test can tell "confirm it's you" from any other no. */
async function refusedWith(run: Promise<unknown>): Promise<{ code: string | null; message: string }> {
  try {
    await run;
  } catch (error) {
    const data = (error as { data?: { code?: unknown; message?: unknown } }).data;
    return { code: typeof data?.code === "string" ? data.code : null, message: typeof data?.message === "string" ? data.message : String(error) };
  }
  throw new Error("expected a refusal");
}

async function asksToConfirm(run: Promise<unknown>) {
  const refused = await refusedWith(run);
  expect(refused.code).toBe("recent_sign_in");
  expect(refused.message).toMatch(/confirm it's you first/);
}

async function roleOf(t: T, companyId: Id<"companies">, subject: string) {
  return t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId && row.userId === subject)?.role);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.MAILBOX_TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
});

afterEach(() => {
  delete process.env.MAILBOX_TOKEN_KEY;
  vi.useRealTimers();
});

describe("Owner changes that widen access need a recent sign-in", () => {
  it("raising a role or inviting a Manager asks; lowering a role or removing someone never does", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner", "Alpha Cleaning");
    await addMember(t, owner, companyId, "dana", "office");
    await addMember(t, owner, companyId, "max", "manager");
    const stale = t.withIdentity(person("owner", STALE));
    const danaId = (await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.userId === "dana")!._id)) as Id<"members">;
    const maxId = (await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.userId === "max")!._id)) as Id<"members">;

    await asksToConfirm(stale.mutation(api.members.setRole, { companyId, memberId: danaId, role: "manager" }));
    expect(await roleOf(t, companyId, "dana")).toBe("office");
    await asksToConfirm(withLinkSecret(() => stale.mutation(api.invitations.create, { companyId, email: "new-manager@example.com", name: "New Manager", role: "manager" })));
    expect(await t.run(async (ctx) => (await ctx.db.query("invitations").collect()).some((row) => row.email === "new-manager@example.com"))).toBe(false);

    // Taking access away stays quick, whenever the Owner signed in.
    await stale.mutation(api.members.setRole, { companyId, memberId: maxId, role: "office" });
    expect(await roleOf(t, companyId, "max")).toBe("office");
    await withLinkSecret(() => stale.mutation(api.invitations.create, { companyId, email: "new-office@example.com", name: "New Office", role: "office" }));
    await stale.mutation(api.members.remove, { companyId, memberId: maxId });

    // A second factor confirmed two minutes ago counts, even when the password was long ago.
    await t.withIdentity(person("owner", { fva: [45, 2] })).mutation(api.members.setRole, { companyId, memberId: danaId, role: "manager" });
    expect(await roleOf(t, companyId, "dana")).toBe("manager");
    const types = await t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.companyId === companyId).map((row) => row.type));
    expect(types).toEqual(expect.arrayContaining(["member.role_changed", "member.removed", "member.invited"]));
  });

  it("giving Support Manage access and turning the two-step rule off ask; ending them never does", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner", "Alpha Cleaning");
    // Signed in 45 minutes ago with a second factor used 30 minutes ago: has two-step, but not recently.
    const stale = t.withIdentity(person("owner", { fva: [45, 30] }));

    await asksToConfirm(stale.mutation(api.support.grantManage, { companyId, hours: 4 }));
    expect(await t.run(async (ctx) => (await ctx.db.query("supportGrants").collect()).length)).toBe(0);
    await owner.mutation(api.support.grantManage, { companyId, hours: 4 });
    await stale.mutation(api.support.revokeManage, { companyId });
    const grants = await t.run((ctx) => ctx.db.query("supportGrants").collect());
    expect(grants).toHaveLength(1);
    expect(grants[0].revokedAt).toBeDefined();

    // Turning the rule on never asks (it only adds protection); turning it off does.
    await stale.mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: true });
    await asksToConfirm(stale.mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: false }));
    expect((await t.run((ctx) => ctx.db.get(companyId)))!.security?.requireTwoStep).toBe(true);
    await owner.mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: false });
    expect((await t.run((ctx) => ctx.db.get(companyId)))!.security?.requireTwoStep).toBe(false);
  });

  it("API keys, partner access, webhook addresses and signing secrets ask; revoking never does", async () => {
    const t = start();
    await staffWith(t, STAFF, []);
    const staff = t.withIdentity(person(STAFF.subject));
    const { as: owner, companyId } = await company(t, "owner", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    await owner.mutation(api.developer.requestAccess, { companyId, useCase: "Send quote requests from our own website to Selestial.", kind: "own" });
    await staff.mutation(api.developerStaff.decide, { companyId, status: "granted", reason: "Pilot customer." });
    const stale = t.withIdentity(person("owner", STALE));

    const connectionId = await stale.mutation(api.developer.createConnection, { companyId, name: "Website quote form", scopes: SCOPES });
    await asksToConfirm(stale.mutation(api.developer.createKey, { companyId, connectionId, mode: "live", label: "Web server", scopes: SCOPES }));
    expect(await t.run(async (ctx) => (await ctx.db.query("apiKeys").collect()).length)).toBe(0);
    const made = await owner.mutation(api.developer.createKey, { companyId, connectionId, mode: "live", label: "Web server", scopes: SCOPES });
    await asksToConfirm(stale.mutation(api.developer.rotateKey, { companyId, apiKeyId: made.id }));

    // Narrowing a connection never asks; widening it does.
    await stale.mutation(api.developer.updateConnection, { companyId, connectionId, scopes: ["inquiries:read"] });
    await asksToConfirm(stale.mutation(api.developer.updateConnection, { companyId, connectionId, scopes: SCOPES }));
    await asksToConfirm(stale.mutation(api.developer.connectPartner, { companyId, code: "P-ABC123", scopes: SCOPES }));

    await asksToConfirm(stale.mutation(api.developer.createEndpoint, { companyId, connectionId, url: "https://hooks.example.com/selestial", events: ["inquiry.created"], mode: "live" }));
    const endpoint = await owner.mutation(api.developer.createEndpoint, { companyId, connectionId, url: "https://hooks.example.com/selestial", events: ["inquiry.created"], mode: "live" });
    await asksToConfirm(stale.mutation(api.developer.rotateEndpointSecret, { companyId, endpointId: endpoint.id }));
    await stale.mutation(api.developer.deleteEndpoint, { companyId, endpointId: endpoint.id });
    await stale.mutation(api.developer.revokeKey, { companyId, apiKeyId: made.id });
    expect((await t.run((ctx) => ctx.db.get(made.id)))!.revokedAt).toBeDefined();
  });

  it("entering a texting or job-system key asks before anything is stored", async () => {
    const t = start();
    const { companyId } = await company(t, "owner", "Alpha Cleaning");
    const stale = t.withIdentity(person("owner", STALE));
    await asksToConfirm(stale.mutation(api.quo.connect, { companyId, apiKey: "quo_test_key_0123456789abcdef" }));
    expect(await t.run(async (ctx) => (await ctx.db.query("quoConnections").collect()).length)).toBe(0);

    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      await ctx.db.insert("connectorConnections", { companyId, system: "housecall_pro", status: "disconnected", connectedBy: member._id, connectedAt: Date.now() - 86_400_000, disconnectedAt: Date.now() - 3_600_000 });
    });
    await asksToConfirm(stale.mutation(api.connectors.connectHousecall, { companyId, apiKey: "hcp_test_key_0123456789abcdef0123" }));
    expect(await t.run(async (ctx) => (await ctx.db.query("connectorCredentials").collect()).length)).toBe(0);
  });
});

describe("Every change to who is staff has an audit row", () => {
  it("records a staff member added from the command line, once, with the console as who did it", async () => {
    const t = start();
    const first = await t.mutation(internal.staff.grant, { email: "ops@selestial.example", name: "Ops", role: "admin" });
    const again = await t.mutation(internal.staff.grant, { email: "ops@selestial.example", name: "Ops", role: "admin" });
    expect(again).toEqual({ staffId: first.staffId, added: false });
    const audit = await t.run((ctx) => ctx.db.query("staffAudit").collect());
    expect(audit.map((row) => ({ by: row.by, staffId: row.staffId, kind: row.kind, reason: row.reason }))).toEqual([{ by: "console", staffId: first.staffId, kind: "added", reason: "admin" }]);
  });
});
