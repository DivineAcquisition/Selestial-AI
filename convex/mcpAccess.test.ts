/**
 * @vitest-environment edge-runtime
 *
 * Outside assistants (docs/mcp/00-architecture.md): who may give access, that every call is checked against the company,
 * the person, the scope and the limits as they are now, the three stops, and that logs keep no arguments, answers or
 * tokens. The protocol itself is in src/lib/mcp/mcp.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { MCP_LIMITS, SCOPE_AREA } from "./lib/mcp/access";
import { MCP_SCOPES } from "./lib/mcp/schema";

const secret = "mcp-access-test-secret-0123456789";
const audience = "https://app.selestial.io/api/mcp";
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2027, 0, 5, 15, 0));
  process.env.PUBLIC_FORM_SECRET = secret;
  process.env.MCP_SERVER = "on";
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.PUBLIC_FORM_SECRET;
  delete process.env.MCP_SERVER;
});

/** A company on Operate, which is all assistants need, with access that may do everything the server offers. */
async function open(t: T, subject: string, name: string, scopes: (typeof MCP_SCOPES)[number][] = [...MCP_SCOPES]) {
  const made = await company(t, subject, name);
  await t.run((ctx) => ctx.db.patch(made.companyId, { plan: "operate" }));
  const { token, tokenId } = await made.as.mutation(api.mcpAccess.createToken, { companyId: made.companyId, name: `${name}'s assistant`, scopes, days: 30 });
  const auth = { token, audience, secret };
  return {
    ...made,
    t,
    token,
    tokenId,
    check: () => t.mutation(api.mcpAccess.check, auth),
    progress: () => t.mutation(api.mcpAccess.objectiveProgress, auth),
    capacity: () => t.mutation(api.mcpAccess.serviceCapacity, { ...auth, days: 2 }),
    draft: (requestKey: string) => t.mutation(api.mcpAccess.draftObjective, { ...auth, request: { kind: "dispatch.coverage", target: 95 }, requestKey }),
    set: (fields: Partial<Doc<"companies">>) => t.run((ctx) => ctx.db.patch(made.companyId, fields)),
    calls: () => t.run((ctx) => ctx.db.query("mcpCalls").collect()),
  };
}
type Open = Awaited<ReturnType<typeof open>>;

/** Everything an assistant can ask for is refused with this status, on the very next call. */
async function allRefused(s: Open, status: number, why: RegExp) {
  for (const call of [s.check, s.progress, s.capacity, () => s.draft("refused")]) expect(await call()).toMatchObject({ ok: false, status, why: expect.stringMatching(why) });
  expect(await s.t.run((ctx) => ctx.db.query("objectives").collect())).toHaveLength(0);
}

describe("the company, checked on every call", () => {
  it.each([
    ["suspended", { suspendedAt: 1 }, /isn't available/],
    ["being deleted", { closingAt: 1 }, /isn't available/],
    ["locked for an unpaid plan", { billingLockedAt: 1 }, /active Selestial plan/],
    ["stopped for an unpaid plan", { billingStoppedAt: 1 }, /active Selestial plan/],
    ["without a plan", { plan: undefined }, /active Selestial plan/],
    ["on Launch", { plan: "essentials" }, /Operate plan/],
    ["on Recruiter", { plan: "recruiter" }, /Operate plan/],
    ["closed by Selestial", { assistants: { open: false } }, /has closed assistants/],
  ] as [string, Partial<Doc<"companies">>, RegExp][])("refuses a company that is %s", async (_, fields, why) => {
    const s = await open(start(), "mcp-state", "State Cleaning");
    expect((await s.check()).ok).toBe(true);
    await s.set(fields);
    await allRefused(s, 403, why);
  });
});

describe("the person, checked on every call", () => {
  const member = (s: Open) => s.t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).first())!);

  it("follows their role and membership as they are now", async () => {
    const s = await open(start(), "mcp-role", "Role Cleaning");
    const { _id } = await member(s);
    // A Manager's works only while the Owner lets Managers connect.
    await s.t.run((ctx) => ctx.db.patch(_id, { role: "manager" }));
    await allRefused(s, 403, /Only the Owner's assistants/);
    await s.set({ assistants: { open: true, managers: true } });
    expect((await s.progress()).ok).toBe(true);
    await s.t.run((ctx) => ctx.db.patch(_id, { role: "office" }));
    await allRefused(s, 403, /no longer has access/);
    await s.t.run((ctx) => ctx.db.patch(_id, { role: "owner", status: "removed" }));
    await allRefused(s, 403, /no longer has access/);
  });

  it("keeps a Manager limited to some areas out of the others", async () => {
    const s = await open(start(), "mcp-area", "Area Cleaning");
    const { _id } = await member(s);
    await s.set({ assistants: { open: true, managers: true } });
    await s.t.run((ctx) => ctx.db.patch(_id, { role: "manager", areas: ["finance"] }));
    for (const call of [s.progress, s.capacity, () => s.draft("area")]) expect(await call()).toMatchObject({ ok: false, status: 403, why: expect.stringMatching(/part of the business/) });
    await s.t.run((ctx) => ctx.db.patch(_id, { areas: ["operations"] }));
    expect((await s.progress()).ok).toBe(true);
    expect(Object.keys(SCOPE_AREA).sort()).toEqual([...MCP_SCOPES].sort());
  });
});

describe("the token and its scopes", () => {
  it("refuses revoked, expired, unknown and v1-style tokens, and one for another address", async () => {
    const s = await open(start(), "mcp-token", "Token Cleaning");
    const other = await open(s.t, "mcp-token-2", "Token Two");
    await s.as.mutation(api.mcpAccess.revokeToken, { companyId: s.companyId, tokenId: s.tokenId });
    await allRefused(s, 401, /Invalid or expired/);
    // Another company's access is untouched, and one Owner can't revoke another's.
    expect((await other.check()).ok).toBe(true);
    await expect(s.as.mutation(api.mcpAccess.revokeToken, { companyId: s.companyId, tokenId: other.tokenId })).rejects.toThrow();
    for (const token of ["smcp_unknown", "sk_live_abc", ""]) expect(await s.t.mutation(api.mcpAccess.check, { token, audience, secret })).toMatchObject({ ok: false, status: 401 });
    expect(await s.t.mutation(api.mcpAccess.check, { token: other.token, audience: "https://elsewhere.example/api/mcp", secret })).toMatchObject({ ok: false, status: 401 });
    vi.setSystemTime(Date.now() + 31 * DAY);
    await allRefused(other, 401, /Invalid or expired/);
  });

  it("allows only what it was given", async () => {
    const s = await open(start(), "mcp-scope", "Scope Cleaning", ["objectives:read"]);
    expect((await s.progress()).ok).toBe(true);
    expect(await s.capacity()).toMatchObject({ ok: false, status: 403 });
    expect(await s.draft("no")).toMatchObject({ ok: false, status: 403 });
    expect(await s.t.run((ctx) => ctx.db.query("objectives").collect())).toHaveLength(0);
  });

  it("never reaches another company's records, with any operation", async () => {
    const t = start();
    const a = await open(t, "mcp-a", "Alpha Cleaning");
    const b = await open(t, "mcp-b", "Bravo Cleaning");
    await b.draft("b-1");
    expect(await a.progress()).toMatchObject({ ok: true, objectives: [] });
    await a.draft("a-1");
    const rows = await t.run((ctx) => ctx.db.query("objectives").collect());
    expect(rows.map((row) => row.companyId).sort()).toEqual([a.companyId, b.companyId].sort());
    expect(await b.progress()).toMatchObject({ ok: true, objectives: [expect.objectContaining({ id: rows.find((row) => row.companyId === b.companyId)!._id })] });
    await t.run(async (ctx) => {
      const cleanerId = await ctx.db.query("cleaners").first();
      expect(cleanerId).toBeNull();
    });
    expect(await a.capacity()).toMatchObject({ ok: true, cleaners: 0 });
  });

  it("saves a retried draft once", async () => {
    const s = await open(start(), "mcp-retry", "Retry Cleaning");
    const first = await s.draft("same");
    expect(first).toMatchObject({ ok: true, started: false, duplicate: false });
    expect(await s.draft("same")).toMatchObject({ ok: true, duplicate: true, objectiveId: first.ok ? first.objectiveId : "" });
    expect(await s.t.run((ctx) => ctx.db.query("objectives").collect())).toHaveLength(1);
  });
});

describe("limits", () => {
  it("refuses a token past its minute with how long to wait, then lets it in again", async () => {
    const s = await open(start(), "mcp-limit", "Limit Cleaning");
    for (let i = 0; i < MCP_LIMITS.perTokenMinute; i += 1) expect((await s.check()).ok).toBe(true);
    vi.setSystemTime(Date.now() + 20_000);
    const over = await s.check();
    expect(over).toMatchObject({ ok: false, status: 429, why: expect.stringMatching(/Too many/) });
    // The rest of the minute (the test clock may be a moment off).
    expect(Math.abs((over as { retryAfterSeconds: number }).retryAfterSeconds - 40)).toBeLessThanOrEqual(1);
    vi.setSystemTime(Date.now() + 41_000);
    expect((await s.check()).ok).toBe(true);
  });

  it("limits a company across all its assistants", async () => {
    const s = await open(start(), "mcp-company-limit", "Many Cleaning");
    const tokens = [s.token];
    for (const name of ["Two", "Three"]) tokens.push((await s.as.mutation(api.mcpAccess.createToken, { companyId: s.companyId, name, scopes: ["objectives:read"], days: 7 })).token);
    let allowed = 0;
    for (let i = 0; i < MCP_LIMITS.perTokenMinute; i += 1) for (const token of tokens) if ((await s.t.mutation(api.mcpAccess.check, { token, audience, secret })).ok) allowed += 1;
    expect(allowed).toBe(MCP_LIMITS.perCompanyMinute);
  });

  it("limits drafts to a day's worth", async () => {
    const s = await open(start(), "mcp-drafts", "Draft Cleaning");
    await s.t.run((ctx) => ctx.db.insert("rateLimits", { key: `mcp:drafts:${s.companyId}:2027-01-05`, windowStart: Date.now(), count: MCP_LIMITS.draftsPerCompanyDay }));
    expect(await s.draft("one-more")).toMatchObject({ ok: false, status: 429, retryAfterSeconds: 9 * 3600 });
    expect(await s.t.run((ctx) => ctx.db.query("objectives").collect())).toHaveLength(0);
  });
});

describe("the log", () => {
  it("keeps what was asked for and why it was refused, never arguments, answers or tokens", async () => {
    const s = await open(start(), "mcp-log", "Log Cleaning", ["objectives:read", "objectives:draft"]);
    await s.t.mutation(api.mcpAccess.draftObjective, { token: s.token, audience, secret, request: { kind: "dispatch.coverage", target: 95, request: "SECRET-ARGUMENT" }, requestKey: "SECRET-KEY" });
    await s.progress();
    await s.capacity();
    await s.t.mutation(api.mcpAccess.check, { token: "smcp_never-issued", audience, secret });
    const rows = await s.calls();
    expect(rows.map((row) => [row.operation, row.status, row.reason ?? null])).toEqual([
      ["draft_objective", "ok", null],
      ["objective_progress", "ok", null],
      ["service_capacity", "refused", "scope"],
    ]);
    const kept = JSON.stringify([rows, await s.t.run((ctx) => ctx.db.query("mcpTokens").collect()), await s.t.run((ctx) => ctx.db.query("rateLimits").collect()), await s.t.run((ctx) => ctx.db.query("events").collect())]);
    for (const never of [s.token, s.token.slice(12), "smcp_never-issued", "SECRET-ARGUMENT", "SECRET-KEY"]) expect(JSON.stringify(rows)).not.toContain(never);
    for (const never of [s.token, "smcp_never-issued"]) expect(kept).not.toContain(never);
  });

  it("records a revoked token still in use, without letting retries fill the log", async () => {
    const s = await open(start(), "mcp-noise", "Noise Cleaning");
    await s.as.mutation(api.mcpAccess.revokeToken, { companyId: s.companyId, tokenId: s.tokenId });
    for (let i = 0; i < 20; i += 1) await s.check();
    const rows = await s.calls();
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({ operation: "connect", status: "refused", reason: "revoked" });
  });

  it("is deleted after 30 days", async () => {
    const s = await open(start(), "mcp-purge", "Purge Cleaning");
    await s.progress();
    vi.setSystemTime(Date.now() + 29 * DAY);
    expect(await s.t.mutation(internal.mcpAccess.purge, {})).toEqual({ removed: 0 });
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await s.t.mutation(internal.mcpAccess.purge, {})).toEqual({ removed: 1 });
    expect(await s.calls()).toHaveLength(0);
  });
});

describe("Settings › Assistants", () => {
  it("is for Managers only when the Owner says so, each with their own, and never for the office", async () => {
    const s = await open(start(), "mcp-owner", "Owner Cleaning");
    const manager = await addMember(s.t, s.as, s.companyId, "mcp-manager", "manager");
    const office = await addMember(s.t, s.as, s.companyId, "mcp-office", "office");
    const create = (as: typeof manager, over: Record<string, unknown> = {}) => as.mutation(api.mcpAccess.createToken, { companyId: s.companyId, name: "Mine", scopes: ["objectives:read"], days: 7, ...over } as never);
    await expect(office.query(api.mcpAccess.overview, { companyId: s.companyId })).rejects.toThrow();
    await expect(create(office)).rejects.toThrow();
    // Not yet allowed: a Manager sees why, and nothing of the Owner's.
    expect(await manager.query(api.mcpAccess.overview, { companyId: s.companyId })).toMatchObject({ blocked: "managers", access: [], managersAllowed: false });
    expect(await refusal(create(manager))).toMatch(/Only the Owner can connect/);
    await expect(manager.mutation(api.mcpAccess.setManagers, { companyId: s.companyId, allowed: true })).rejects.toThrow();
    await expect(manager.mutation(api.mcpAccess.setStopped, { companyId: s.companyId, stopped: true })).rejects.toThrow();

    await s.as.mutation(api.mcpAccess.setManagers, { companyId: s.companyId, allowed: true });
    const { token, tokenId } = (await create(manager)) as { token: string; tokenId: Id<"mcpTokens"> };
    const check = () => s.t.mutation(api.mcpAccess.check, { token, audience, secret });
    expect((await check()).ok).toBe(true);
    // Their own only; the Owner sees both, and only the Owner can revoke someone else's.
    expect((await manager.query(api.mcpAccess.overview, { companyId: s.companyId })).access.map((row) => row.name)).toEqual(["Mine"]);
    expect((await s.as.query(api.mcpAccess.overview, { companyId: s.companyId })).access.map((row) => [row.name, row.yours])).toEqual([["Mine", false], ["Owner Cleaning's assistant", true]]);
    await expect(manager.mutation(api.mcpAccess.revokeToken, { companyId: s.companyId, tokenId: s.tokenId })).rejects.toThrow();
    // Changing their mind stops Managers' at the next call and leaves the Owner's.
    await s.as.mutation(api.mcpAccess.setManagers, { companyId: s.companyId, allowed: false });
    expect(await check()).toMatchObject({ ok: false, status: 403 });
    expect((await s.check()).ok).toBe(true);
    await s.as.mutation(api.mcpAccess.revokeToken, { companyId: s.companyId, tokenId });
    // Nobody can make access that acts as somebody else.
    const other = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.role === "manager")!);
    await expect(create(s.as, { memberId: other._id })).rejects.toThrow();
  });

  it("keeps the dollars on objectives the Owner's when a Manager's assistant asks", async () => {
    const s = await open(start(), "mcp-money", "Money Cleaning");
    const manager = await addMember(s.t, s.as, s.companyId, "mcp-money-manager", "manager");
    await s.as.mutation(api.mcpAccess.setManagers, { companyId: s.companyId, allowed: true });
    await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: { kind: "sales.net_recurring", mode: "add", amountCents: 123_400, deadline: { kind: "days", days: 60 } }, requestKey: "money" });
    const { token } = await manager.mutation(api.mcpAccess.createToken, { companyId: s.companyId, name: "Mine", scopes: ["objectives:read"], days: 7 });
    expect(JSON.stringify(await s.progress())).toMatch(/123400|1,234/);
    expect(JSON.stringify(await s.t.mutation(api.mcpAccess.objectiveProgress, { token, audience, secret }))).not.toMatch(/123400|1,234/);
  });

  it("shows access in words, with no part of the token, and says it's unused until a call is allowed", async () => {
    const s = await open(start(), "mcp-view", "View Cleaning");
    const view = () => s.as.query(api.mcpAccess.overview, { companyId: s.companyId });
    const before = await view();
    expect(before).toMatchObject({ address: audience, blocked: null, access: [{ name: "View Cleaning's assistant", state: "active", lastUsedAt: null }], activity: [] });
    expect(JSON.stringify(before)).not.toContain(s.token.slice(5, 14));
    // Connecting isn't using: only an answered question counts.
    await s.check();
    expect((await view()).access[0].lastUsedAt).toBeNull();
    await s.progress();
    const after = await view();
    expect(after.access[0].lastUsedAt).toBeGreaterThan(0);
    expect(after.activity).toMatchObject([{ operation: "objective_progress", allowed: true, name: "View Cleaning's assistant" }]);
  });

  it("gives access only while assistants are on, open, not stopped and paid for", async () => {
    const s = await open(start(), "mcp-create", "Create Cleaning");
    const create = (over: Record<string, unknown> = {}) => s.as.mutation(api.mcpAccess.createToken, { companyId: s.companyId, name: "Another", scopes: ["objectives:read"], days: 30, ...over } as never);
    expect(await refusal(create({ scopes: [] }))).toMatch(/at least one/);
    expect(await refusal(create({ days: 400 }))).toMatch(/7, 30 or 90/);
    expect(await refusal(create({ name: "  " }))).toMatch(/required/);
    await s.set({ assistants: { open: false } });
    expect(await refusal(create())).toMatch(/has closed assistants/);
    await s.set({ assistants: { open: true }, plan: undefined });
    expect(await refusal(create())).toMatch(/active Selestial plan/);
    await s.set({ plan: "operate" });
    delete process.env.MCP_SERVER;
    expect(await refusal(create())).toMatch(/aren't available/);
    expect((await s.as.query(api.mcpAccess.overview, { companyId: s.companyId })).blocked).toBe("off");
    process.env.MCP_SERVER = "on";
    for (let i = 0; i < 9; i += 1) await create({ name: `Assistant ${i}` });
    expect(await refusal(create())).toMatch(/10 at a time/);
    const stale = s.t.withIdentity(person("mcp-create", { fva: [30, 30] }));
    await s.as.mutation(api.mcpAccess.revokeToken, { companyId: s.companyId, tokenId: s.tokenId });
    expect(await refusal(stale.mutation(api.mcpAccess.createToken, { companyId: s.companyId, name: "Old sign-in", scopes: ["objectives:read"], days: 7 }))).toMatch(/confirm it's you/);
  });

  it("stops every assistant at once, keeps staff's setting, and lets them back in", async () => {
    const s = await open(start(), "mcp-stop", "Stop Cleaning");
    await s.as.mutation(api.mcpAccess.setStopped, { companyId: s.companyId, stopped: true });
    await allRefused(s, 403, /Owner has stopped/);
    expect(await refusal(s.as.mutation(api.mcpAccess.createToken, { companyId: s.companyId, name: "New", scopes: ["objectives:read"], days: 7 }))).toMatch(/stopped/);
    await s.as.mutation(api.mcpAccess.setStopped, { companyId: s.companyId, stopped: false });
    expect((await s.check()).ok).toBe(true);
    // Taking access away works while the account is locked.
    await s.set({ billingLockedAt: 1 });
    await s.as.mutation(api.mcpAccess.setStopped, { companyId: s.companyId, stopped: true });
    await s.as.mutation(api.mcpAccess.revokeToken, { companyId: s.companyId, tokenId: s.tokenId });
  });
});

const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const CLAUDE_CODE = "https://claude.ai/oauth/claude-code-client-metadata";

describe("connecting by signing in", () => {
  beforeEach(() => {
    process.env.MCP_SIGN_IN = "on";
  });
  afterEach(() => {
    delete process.env.MCP_SIGN_IN;
  });
  /** As the web server calls it once it has verified the sign-in: the person and the assistant, no token. */
  const as = (s: Open, userId: string, clientId = CLAUDE) => {
    const auth = { person: { userId, clientId }, audience, secret };
    return { check: () => s.t.mutation(api.mcpAccess.check, auth), progress: () => s.t.mutation(api.mcpAccess.objectiveProgress, auth), draft: () => s.t.mutation(api.mcpAccess.draftObjective, { ...auth, request: { kind: "dispatch.coverage", target: 95 }, requestKey: "k" }) };
  };
  const connect = (s: Open, over: Record<string, unknown> = {}) => s.as.mutation(api.mcpAccess.connect, { companyId: s.companyId, clientId: CLAUDE, scopes: ["objectives:read"], ...over } as never);

  it("a sign-in alone opens nothing: only the company and access the person chose", async () => {
    const s = await open(start(), "sign-a", "Sign Cleaning");
    const claude = as(s, "sign-a");
    expect(await claude.check()).toMatchObject({ ok: false, status: 401 });
    await connect(s);
    expect((await claude.check()).ok).toBe(true);
    expect((await claude.progress()).ok).toBe(true);
    // Not given drafting; not another person; not another assistant of theirs.
    expect(await claude.draft()).toMatchObject({ ok: false, status: 403 });
    expect(await as(s, "someone-else").check()).toMatchObject({ ok: false, status: 401 });
    expect(await as(s, "sign-a", CLAUDE_CODE).check()).toMatchObject({ ok: false, status: 401 });
    const view = await s.as.query(api.mcpAccess.overview, { companyId: s.companyId });
    expect(view).toMatchObject({ signIn: true, access: expect.arrayContaining([expect.objectContaining({ kind: "connection", name: "Claude", state: "active", expiresAt: null })]) });
  });

  it("connects only the assistants Selestial has checked, and only while sign-in is on", async () => {
    const s = await open(start(), "sign-b", "Known Cleaning");
    for (const clientId of ["https://claude.ai.evil.example/oauth/mcp-oauth-client-metadata", "https://claude.ai/oauth/other", "constructor", ""]) {
      expect(await refusal(connect(s, { clientId }))).toMatch(/can't be connected/);
      expect((await s.as.query(api.mcpAccess.connectChoices, { clientId })).assistant).toBeNull();
      expect(await as(s, "sign-b", clientId).check()).toMatchObject({ ok: false, status: 401 });
    }
    delete process.env.MCP_SIGN_IN;
    expect(await refusal(connect(s))).toMatch(/can't be connected/);
    expect((await s.as.query(api.mcpAccess.connectChoices, { clientId: CLAUDE })).assistant).toBeNull();
  });

  it("offers a person their own companies, and why one can't be chosen", async () => {
    const t = start();
    const a = await open(t, "sign-c", "Alpha Cleaning");
    const b = await open(t, "sign-d", "Bravo Cleaning");
    const c = await open(t, "sign-e", "Charlie Cleaning");
    const both = await addMember(t, b.as, b.companyId, "sign-c-second", "manager");
    void both;
    // The same person manages Bravo, whose Owner hasn't let Managers connect, and works the office at Charlie.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("members").withIndex("by_company_user", (q) => q.eq("companyId", b.companyId).eq("userId", "sign-c-second")).unique())!;
      await ctx.db.patch(row._id, { userId: "sign-c" });
      const { _id, _creationTime, ...rest } = row;
      void _id;
      void _creationTime;
      await ctx.db.insert("members", { ...rest, companyId: c.companyId, userId: "sign-c", role: "office" });
    });
    const choices = await a.as.query(api.mcpAccess.connectChoices, { clientId: CLAUDE });
    expect(choices).toMatchObject({ assistant: { name: "Claude" }, companies: [{ name: "Alpha Cleaning", why: null }, { name: "Bravo Cleaning", why: expect.stringMatching(/Only the Owner/) }] });
    expect(choices.companies).toHaveLength(2);
    expect(await refusal(a.as.mutation(api.mcpAccess.connect, { companyId: b.companyId, clientId: CLAUDE, scopes: ["objectives:read"] }))).toMatch(/Only the Owner/);
    await expect(a.as.mutation(api.mcpAccess.connect, { companyId: c.companyId, clientId: CLAUDE, scopes: ["objectives:read"] })).rejects.toThrow();
  });

  it("reaches one company at a time: connecting for another ends the first", async () => {
    const t = start();
    const a = await open(t, "sign-f", "Alpha Cleaning");
    const b = await open(t, "sign-g", "Bravo Cleaning");
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("members").withIndex("by_company_user", (q) => q.eq("companyId", b.companyId).eq("userId", "sign-g")).unique())!;
      const { _id, _creationTime, ...rest } = row;
      void _id;
      void _creationTime;
      await ctx.db.insert("members", { ...rest, companyId: a.companyId, userId: "sign-g", role: "manager" });
    });
    await a.set({ assistants: { open: true, managers: true } });
    await b.draft("bravo's");
    const claude = as(b, "sign-g");
    await b.as.mutation(api.mcpAccess.connect, { companyId: b.companyId, clientId: CLAUDE, scopes: ["objectives:read"] });
    expect(await claude.progress()).toMatchObject({ ok: true, objectives: [expect.anything()] });
    await b.as.mutation(api.mcpAccess.connect, { companyId: a.companyId, clientId: CLAUDE, scopes: ["objectives:read"] });
    expect(await claude.progress()).toMatchObject({ ok: true, objectives: [] });
  });

  it("stops at once when disconnected, whatever the sign-in token still says, and follows every other rule", async () => {
    const s = await open(start(), "sign-h", "Stop Cleaning");
    const claude = as(s, "sign-h");
    await connect(s);
    expect((await claude.check()).ok).toBe(true);
    await s.set({ plan: "essentials" });
    expect(await claude.check()).toMatchObject({ ok: false, status: 403 });
    await s.set({ plan: "operate" });
    const row = await s.t.run(async (ctx) => (await ctx.db.query("mcpConnections").first())!);
    // Whoever holds that seat now, it isn't the person who signed in.
    await s.t.run((ctx) => ctx.db.patch(row.memberId, { userId: "someone-new" }));
    expect(await claude.check()).toMatchObject({ ok: false, status: 403 });
    await s.t.run((ctx) => ctx.db.patch(row.memberId, { userId: "sign-h" }));
    await s.as.mutation(api.mcpAccess.disconnect, { companyId: s.companyId, connectionId: row._id });
    expect(await claude.check()).toMatchObject({ ok: false, status: 401 });
  });

  it("lapses unfinished after an hour, and unused after 90 days", async () => {
    const s = await open(start(), "sign-i", "Lapse Cleaning");
    const claude = as(s, "sign-i");
    const state = async () => (await s.as.query(api.mcpAccess.overview, { companyId: s.companyId })).access.find((row) => row.kind === "connection")!.state;
    await connect(s);
    expect(await state()).toBe("waiting");
    vi.setSystemTime(Date.now() + 61 * 60_000);
    expect(await state()).toBe("expired");
    expect(await claude.check()).toMatchObject({ ok: false, status: 401 });
    await connect(s);
    await claude.progress();
    await claude.check();
    vi.setSystemTime(Date.now() + 89 * DAY);
    expect((await claude.progress()).ok).toBe(true);
    vi.setSystemTime(Date.now() + 91 * DAY);
    expect(await claude.check()).toMatchObject({ ok: false, status: 401 });
  });

  it("takes a token or a person, never both, and only through the web server", async () => {
    const s = await open(start(), "sign-j", "Both Cleaning");
    await connect(s);
    const person = { userId: "sign-j", clientId: CLAUDE };
    expect(await s.t.mutation(api.mcpAccess.check, { token: s.token, person, audience, secret })).toMatchObject({ ok: false, status: 401 });
    expect(await s.t.mutation(api.mcpAccess.check, { audience, secret })).toMatchObject({ ok: false, status: 401 });
    await expect(s.t.mutation(api.mcpAccess.check, { person, audience, secret: "guess" })).rejects.toThrow();
    expect(await s.t.mutation(api.mcpAccess.check, { person, audience: "https://elsewhere.example/api/mcp", secret })).toMatchObject({ ok: false, status: 401 });
  });
});

describe("staff", () => {
  it("find every company open until they close it, and the Owner's own switches never close one", async () => {
    const s = await open(start(), "mcp-default", "Default Cleaning");
    const ada = person("mcp-staff-default");
    await staffWith(s.t, ada, []);
    const status = () => s.t.withIdentity(ada).query(api.mcpStaff.status, { companyId: s.companyId });
    expect(await status()).toMatchObject({ open: true, changedAt: null, blocked: null });
    await s.as.mutation(api.mcpAccess.setManagers, { companyId: s.companyId, allowed: true });
    expect((await s.progress()).ok).toBe(true);
    await s.as.mutation(api.mcpAccess.setStopped, { companyId: s.companyId, stopped: true });
    await allRefused(s, 403, /Owner has stopped/);
    await s.as.mutation(api.mcpAccess.setStopped, { companyId: s.companyId, stopped: false });
    expect((await s.progress()).ok).toBe(true);
    expect(await status()).toMatchObject({ open: true, managersAllowed: true });
  });

  it("opens and closes a company with a reason, keeps the Owner's stop, and sees counts only", async () => {
    const s = await open(start(), "mcp-staffed", "Staffed Cleaning");
    const ada = person("mcp-staff");
    await staffWith(s.t, ada, []);
    const staff = s.t.withIdentity(ada);
    await expect(s.as.query(api.mcpStaff.status, { companyId: s.companyId })).rejects.toThrow();
    await expect(s.as.mutation(api.mcpStaff.setOpen, { companyId: s.companyId, open: true, note: "me" })).rejects.toThrow();
    expect(await refusal(staff.mutation(api.mcpStaff.setOpen, { companyId: s.companyId, open: false, note: " " }))).toMatch(/reason/);
    await s.progress();
    await staff.mutation(api.mcpStaff.setOpen, { companyId: s.companyId, open: false, note: "Pausing the pilot (test)" });
    await allRefused(s, 403, /has closed assistants/);
    const status = await staff.query(api.mcpStaff.status, { companyId: s.companyId });
    expect(status).toMatchObject({ serverOn: true, open: false, note: "Pausing the pilot (test)", activeAccess: 1, lastSuccessAt: expect.any(Number), week: { allowed: 1, refusals: [{ words: "Closed for your company by Selestial", count: 4 }] } });
    expect(JSON.stringify(status)).not.toContain("assistant\"");
    // The Owner's own switches don't open it again.
    await s.as.mutation(api.mcpAccess.setManagers, { companyId: s.companyId, allowed: true });
    await allRefused(s, 403, /has closed assistants/);
    await s.as.mutation(api.mcpAccess.setStopped, { companyId: s.companyId, stopped: true });
    await staff.mutation(api.mcpStaff.setOpen, { companyId: s.companyId, open: true, note: "Pilot again (test)" });
    await allRefused(s, 403, /Owner has stopped/);
  });
});
