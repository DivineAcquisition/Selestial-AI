/**
 * @vitest-environment edge-runtime
 *
 * The Testing Center: every advertised action and integration has a row whose result never passes its evidence, and its
 * sandbox checks run the real handlers, leave nothing behind, can't run on production, and fail when the product does.
 */
import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { INTEGRATION_IDS, BUILT } from "./lib/integrations";
import { detectorFor } from "./lib/operations/detectors";
import { ACTIONS } from "./lib/permissionCatalog";
import { capabilityRows, resultOf } from "./lib/testing/catalog";
import { SCENARIOS } from "./lib/testing/scenarios";
import type { QueryCtx } from "./_generated/server";

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  vi.stubEnv("AGENT_LLM_PROVIDER", "mock");
  vi.stubEnv("AGENT_EVENTS_DEFAULT", "on");
});
afterEach(() => vi.unstubAllEnvs());

const staff = async (t: T) => {
  await staffWith(t, { subject: "staff-a", email: "staff-a@example.com", name: "Ops" }, []);
  return t.withIdentity(person("staff-a"));
};
const production = () => vi.stubEnv("CONVEX_CLOUD_URL", "https://stoic-gazelle-731.convex.cloud");
/** Every table a check could have written to, except the Testing Center's own and its rate limit. */
const everything = (t: T) =>
  t.run(async (ctx) => {
    const out: Record<string, number> = {};
    for (const table of ["companies", "prospects", "prospectAppointments", "demoBookings", "agentRuns", "providerBreakers", "suppressions", "agentRuntimeCompany", "acquisitionSyncJobs", "growthEvents", "metaEvents", "agentDailyUsage", "events", "messages", "aiExecutions"] as const) out[table] = (await ctx.db.query(table as "companies").collect()).length;
    const scheduled = (await ctx.db.system.query("_scheduled_functions").collect()).length;
    return { ...out, scheduled };
  });

describe("coverage", () => {
  it("has one row for everything in the permission and integration catalogs, and every test it names exists", () => {
    const rows = capabilityRows();
    expect(rows.map((row) => row.key).sort()).toEqual([...ACTIONS.map((def) => def.key), ...INTEGRATION_IDS.map((id) => `integration.${id}`)].sort());
    for (const row of rows) for (const file of row.tests) expect(existsSync(file), `${row.key}: ${file}`).toBe(true);
    expect(rows.filter((row) => row.area === "integration" && row.planned === null)).toHaveLength(BUILT.length);
  });

  it("never raises a result above its evidence", () => {
    const built = { planned: null, tests: ["a.test.ts"] };
    const seen = { environment: "production" as const, executedAt: null, failedAt: null, blocked: false, configured: true };
    expect(resultOf(built, seen)).toBe("automated_tests_only");
    expect(resultOf({ ...built, tests: [] }, seen)).toBe("configured_only");
    expect(resultOf({ ...built, tests: [] }, { ...seen, configured: false })).toBe("no_activity");
    expect(resultOf(built, { ...seen, executedAt: 5 })).toBe("verified_live");
    expect(resultOf(built, { ...seen, executedAt: 5, environment: "non_production" })).toBe("verified_sandbox");
    expect(resultOf(built, { ...seen, executedAt: 5, failedAt: 9 })).toBe("failed");
    expect(resultOf(built, { ...seen, blocked: true })).toBe("blocked");
    expect(resultOf({ ...built, planned: "Not built." }, { ...seen, executedAt: 5 })).toBe("planned");
  });
});

describe("the sandbox checks", () => {
  it.each(SCENARIOS.map((scenario) => scenario.key))("%s passes, says where it stopped short, and leaves nothing behind", async (scenario) => {
    const t = start();
    const as = await staff(t);
    const before = await everything(t);
    const { id, status } = await as.mutation(api.testingCenter.start, { scenario });
    const [run] = await as.query(api.testingCenter.history, { scenario });
    expect(run, run.reason ?? "").toMatchObject({ id, status: "passed", attempt: 0, by: "person" });
    expect(run.stages).toHaveLength(9);
    expect(status).toBe("passed");
    expect(run.stages.find((stage) => stage.key === "provider")?.state).toBe("not_applicable");
    expect(await everything(t)).toEqual(before);
  });

  it("says blocked, not failed, when this backend isn't set up for a check", async () => {
    vi.stubEnv("AGENT_EVENTS_DEFAULT", "off");
    const t = start();
    const as = await staff(t);
    expect(await as.mutation(api.testingCenter.start, { scenario: "event_once" })).toMatchObject({ status: "blocked" });
    expect((await as.query(api.testingCenter.history, { scenario: "event_once" }))[0].reason).toContain("AGENT_EVENTS_DEFAULT");
  });

  it("a check fails when the product does, is one incident, and closes when it passes again", async () => {
    const t = start();
    const as = await staff(t);
    await t.run((ctx) => ctx.db.insert("testRuns", { scenario: "cal_booking", status: "failed", environment: "sandbox", stages: [], reason: "Two prospects for one person.", startedAt: Date.now() - 1000, attempt: 0 }));
    const detector = detectorFor("provider_health");
    const findings = () =>
      t.run(async (ctx) => {
        const refs = (await detector.scan(ctx as unknown as QueryCtx, Date.now())).filter((ref) => ref.table === "testRuns");
        return (await Promise.all(refs.map((ref) => detector.evaluate(ctx as unknown as QueryCtx, ref, Date.now())))).filter(Boolean);
      });
    expect(await findings()).toEqual([expect.objectContaining({ key: "sandbox_check:cal_booking", kind: "sandbox_check_failed" })]);
    const [failed] = await as.query(api.testingCenter.history, { scenario: "cal_booking" });
    expect(await as.mutation(api.testingCenter.retry, { runId: failed.id })).toMatchObject({ status: "passed" });
    expect(await findings()).toEqual([]);
    const [passed] = await as.query(api.testingCenter.history, { scenario: "cal_booking" });
    expect(passed.attempt).toBe(1);
    // A check that passed is not replayed, and neither is the older failure behind it.
    expect(await refusal(as.mutation(api.testingCenter.retry, { runId: passed.id }))).toContain("passed");
    expect(await refusal(as.mutation(api.testingCenter.retry, { runId: failed.id }))).toContain("newer run");
  });

  it("runs nothing on production, by hand or by schedule, and still shows what is proven", async () => {
    production();
    const t = start();
    const as = await staff(t);
    expect(await refusal(as.mutation(api.testingCenter.start, { scenario: "stop_all" }))).toContain("never on the live backend");
    expect(await t.mutation(internal.testingCenter.smoke, {})).toBe(0);
    await expect(t.mutation(internal.testingCenter.attempt, { scenario: "stop_all" })).rejects.toThrow();
    const view = await as.query(api.testingCenter.overview, {});
    expect(view).toMatchObject({ environment: "production", canStart: false });
    expect(view.rows.every((row) => row.result !== "verified_live")).toBe(true);
    expect(await t.run((ctx) => ctx.db.query("testRuns").collect())).toEqual([]);
  });

  it("runs every check daily on the sandbox alone", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", "https://terrific-avocet-835.convex.cloud");
    vi.stubEnv("SANDBOX", "on");
    vi.stubEnv("SANDBOX_DEPLOYMENT", "terrific-avocet-835");
    const t = start();
    expect(await t.mutation(internal.testingCenter.smoke, {})).toBe(SCENARIOS.length);
    const rows = await t.run((ctx) => ctx.db.query("testRuns").collect());
    expect(rows).toHaveLength(SCENARIOS.length);
    expect(rows.every((row) => row.status !== "failed" && row.environment === "sandbox" && row.startedBy === undefined)).toBe(true);
  });

  it("is staff only, and a reviewer reads without running", async () => {
    const t = start();
    const { as } = await company(t, "owner-a", "Alpha Cleaning");
    expect(await refusal(as.query(api.testingCenter.overview, {}))).toBe("Not found.");
    await t.run((ctx) => ctx.db.insert("staff", { userId: "rev", email: "rev@example.com", name: "Rev", role: "reviewer", status: "active", addedAt: 0, addedBy: "console", capabilities: [] } as never));
    const reviewer = t.withIdentity(person("rev"));
    expect((await reviewer.query(api.testingCenter.overview, {})).canStart).toBe(false);
    expect(await refusal(reviewer.mutation(api.testingCenter.start, { scenario: "stop_all" }))).toBe("Not allowed.");
  });
});
