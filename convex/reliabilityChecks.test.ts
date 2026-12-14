/**
 * @vitest-environment edge-runtime
 *
 * The staff checks for states added by the reliability work: plan payments whose outcome is unknown or slow
 * (convex/billingWorkspace.ts) and uploads held because their check didn't finish (convex/fileChecks.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, start, type T } from "../tests/harness";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const NOW = Date.UTC(2026, 11, 13, 15, 0);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const open = (t: T, check: string) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.check === check && !row.resolvedAt));
const run = (t: T, check: "plan_payments" | "file_checks" | "scheduled_functions") => t.mutation(internal.operations.runCheck, { check });

describe("staff checks for reliability states", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function payment(t: T, companyId: Id<"companies">, status: "unconfirmed" | "processing" | "done", updatedAt: number) {
    return t.run((ctx) => ctx.db.insert("billingRequests", { companyId, env: "sandbox", kind: "pay_invoice", target: "in_123", status, checks: 4, createdAt: updatedAt, updatedAt }));
  }

  it("asks staff about a plan payment still unknown after an hour, and closes once it settles", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const id = await payment(t, a.companyId, "unconfirmed", NOW - 30 * MINUTE);
    await run(t, "plan_payments");
    // reconcilePayments is still checking it with Stripe: not yet a person's job.
    expect(await open(t, "plan_payments")).toHaveLength(0);
    vi.setSystemTime(NOW + 31 * MINUTE);
    await run(t, "plan_payments");
    const [incident] = await open(t, "plan_payments");
    expect(incident).toMatchObject({ kind: "plan_payment_unconfirmed", area: "billing", severity: "high", state: "needs_staff", companyId: a.companyId });
    await t.run((ctx) => ctx.db.patch(id, { status: "done", updatedAt: Date.now() }));
    await run(t, "plan_payments");
    expect(await open(t, "plan_payments")).toHaveLength(0);
  });

  it("waits ten days on a processing bank debit before it is worth a look", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    await payment(t, a.companyId, "processing", NOW - 9 * DAY);
    await run(t, "plan_payments");
    expect(await open(t, "plan_payments")).toHaveLength(0);
    vi.setSystemTime(NOW + 2 * DAY);
    await run(t, "plan_payments");
    expect(await open(t, "plan_payments")).toEqual([expect.objectContaining({ kind: "plan_payment_processing_long", state: "waiting_provider" })]);
  });

  async function check(t: T, status: "scan_failed" | "checking" | "clean", updatedAt: number) {
    return t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"], { type: "text/plain" }));
      return ctx.db.insert("fileChecks", { storageId, source: "knowledge.upload", policy: "knowledge", fromLink: false, declaredType: "text/plain", size: 1, sha256: "x", status, attempts: 3, createdAt: updatedAt, updatedAt });
    });
  }

  it("groups uploads held after their retries into one incident, and a check that never ran into another", async () => {
    const t = start();
    await check(t, "scan_failed", NOW - HOUR);
    await check(t, "scan_failed", NOW - 2 * HOUR);
    await check(t, "checking", NOW - 10 * MINUTE);
    const stuck = await check(t, "checking", NOW - 45 * MINUTE);
    await check(t, "clean", NOW - HOUR);
    await run(t, "file_checks");
    const incidents = await open(t, "file_checks");
    expect(incidents.map((row) => row.kind).sort()).toEqual(["file_check_held", "file_check_stuck"]);
    expect(incidents.find((row) => row.kind === "file_check_held")!.title).toContain("2 uploads are held");

    await t.run((ctx) => ctx.db.patch(stuck, { status: "not_scanned", updatedAt: Date.now() }));
    await run(t, "file_checks");
    expect((await open(t, "file_checks")).map((row) => row.kind)).toEqual(["file_check_held"]);
  });
  it("opens one incident for background work that keeps failing, without copying its error, and closes an hour later", async () => {
    const t = start();
    // A task that fails each time it runs: its arguments are refused before it starts.
    const fail = () => t.run((ctx) => ctx.scheduler.runAfter(0, internal.operations.runCheck, { check: "not_a_check" as never }));
    await fail();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await run(t, "scheduled_functions");
    // Once is noise.
    expect(await open(t, "scheduled_functions")).toHaveLength(0);

    await fail();
    await fail();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await run(t, "scheduled_functions");
    const [incident] = await open(t, "scheduled_functions");
    expect(incident).toMatchObject({ kind: "scheduled_function_failing", area: "platform", state: "needs_staff", severity: "medium", occurrences: 1 });
    expect(incident.title).toContain("operations:runCheck");
    expect(incident.title).toContain("3 times");
    expect(incident.diagnostics).toContain("Error text is not copied here");
    expect(incident.diagnostics).not.toContain("not_a_check");

    vi.setSystemTime(Date.now() + 61 * MINUTE);
    await run(t, "scheduled_functions");
    expect(await open(t, "scheduled_functions")).toHaveLength(0);
  });
});
