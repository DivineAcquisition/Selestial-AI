/**
 * @vitest-environment edge-runtime
 *
 * Section 31: security events (convex/lib/security/catalog.ts). Each source files what it should, keeps only ids,
 * kinds and allowed facts, counts noisy signals per hour, is readable by staff admins alone, and is deleted after
 * the retention period.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SECURITY_RETENTION_DAYS } from "./lib/security/catalog";
import { allowedFacts } from "./lib/security/record";

const ADMIN = { subject: "staff-admin", email: "staff-admin@example.com", name: "Riley Staff" };
const DAY = 24 * 60 * 60 * 1000;

const rows = (t: T) => t.run((ctx) => ctx.db.query("securityEvents").collect());
const ofType = async (t: T, type: string) => (await rows(t)).filter((row) => row.type === type);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.SUPPORT_ACCESS;
});

describe("security events are filed where they happen, with ids and allowed facts only", () => {
  it("copies permission changes from the company's events, and nothing that isn't a security event", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner", "Alpha Cleaning");
    await addMember(t, owner, companyId, "dana", "office");
    const danaId = (await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.userId === "dana")!._id)) as Id<"members">;
    await owner.mutation(api.members.setRole, { companyId, memberId: danaId, role: "manager" });

    const [changed] = await ofType(t, "member.role_changed");
    expect(changed).toMatchObject({ category: "permissions", severity: "notice", companyId, detail: "role=manager", subject: { table: "members", id: danaId }, count: 1 });
    expect(changed.actor?.kind).toBe("member");
    expect((await ofType(t, "member.invited")).length).toBe(1);
    // Creating the company is in its own history, not a security event.
    expect(await ofType(t, "company.created")).toEqual([]);
  });

  it("never copies a fact outside the allowed list: no reasons, addresses, notes or messages", () => {
    expect(allowedFacts({ role: "manager", reason: "Dana asked me to", email: "dana@example.com", note: "x", body: "hello" })).toBe("role=manager");
    expect(allowedFacts({ key: "sel_live_abc", connection: "k123" })).toBeUndefined();
  });

  it("counts refused webhooks per route and hour, and never keeps an id or token from the address", async () => {
    const t = start();
    for (let i = 0; i < 3; i += 1) expect((await t.fetch("/webhooks/telnyx", { method: "POST", body: "{}" })).status).toBe(401);
    expect((await t.fetch("/webhooks/quo/conn_secret_123", { method: "POST", body: "{}" })).status).toBe(401);

    const telnyx = (await ofType(t, "access.webhook_signature_refused")).find((row) => row.detail === "/webhooks/telnyx");
    expect(telnyx).toMatchObject({ category: "access_refused", severity: "warning", count: 3 });
    const all = JSON.stringify(await rows(t));
    expect(all).toContain("/webhooks/quo");
    expect(all).not.toContain("conn_secret_123");

    // The next hour starts a new row.
    vi.setSystemTime(NOW + 61 * 60 * 1000);
    await t.fetch("/webhooks/telnyx", { method: "POST", body: "{}" });
    expect((await ofType(t, "access.webhook_signature_refused")).filter((row) => row.detail === "/webhooks/telnyx").map((row) => row.count)).toEqual([3, 1]);
  });

  it("counts API requests with a key that isn't valid, without keeping what was sent", async () => {
    const t = start();
    for (let i = 0; i < 2; i += 1) await t.fetch("/v1/connection", { method: "GET", headers: { authorization: "Bearer sel_live_madeupkey_0123456789" } });
    const refused = await ofType(t, "access.api_key_refused");
    expect(refused.reduce((sum, row) => sum + row.count, 0)).toBe(2);
    expect(refused[0]).toMatchObject({ category: "access_refused", detail: "invalid_credentials" });
    expect(JSON.stringify(refused)).not.toContain("madeupkey");
  });

  it("files a sign-in confirmation with a token that isn't genuine, by its fixed reason and never the token", async () => {
    const t = start();
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ keys: [] }), { status: 200, headers: { "content-type": "application/json" } }));
    const signedIn = t.withIdentity(person("user_x", { fva: undefined, sid: "sess_x" }));
    expect(await signedIn.action(api.signInFactors.confirm, { token: "forged.token.value" })).toMatchObject({ recorded: false });
    const [row] = await ofType(t, "sign_in.confirmation_refused");
    expect(row).toMatchObject({ category: "sign_in", severity: "warning", account: "user_x", detail: "unreadable token" });
    expect(JSON.stringify(row)).not.toContain("forged");
  });

  it("files staff changes, support sessions and refused files", async () => {
    const t = start();
    const added = await t.mutation(internal.staff.grant, { email: "ops@selestial.example", name: "Ops", role: "admin" });
    expect((await ofType(t, "staff.added"))[0]).toMatchObject({ category: "staff", actor: { kind: "console" }, subject: { table: "staff", id: added.staffId }, detail: "role=admin" });

    process.env.SUPPORT_ACCESS = "on";
    await staffWith(t, ADMIN, []);
    const { companyId } = await company(t, "owner", "Alpha Cleaning");
    const sessionId = await t.withIdentity(person(ADMIN.subject)).mutation(api.support.start, { companyId, reason: "Checking the inbox setup for the owner" });
    const [started] = await ofType(t, "support.session_started");
    expect(started).toMatchObject({ category: "support", companyId, subject: { table: "supportSessions", id: sessionId }, detail: "mode=view" });
    // Staff's typed reason stays in the session's own history.
    expect(JSON.stringify(started)).not.toContain("inbox setup");

    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["<html>"])));
    const checkId = await t.run((ctx) => ctx.db.insert("fileChecks", { storageId, companyId, source: "chat.upload", policy: "attachment", fromLink: false, declaredType: "application/pdf", size: 6, sha256: "x", status: "checking", createdAt: NOW, updatedAt: NOW }));
    await t.mutation(internal.fileChecks.settle, { checkId, status: "rejected", detected: "markup", reason: "Its contents are not a PDF." });
    expect((await ofType(t, "file.type_mismatch"))[0]).toMatchObject({ category: "files", companyId, detail: "policy=attachment · source=chat.upload · declared=application/pdf · looks=markup" });
  });
});

describe("who can read security events, and for how long", () => {
  it("staff admins see counts and rows; other staff are told it's for admins; anyone else gets Not found", async () => {
    const t = start();
    await staffWith(t, ADMIN, []);
    const { as: owner, companyId } = await company(t, "owner", "Alpha Cleaning");
    await addMember(t, owner, companyId, "dana", "office");
    await t.fetch("/webhooks/telnyx", { method: "POST", body: "{}" });

    const admin = t.withIdentity(person(ADMIN.subject));
    const view = (await admin.query(api.securityEvents.overview, {}))!;
    expect(view.countsComplete).toBe(true);
    expect(view.counts.find((row) => row.category === "permissions")!.week).toBeGreaterThan(0);
    expect(view.counts.find((row) => row.category === "access_refused")).toMatchObject({ day: 1, week: 1, warnings: 1 });
    expect(view.rows.some((row) => row.company?.name === "Alpha Cleaning")).toBe(true);
    const warnings = (await admin.query(api.securityEvents.overview, { severity: "warning" }))!;
    expect(warnings.rows.every((row) => row.severity === "warning")).toBe(true);
    const permissions = (await admin.query(api.securityEvents.overview, { category: "permissions" }))!;
    expect(permissions.rows.every((row) => row.category === "permissions")).toBe(true);

    await admin.mutation(api.staff.add, { email: "helper@example.com", name: "Helper", role: "support" });
    expect(await t.withIdentity(person("helper")).query(api.securityEvents.overview, {})).toBeNull();
    expect(await refusal(owner.query(api.securityEvents.overview, {}))).toBe("Not found.");
  });

  it("deletes events older than the retention period and keeps the rest", async () => {
    const t = start();
    await t.run(async (ctx) => {
      const base = { type: "member.removed", category: "permissions" as const, severity: "notice" as const, count: 1 };
      await ctx.db.insert("securityEvents", { ...base, firstAt: NOW - (SECURITY_RETENTION_DAYS + 1) * DAY, at: NOW - (SECURITY_RETENTION_DAYS + 1) * DAY });
      await ctx.db.insert("securityEvents", { ...base, firstAt: NOW - 30 * DAY, at: NOW - 30 * DAY });
    });
    expect(await t.mutation(internal.securityEvents.purge, {})).toBe(1);
    expect((await rows(t)).map((row) => row.at)).toEqual([NOW - 30 * DAY]);
  });
});
