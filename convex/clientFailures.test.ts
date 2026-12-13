/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";

const NOW = Date.UTC(2026, 11, 13, 15, 0);
const MINUTE = 60 * 1000;

const signals = (t: T) => t.run((ctx) => ctx.db.query("opsSignals").collect());
const openIncidents = (t: T) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.check === "client_failures" && !row.resolvedAt));

describe("client failure reports (audit finding 07)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("keeps the kind, area and route with every identifier removed, and names no one", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const sent = await a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "inbox.read", kind: "server", route: "/app/inbox/k17abc123def456/thread?c=secret-token#x", code: "conflict" });
    expect(sent).toEqual({ recorded: true });
    const [row] = await signals(t);
    expect(row).toMatchObject({ kind: "client_failure", source: "inbox.read|server|/app/inbox/:id/thread", detail: "conflict" });
    expect(row.reporter).toMatch(/^[0-9a-f]{16}$/);
    expect(row.workspace).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(row)).not.toContain(a.companyId);
    expect(JSON.stringify(row)).not.toContain("secret-token");
  });

  it("drops a malformed report or one past the rate limit, without failing the screen", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const report = (extra: Partial<{ area: string; kind: string; route: string; code: string }>) => a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "inbox.read", kind: "server", route: "/app/inbox", ...extra });
    expect(await report({ area: "Not An Area!" })).toEqual({ recorded: false });
    expect(await report({ kind: "exploded" })).toEqual({ recorded: false });
    // A code that isn't a plain code is replaced by the kind, so no words get in.
    expect(await report({ code: "Dana's card 4242 failed" })).toEqual({ recorded: true });
    expect((await signals(t))[0].detail).toBe("server");
    for (let i = 0; i < 19; i += 1) await report({});
    expect(await report({})).toEqual({ recorded: false });
    expect(await signals(t)).toHaveLength(20);
  });

  it("opens one incident when the same server failure reaches three people, and closes it once it stops", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const manager = await addMember(t, a.as, a.companyId, "manager-a", "manager");
    const b = await company(t, "owner-b", "Beta Cleaning");
    const fail = (as: typeof a.as, companyId: typeof a.companyId) => as.mutation(api.clientFailures.report, { companyId, area: "billing.refresh", kind: "server", route: "/app/settings/billing" });

    await fail(a.as, a.companyId);
    await fail(a.as, a.companyId);
    await t.mutation(internal.operations.runCheck, { check: "client_failures" });
    // One person, however often: not an incident.
    expect(await openIncidents(t)).toHaveLength(0);

    await fail(manager, a.companyId);
    await fail(b.as, b.companyId);
    await t.mutation(internal.operations.runCheck, { check: "client_failures" });
    const [incident] = await openIncidents(t);
    expect(incident).toMatchObject({ kind: "client_failure_repeated", area: "platform", severity: "medium" });
    expect(incident.title).toContain("3 people");

    // Half an hour with no new report: the check finds it gone and closes it.
    vi.setSystemTime(NOW + 31 * MINUTE);
    await t.mutation(internal.operations.runCheck, { check: "client_failures" });
    expect(await openIncidents(t)).toHaveLength(0);
  });

  it("never opens an incident for refusals working as intended, and needs three companies for a lost connection", async () => {
    const t = start();
    const people = [];
    for (const name of ["a", "b", "c"]) people.push(await company(t, `owner-${name}`, `Company ${name}`));
    const [first, second, third] = people;
    for (const person of people) await person.as.mutation(api.clientFailures.report, { companyId: person.companyId, area: "inbox.read", kind: "limit", route: "/app/inbox" });
    await first.as.mutation(api.clientFailures.report, { companyId: first.companyId, area: "inbox.presence", kind: "network", route: "/app/inbox" });
    await second.as.mutation(api.clientFailures.report, { companyId: second.companyId, area: "inbox.presence", kind: "network", route: "/app/inbox" });
    await t.mutation(internal.operations.runCheck, { check: "client_failures" });
    expect(await openIncidents(t)).toHaveLength(0);
    await third.as.mutation(api.clientFailures.report, { companyId: third.companyId, area: "inbox.presence", kind: "network", route: "/app/inbox" });
    await t.mutation(internal.operations.runCheck, { check: "client_failures" });
    const open = await openIncidents(t);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ severity: "high", state: "needs_staff" });
  });

  it("keeps reports a week", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    await a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "inbox.read", kind: "server", route: "/app/inbox" });
    vi.setSystemTime(NOW + 6 * 24 * 60 * MINUTE);
    await t.mutation(internal.operations.runCheck, { check: "client_failures" });
    expect(await signals(t)).toHaveLength(1);
    vi.setSystemTime(NOW + 8 * 24 * 60 * MINUTE);
    await t.mutation(internal.operations.runCheck, { check: "client_failures" });
    expect(await signals(t)).toHaveLength(0);
  });
  it("shows staff the last day's failures grouped by where, with counts only, and no one else", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");
    for (const who of [a, b]) await who.as.mutation(api.clientFailures.report, { companyId: who.companyId, area: "inbox.read", kind: "server", route: "/app/inbox/k17abc123def456" });
    await a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "setup.save", kind: "network", route: "/app/setup" });
    // A day-old report is no longer counted.
    await t.run((ctx) => ctx.db.insert("opsSignals", { kind: "client_failure", source: "billing.refresh|server|/app/settings/billing", detail: "server", at: NOW - 25 * 60 * MINUTE, reporter: "0".repeat(16), workspace: "1".repeat(16) }));

    expect(await refusal(a.as.query(api.clientFailures.recent, {}))).toBeTruthy();

    await staffWith(t, { subject: "staff-ops", email: "ops@selestial.test", name: "Ops" }, []);
    const staff = t.withIdentity(person("staff-ops", { email: "ops@selestial.test" }));
    const view = await staff.query(api.clientFailures.recent, {});
    expect(view.capped).toBe(false);
    expect(view.failures).toEqual([
      expect.objectContaining({ area: "inbox.read", kind: "server", route: "/app/inbox/:id", reports: 2, people: 2, workspaces: 2 }),
      expect.objectContaining({ area: "setup.save", kind: "network", route: "/app/setup", reports: 1, people: 1, workspaces: 1 }),
    ]);
    expect(JSON.stringify(view)).not.toContain(a.companyId);
  });
});
