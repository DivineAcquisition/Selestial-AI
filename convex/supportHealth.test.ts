/**
 * Account health and diagnostics in Help & Support (docs/support/00-architecture.md, Phase 2): who sees which
 * part, that "Check again" is the Owner's or a Manager's and is rate limited, that missing or old information
 * is said plainly instead of passing as healthy, and that a request carries the status of its area: in full to
 * the Owner, without billing details to a Manager, to Selestial's team only when Office sent it.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AREA_HEALTH, incidentArea, snapshotFor, type Snapshot } from "./lib/support/health";
import { AREAS } from "./lib/support/requestCatalog";
import { addMember, company, person, refusal, start, type T } from "../tests/harness";

const NOW = Date.parse("2026-12-03T15:00:00Z");
const HOUR = 60 * 60 * 1000;

async function paid(t: T, companyId: Id<"companies">) {
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
}

async function inbox(t: T, companyId: Id<"companies">, patch: { status?: "connected" | "expired" | "error"; lastSyncAt?: number; failures?: number } = {}) {
  const owner = await t.run((ctx) => ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first());
  return t.run((ctx) =>
    ctx.db.insert("mailboxConnections", {
      companyId,
      provider: "gmail",
      address: "hiring@alpha.example",
      sources: [],
      processFrom: NOW - 24 * HOUR,
      status: patch.status ?? "connected",
      failures: patch.failures ?? 0,
      ...(patch.lastSyncAt !== undefined ? { lastSyncAt: patch.lastSyncAt } : {}),
      createdBy: owner!._id,
      createdAt: NOW - 24 * HOUR,
    }),
  );
}

function ask(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, area: "email_connection" | "billing_plan" | "imports" | "other", includeStatus?: boolean) {
  return as.mutation(api.supportRequests.create, {
    companyId,
    subject: "Something isn't right",
    description: "Agents stopped reading our hiring inbox.",
    area,
    kind: "problem",
    blocking: false,
    context: {},
    references: [],
    attachmentIds: [],
    clientKey: `key-${Math.random().toString(36).slice(2, 12)}`,
    ...(includeStatus === undefined ? {} : { includeStatus }),
  });
}

describe("Account health", () => {
  beforeEach(() => {
    // Nothing scheduled by "Check again" runs here, and no test reaches a provider.
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Health tests never reach a provider."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  test("the Owner and Managers see it; Office doesn't", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-h", "Alpha Cleaning");
    const manager = await addMember(t, owner, companyId, "manager-h", "manager");
    const office = await addMember(t, owner, companyId, "office-h", "office");

    const forOwner = await owner.query(api.supportHealth.overview, { companyId });
    expect(forOwner.rows.map((row) => row.key)).toEqual(["email", "texting", "apps", "imports", "billing", "agents", "setup"]);
    expect((await manager.query(api.supportHealth.overview, { companyId })).rows).toHaveLength(7);
    await expect(office.query(api.supportHealth.overview, { companyId })).rejects.toThrow();

    // Another company's members never read it.
    const other = await company(t, "owner-other", "Beta Cleaning");
    await expect(other.as.query(api.supportHealth.overview, { companyId })).rejects.toThrow();
  });

  test("says what's missing or old instead of calling it healthy", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-m", "Alpha Cleaning");

    // Nothing connected: neutral, never "working".
    let email = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "email")!;
    expect(email.tone).toBe("neutral");
    expect(email.summary).toBe("No inbox is connected.");
    expect(email.canCheck).toBe(false);

    // Connected but never read: no confirmation time, and flagged as old.
    const id = await inbox(t, companyId);
    email = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "email")!;
    expect(email.checkedAt).toBeNull();
    expect(email.stale).toBe(true);
    expect(email.tone).toBe("attention");

    // Read a few minutes ago: working, with the time it was confirmed.
    await t.run((ctx) => ctx.db.patch(id, { lastSyncAt: NOW - 5 * 60_000 }));
    email = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "email")!;
    expect(email).toMatchObject({ tone: "good", stale: false, checkedAt: NOW - 5 * 60_000 });

    // Read last night: still connected, but said to be older than usual.
    await t.run((ctx) => ctx.db.patch(id, { lastSyncAt: NOW - 9 * HOUR }));
    email = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "email")!;
    expect(email).toMatchObject({ tone: "attention", stale: true, summary: "Connected, but not read recently." });

    // Permission ended: a problem, with the way to fix it, and nothing to check until it's reconnected.
    await t.run((ctx) => ctx.db.patch(id, { status: "expired" }));
    email = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "email")!;
    expect(email.tone).toBe("problem");
    expect(email.fix?.label).toBe("Reconnect");
    expect(email.canCheck).toBe(false);
  });

  test("a Manager sees billing without its details; only the Owner checks billing again", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-b", "Alpha Cleaning");
    const manager = await addMember(t, owner, companyId, "manager-b", "manager");
    await paid(t, companyId);
    await t.run((ctx) => ctx.db.patch(companyId, { billingLockedAt: NOW - HOUR }));

    const forOwner = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "billing")!;
    const forManager = (await manager.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "billing")!;
    expect(forOwner.tone).toBe("problem");
    expect(forManager.tone).toBe("problem");
    expect(forManager.details).toEqual(["The Owner can see the invoice and pay it."]);
    expect(forManager.canCheck).toBe(false);
    expect(await refusal(manager.mutation(api.supportHealth.checkAgain, { companyId, key: "billing" }))).toBe("Only the Owner can check this again.");
  });

  test("Check again asks once, shows it's checking, and is rate limited", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-c", "Alpha Cleaning");
    const office = await addMember(t, owner, companyId, "office-c", "office");

    // Nothing to ask about yet.
    expect(await refusal(owner.mutation(api.supportHealth.checkAgain, { companyId, key: "email" }))).toContain("nothing Selestial can check");

    await inbox(t, companyId, { lastSyncAt: NOW - 30 * 60_000 });
    expect(await owner.mutation(api.supportHealth.checkAgain, { companyId, key: "email" })).toEqual({ asked: 1 });
    const row = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((item) => item.key === "email")!;
    expect(row).toMatchObject({ checking: true, unanswered: false });
    expect(row.askedAt! - NOW).toBeLessThan(1000);

    // No answer within the window: said plainly, never shown as confirmed.
    vi.setSystemTime(NOW + 4 * 60_000);
    const later = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((item) => item.key === "email")!;
    expect(later).toMatchObject({ checking: false, unanswered: true });

    // Office can't ask; the Owner can ask three times in fifteen minutes.
    await expect(office.mutation(api.supportHealth.checkAgain, { companyId, key: "email" })).rejects.toThrow();
    await owner.mutation(api.supportHealth.checkAgain, { companyId, key: "email" });
    await owner.mutation(api.supportHealth.checkAgain, { companyId, key: "email" });
    expect(await refusal(owner.mutation(api.supportHealth.checkAgain, { companyId, key: "email" }))).toContain("Checked a few times already");
    const checks = await t.run((ctx) => ctx.db.query("supportChecks").collect());
    expect(checks).toHaveLength(1);
    expect(Object.keys(checks[0]).sort()).toEqual(["_creationTime", "_id", "companyId", "key", "requestedAt", "requestedBy"]);
  });

  test("texting in review isn't checked on demand: Selestial already checks it", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-tx", "Alpha Cleaning");
    const row = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((item) => item.key === "texting")!;
    expect(row).toMatchObject({ tone: "neutral", canCheck: false });
    expect(await refusal(owner.mutation(api.supportHealth.checkAgain, { companyId, key: "texting" }))).toContain("nothing Selestial can check");
  });
});

describe("What account health found, as a code", () => {
  const texting = async (as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) => (await as.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "texting")!;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => void vi.useRealTimers());

  test("a registration is only called rejected when its record says so, with the reason or that none was recorded", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-rej", "Alpha Cleaning");
    expect((await texting(owner, companyId)).finding).toBeNull();
    const member = await t.run((ctx) => ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first());
    const id = await t.run((ctx) => ctx.db.insert("textingRequests", { companyId, status: "requested", phoneNumber: "+15125550100", brand: { displayName: "Alpha", companyName: "Alpha LLC", phone: "+15125550100", street: "1 Main", city: "Austin", state: "TX", postalCode: "78701", email: "owner@alpha.example", website: "https://alpha.example", vertical: "PROFESSIONAL" }, consentWording: "Reply STOP to opt out.", requestedBy: member!._id, requestedAt: NOW - HOUR }));
    const set = (patch: object) => t.run((ctx) => ctx.db.patch(id, patch));

    // In review, however long, and an unanswered or old check: never a rejection.
    expect(await texting(owner, companyId)).toMatchObject({ tone: "working", finding: null });
    await set({ status: "waiting_on_carriers", lastCheckedAt: NOW - HOUR });
    expect(await texting(owner, companyId)).toMatchObject({ tone: "working", finding: null });
    await set({ lastCheckedAt: NOW - 20 * HOUR });
    expect(await texting(owner, companyId)).toMatchObject({ tone: "attention", finding: "texting_stale" });
    // The carriers sending it back asks for a correction; it isn't Selestial's review turning it down.
    await set({ status: "needs_you", needs: { kind: "correction", words: "Fix the sample message.", fields: [], at: NOW } });
    expect((await texting(owner, companyId)).finding).toBe("texting_needs_you");

    await set({ status: "rejected", needs: undefined });
    expect(await texting(owner, companyId)).toMatchObject({ tone: "problem", finding: "texting_rejected", details: ["No reason was recorded."] });
    await set({ note: "The website has no privacy page." });
    expect((await texting(owner, companyId)).details).toEqual(["Reason: The website has no privacy page."]);
    // Submitted again and approved: nothing left to say.
    await set({ status: "active", activeAt: NOW, lastCheckedAt: NOW });
    expect(await texting(owner, companyId)).toMatchObject({ tone: "good", finding: null });
  });

  test("an inbox and a locked account name what is wrong, and clear with it", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-find", "Alpha Cleaning");
    const found = async (key: string) => (await owner.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === key)!.finding;
    const box = await inbox(t, companyId, { status: "expired" });
    expect(await found("email")).toBe("email_reconnect");
    await t.run((ctx) => ctx.db.patch(box, { status: "error", lastSyncAt: NOW }));
    expect(await found("email")).toBe("email_unreadable");
    await t.run((ctx) => ctx.db.patch(box, { status: "connected", lastSyncAt: NOW, failures: 2 }));
    expect(await found("email")).toBe("email_retrying");
    await t.run((ctx) => ctx.db.patch(box, { failures: 0 }));
    expect(await found("email")).toBeNull();

    await t.run((ctx) => ctx.db.patch(companyId, { billingLockedAt: NOW }));
    expect(await found("billing")).toBe("account_locked");
  });

  test("an open issue raises the part's tone but isn't its finding: it has its own card", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-inc", "Alpha Cleaning");
    await inbox(t, companyId, { lastSyncAt: NOW });
    await t.run((ctx) => ctx.db.insert("incidents", { key: `mailbox:${companyId}`, check: "mailboxes", kind: "mailbox_reconnect", area: "connections", companyId, severity: "high", state: "waiting_owner", title: "Inbox", impact: "x", nextAction: "x", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: NOW, lastSeenAt: NOW, lastCheckedAt: NOW, resolvedAt: 0, updatedAt: NOW }));
    const row = (await owner.query(api.supportHealth.overview, { companyId })).rows.find((item) => item.key === "email")!;
    expect(row).toMatchObject({ tone: "problem", finding: null });
    expect(row.issues).toHaveLength(1);
  });
});

describe("Account status on a request", () => {
  beforeEach(() => {
    process.env.EMAIL_PROVIDER = "mock";
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No provider is reached."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    delete process.env.EMAIL_PROVIDER;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  test("goes with a report about its area, unless the person takes it off", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-s", "Alpha Cleaning");
    await paid(t, companyId);
    await inbox(t, companyId, { status: "expired" });

    const sent = await ask(owner, companyId, "email_connection");
    const stored = await t.run((ctx) => ctx.db.get(sent.requestId));
    expect(stored!.diagnostics!.at - NOW).toBeLessThan(1000);
    expect(stored?.diagnostics?.rows.map((row) => [row.key, row.tone])).toEqual([["email", "problem"]]);
    // States and times only: no fix links, guides or anything the browser could act on.
    expect(Object.keys(stored!.diagnostics!.rows[0]).sort()).toEqual(["checkedAt", "details", "issues", "key", "label", "stale", "summary", "tone"]);

    const view = await owner.query(api.supportRequests.get, { companyId, requestId: sent.requestId });
    expect(view.request.diagnostics?.rows[0].summary).toMatch(/reconnecting/);

    const without = await ask(owner, companyId, "email_connection", false);
    expect((await t.run((ctx) => ctx.db.get(without.requestId)))?.diagnostics).toBeUndefined();

    // An area with no account parts carries none.
    const other = await ask(owner, companyId, "other");
    expect((await t.run((ctx) => ctx.db.get(other.requestId)))?.diagnostics).toBeUndefined();
  });

  test("Office's report carries it to Selestial's team only; a Manager's billing report leaves the details out", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-v", "Alpha Cleaning");
    const manager = await addMember(t, owner, companyId, "manager-v", "manager");
    const office = await addMember(t, owner, companyId, "office-v", "office");
    await paid(t, companyId);
    await inbox(t, companyId, { status: "expired" });

    // Office is told which parts go, never their state.
    const preview = await office.query(api.supportHealth.forArea, { companyId, area: "email_connection" });
    expect(preview).toEqual({ parts: [{ key: "email", label: "Email connection" }], rows: null });
    expect((await manager.query(api.supportHealth.forArea, { companyId, area: "email_connection" })).rows?.[0].tone).toBe("problem");

    const fromOffice = await ask(office, companyId, "email_connection");
    expect((await t.run((ctx) => ctx.db.get(fromOffice.requestId)))?.diagnostics?.rows).toHaveLength(1);
    expect((await office.query(api.supportRequests.get, { companyId, requestId: fromOffice.requestId })).request.diagnostics).toBeNull();
    // The Owner sees the company's requests, with the status as it was.
    expect((await owner.query(api.supportRequests.get, { companyId, requestId: fromOffice.requestId })).request.diagnostics?.rows[0].key).toBe("email");

    await t.run((ctx) => ctx.db.patch(companyId, { billingLockedAt: NOW - HOUR }));
    const billing = await ask(manager, companyId, "billing_plan");
    const stored = (await t.run((ctx) => ctx.db.get(billing.requestId)))!.diagnostics!;
    expect(stored.rows[0].details[0]).toMatch(/Paying the invoice/);
    const managerView = (await manager.query(api.supportRequests.get, { companyId, requestId: billing.requestId })).request.diagnostics!;
    expect(managerView.rows[0].details).toEqual(["The Owner sees billing details in Plan & usage."]);
  });

  test("Selestial's team sees the status at filing and now, for that company only", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-d", "Alpha Cleaning");
    await paid(t, companyId);
    const id = await inbox(t, companyId, { status: "expired" });
    const sent = await ask(owner, companyId, "email_connection");
    await t.run((ctx) => ctx.db.patch(id, { status: "connected", lastSyncAt: NOW }));

    await t.run((ctx) => ctx.db.insert("staff", { userId: "desk-h", email: "desk@selestial.test", name: "Dana Desk", role: "support", status: "active", addedAt: NOW, addedBy: "console" }));
    const desk = t.withIdentity(person("desk-h", { email: "desk@selestial.test", name: "Dana Desk" }));
    const data = await desk.query(api.supportDesk.request, { requestId: sent.requestId });
    expect(data.snapshot?.rows[0]).toMatchObject({ key: "email", tone: "problem" });
    expect(data.health.find((row) => row.key === "email")).toMatchObject({ tone: "good", checkedAt: NOW });
    // States, never message contents or customer records.
    expect(JSON.stringify(data.health)).not.toMatch(/subject|body|customer/i);
  });
});

describe("Health catalog", () => {
  test("every Help & Support area names the account parts its reports carry", () => {
    for (const area of AREAS) expect(Array.isArray(AREA_HEALTH[area]), area).toBe(true);
    expect(AREA_HEALTH.email_connection).toEqual(["email"]);
    expect(AREA_HEALTH.other).toEqual([]);
  });

  test("a request from an issue card gets the issue's area", () => {
    expect(incidentArea({ kind: "mailbox_reconnect", area: "connections" } as never)).toBe("email_connection");
    expect(incidentArea({ kind: "texting_interrupted", area: "texting" } as never)).toBe("phone_texting");
    expect(incidentArea({ kind: "billing_payment_failed", area: "billing" } as never)).toBe("billing_plan");
  });

  test("Office never reads a snapshot; a Manager reads one without billing details", () => {
    const snapshot: Snapshot = { at: NOW, rows: [{ key: "billing", label: "Plan and billing", tone: "problem", summary: "Locked.", details: ["Invoice $299"], issues: [], checkedAt: NOW, stale: false }] };
    expect(snapshotFor(snapshot, "office")).toBeNull();
    expect(snapshotFor(snapshot, "owner")).toBe(snapshot);
    expect(snapshotFor(snapshot, "manager")?.rows[0].details).toEqual(["The Owner sees billing details in Plan & usage."]);
    expect(snapshotFor(undefined, "owner")).toBeNull();
  });
});
