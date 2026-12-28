/**
 * Setup outcomes that go wrong without breaking a page (lib/operations/setupHealth.ts, and first work in detectors.ts):
 * each is found from the records, reaches staff, and closes only once the record itself is right. What is waiting on the
 * Owner, or was chosen by them, is never reported.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeStripe } from "../tests/fakeStripe";
import { NOW, refusal, start, type T } from "../tests/harness";
import { activationsOf, answer, buyFromSetup, launchOnSale, newOwner, outbound, setupRow, soon, tasksOf, type Owner } from "../tests/onboardingHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Check } from "./lib/operations/catalog";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const run = (t: T, check: Check) => t.mutation(internal.operations.runCheck, { check });
const open = (t: T) => t.run((ctx) => ctx.db.query("incidents").withIndex("by_resolved_seen", (q) => q.eq("resolvedAt", 0)).collect());
const kinds = async (t: T) => (await open(t)).map((row) => row.kind).sort();
const alertsOf = (t: T) => t.run((ctx) => ctx.db.query("staffAlerts").collect());
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");

describe("setup that quietly went nowhere", () => {
  let stripe = fakeStripe();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_key");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_test_only_key");
    vi.stubEnv("EARLY_OFFER", "off");
    // The trial as it is offered today.
    vi.stubEnv("FREE_TRIAL", "on");
    stripe = fakeStripe();
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const onTrial = async (t: T): Promise<Owner> => {
    await launchOnSale(t);
    const owner = await newOwner(t, { stripe });
    await answer(owner, "sales", ["retention"], { answers: { "services.cadence": "biweekly", "pricing.path": "later" }, step: "build" });
    await buyFromSetup(t, owner);
    return owner;
  };

  it("a trial that starts, builds and has drafts to open raises nothing, then or an hour later", async () => {
    const t = start();
    const owner = await onTrial(t);
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);
    await soon(t, 120);
    expect((await setupRow(t, owner.companyId)).attempt).toMatchObject({ state: "built" });
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await run(t, "setup_health");
    await run(t, "agent_work");
    expect(await kinds(t)).toEqual([]);
  });

  it("an Owner who stopped, a plan never confirmed and a payment page left open are not failures", async () => {
    const t = start();
    await launchOnSale(t);
    const stopped = await newOwner(t, { stripe });
    await answer(stopped, "sales", []);
    const reviewing = await newOwner(t, { stripe, subject: "owner-b", name: "Second Co" });
    await answer(reviewing, "sales", [], { step: "build" });
    await reviewing.as.mutation(api.setup.startPlan, { companyId: reviewing.companyId });
    await soon(t, 3);
    vi.setSystemTime(Date.now() + 3 * 24 * HOUR);
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);
  });

  it("the plan started and the build ran out of tries: staff hear once, nothing is bought again, and it closes when the Owner builds", async () => {
    const t = start();
    const owner = await onTrial(t);
    const intentId = (await setupRow(t, owner.companyId)).attempt!.intentId;
    // As setup.continueFailed leaves it after its third try.
    await soon(t, 1);
    await t.run(async (ctx) => {
      const setup = (await ctx.db.query("companySetups").collect()).find((row) => row.companyId === owner.companyId)!;
      await ctx.db.patch(setup._id, { attempt: { ...setup.attempt!, state: "verified", verifiedAt: Date.now(), tries: 2 }, build: undefined });
      await ctx.db.patch(owner.companyId, { plan: "operate" });
    });
    await t.mutation(internal.setup.continueFailed, { companyId: owner.companyId, intentId, problem: "" });
    const bought = attaches().length;
    await run(t, "setup_health");
    await run(t, "setup_health");
    const [incident] = await open(t);
    expect(incident).toMatchObject({ kind: "setup_build_failed", companyId: owner.companyId, severity: "high", state: "needs_staff", recoveryAttempts: 3 });
    expect(await alertsOf(t)).toHaveLength(1);
    // The Owner sees a next step in their words, with nothing internal in it.
    const [card] = (await owner.as.query(api.operations.issues, { companyId: owner.companyId })).open;
    expect(card).toMatchObject({ title: "Your workspace still needs to be prepared", action: { kind: "link", href: "/app/setup?step=build" } });
    expect(JSON.stringify(card)).not.toMatch(/continueBuild|purchase [a-z0-9]{10}/);
    expect(attaches()).toHaveLength(bought);

    await owner.as.mutation(api.setup.build, { companyId: owner.companyId });
    await soon(t, 30);
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);
    expect(await activationsOf(t, owner.companyId)).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.query("incidents").collect()))[0]).toMatchObject({ resolvedBy: "system", resolution: "The condition is gone." });
  });

  it("billing accepted the trial and the company never got it: found after half an hour, and gone once access is right", async () => {
    const t = start();
    const owner = await onTrial(t);
    await soon(t, 120);
    // Autumn's copy says Operate; the company's own access was lost.
    await t.run((ctx) => ctx.db.patch(owner.companyId, { plan: undefined }));
    await run(t, "setup_health");
    expect((await open(t))[0]).toMatchObject({ kind: "setup_access_missing", area: "billing", severity: "high", state: "needs_staff" });
    // Reading billing again puts it right: no grant by hand, and the check sees it.
    await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);

    // Accepted, and setup still waiting for it.
    await t.run(async (ctx) => {
      const setup = (await ctx.db.query("companySetups").collect()).find((row) => row.companyId === owner.companyId)!;
      await ctx.db.patch(setup._id, { attempt: { ...setup.attempt!, state: "open" }, build: undefined });
      await ctx.db.patch(setup.attempt!.intentId, { updatedAt: Date.now() });
    });
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual(["setup_access_missing"]);
  });

  it("built with no work made for it is found; a build waiting on an answer, or whose draft was deleted later, is not", async () => {
    const t = start();
    const owner = await onTrial(t);
    await soon(t, 120);
    const setup = await setupRow(t, owner.companyId);
    const clear = (milestones: object) => t.run((ctx) => ctx.db.patch(setup._id, { milestones: { ...setup.milestones, ...milestones } }));
    await t.run(async (ctx) => {
      for (const table of ["activationTasks", "configOutputs"] as const) for (const row of await ctx.db.query(table).collect()) await ctx.db.delete(row._id);
    });
    vi.setSystemTime(Date.now() + 2 * HOUR);
    // It had something to open once: removing it later is the Owner's own business.
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);
    await clear({ firstUsableAt: undefined });
    await run(t, "setup_health");
    expect((await open(t))[0]).toMatchObject({ kind: "setup_no_result", severity: "high", state: "needs_staff" });
    // Work that waits for the Owner's answer isn't Selestial's failure.
    await t.run((ctx) => ctx.db.insert("configOutputs", { companyId: owner.companyId, kind: "services", state: "waiting", inputsHash: "x", records: [], notes: [], missing: [], kept: [], attempts: 1, startedBy: setup.build!.requestedBy, startedAt: Date.now(), updatedAt: Date.now() }));
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);
  });

  it("a stalled step is retried by the backend with no browser open; out of tries it reaches staff, and the Owner's retry finishes it once", async () => {
    const t = start();
    const owner = await onTrial(t);
    await soon(t, 120);
    const setup = await setupRow(t, owner.companyId);
    await t.run((ctx) => ctx.db.patch(setup._id, { milestones: { ...setup.milestones, firstUsableAt: undefined } }));
    const [task] = (await tasksOf(t, owner.companyId)).filter((row) => row.state === "ready_for_review" || row.state === "completed");
    const outputs = task.outputs.map((row) => row.ref.id);
    // Its worker vanished on the first try.
    await t.run(async (ctx) => {
      await ctx.db.patch(task.activationId, { status: "running" });
      await ctx.db.patch(task._id, { state: "working", attempts: 1, leaseUntil: Date.now() - MINUTE, finishedAt: undefined });
    });
    await t.mutation(internal.activation.sweep, {});
    expect((await t.run((ctx) => ctx.db.get(task._id)))!).toMatchObject({ state: "queued", attempts: 1 });
    await run(t, "agent_work");
    expect(await kinds(t)).toEqual([]);

    // The last try is lost too: no more by itself, and staff are told, because the company has nothing else to open.
    await t.run((ctx) => ctx.db.patch(task._id, { state: "working", attempts: 3, leaseUntil: Date.now() - MINUTE }));
    await t.mutation(internal.activation.sweep, {});
    expect((await t.run((ctx) => ctx.db.get(task._id)))!.state).toBe("failed");
    await run(t, "agent_work");
    expect((await open(t))[0]).toMatchObject({ kind: "agent_task_failed", severity: "high", state: "needs_staff" });
    expect(await alertsOf(t)).toHaveLength(1);

    await owner.as.mutation(api.activation.retry, { companyId: owner.companyId, taskId: task._id });
    await soon(t, 60);
    const again = (await t.run((ctx) => ctx.db.get(task._id)))!;
    expect(["ready_for_review", "completed"]).toContain(again.state);
    // The same records, not a second set, and nothing left the company.
    expect(again.outputs.map((row) => row.ref.id)).toEqual(outputs);
    expect(await outbound(t, owner.companyId)).toEqual([]);
    await run(t, "agent_work");
    expect(await kinds(t)).toEqual([]);
  });

  it("first work that was due and never picked up is found; work waiting behind another step is not", async () => {
    const t = start();
    const owner = await onTrial(t);
    await soon(t, 120);
    const [first, second] = await tasksOf(t, owner.companyId);
    const at = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.patch(first.activationId, { status: "running" });
      await ctx.db.patch(first._id, { state: "working", leaseUntil: at + 2 * HOUR });
      await ctx.db.patch(second._id, { state: "queued", nextRunAt: at, dependsOn: [first.template], updatedAt: at });
    });
    vi.setSystemTime(at + 40 * MINUTE);
    await run(t, "agent_work");
    expect(await kinds(t)).toEqual([]);
    await t.run((ctx) => ctx.db.patch(first._id, { state: "completed", leaseUntil: undefined }));
    await run(t, "agent_work");
    expect((await open(t))[0]).toMatchObject({ kind: "agent_task_not_started", severity: "high", state: "needs_staff" });
  });

  it("a draft that failed after its tries is found, and one that was published opens or is reported", async () => {
    const t = start();
    const owner = await onTrial(t);
    await soon(t, 120);
    const member = (await setupRow(t, owner.companyId)).build!.requestedBy;
    const draft = await t.run((ctx) => ctx.db.insert("configOutputs", { companyId: owner.companyId, kind: "agreements", state: "failed", inputsHash: "x", records: [], notes: [], missing: [], kept: [], attempts: 3, lastError: "Something went wrong while preparing this.", startedBy: member, startedAt: Date.now(), updatedAt: Date.now() }));
    await run(t, "setup_health");
    // Their other drafts are there, so it is worth fixing and wakes nobody.
    expect((await open(t))[0]).toMatchObject({ kind: "setup_draft_failed", severity: "medium" });
    expect(await alertsOf(t)).toEqual([]);
    await t.run((ctx) => ctx.db.patch(draft, { state: "done" }));
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);

    // A saved draft is not a live page: nothing is claimed for it. Marked published with no published version, it is broken.
    const page = (await t.run((ctx) => ctx.db.query("bookingExperiences").collect())).find((row) => row.companyId === owner.companyId)!;
    expect(page.status).toBe("draft");
    await t.run((ctx) => ctx.db.patch(page._id, { status: "published", publishedVersion: 1, publishedAt: Date.now() }));
    await run(t, "setup_health");
    expect((await open(t))[0]).toMatchObject({ kind: "published_form_broken", severity: "high", state: "needs_staff" });
    await t.run((ctx) => ctx.db.patch(page._id, { status: "draft", publishedVersion: undefined }));
    await run(t, "setup_health");
    expect(await kinds(t)).toEqual([]);
  });

  it("another company, and staff without the right to open workspaces, can't read the trial's diagnosis", async () => {
    const t = start();
    const owner = await onTrial(t);
    const other = await newOwner(t, { stripe, subject: "owner-b", name: "Second Co" });
    expect(await refusal(other.as.query(api.setupStatus.diagnose, { companyId: owner.companyId }))).toBe("Not found.");
    expect(await refusal(other.as.query(api.setupStatus.overview, { companyId: owner.companyId }))).toBeTruthy();
  });
});
