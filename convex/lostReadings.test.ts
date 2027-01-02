/**
 * An AI reading whose worker stopped after its credits were held. The next try used to find the same charge, take it for a
 * reading already made, and say "Already read": nobody had read the words. Each is now read once, charged once, and
 * nothing is left open. The same holds for a first try that ended with nothing because its provider was down.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CUSTOMER_PHONE, careSetup } from "../tests/careHarness";
import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { AREA, type T } from "../tests/harness";
import { qualitySetup } from "../tests/qualityHarness";
import { mail, recruiterTestEnv, setup as recruiterSetup } from "../tests/recruiterHarness";
import { retentionSetup } from "../tests/retentionHarness";
import { agentSetup, agentTestEnv, PROSPECT } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { reserveExecution } from "./lib/billing/reserve";
import { careModel, mockCareModel } from "./lib/clientCare/model";
import { mockQualityReader } from "./lib/quality/reader";
import { hiringModel } from "./lib/recruiter/model";
import { mockRetentionModel } from "./lib/retention/diagnose";
import { mockSalesModel } from "./lib/sales/model";

let undo: () => void;
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => {
  for (const name of ["RETENTION_MODEL", "QUALITY_MODEL", "CARE_MODEL", "SALES_MODEL"]) delete process.env[name];
  mockRetentionModel.read = null;
  mockQualityReader.read = null;
  mockCareModel.read = null;
  undo();
});

const MINUTE = 60_000;

/** Runs what is waiting, one step at a time, and takes the named job away the moment it is scheduled, as a restart can. Returns its arguments. */
async function stopAt(t: T, name: string): Promise<Record<string, unknown>> {
  for (let i = 0; i < 60; i += 1) {
    const jobs = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending"));
    const found = jobs.find((row) => row.name === name);
    if (found) {
      await t.run((ctx) => ctx.scheduler.cancel(found._id));
      return found.args[0] as Record<string, unknown>;
    }
    vi.advanceTimersByTime(50);
    await t.finishInProgressScheduledFunctions();
  }
  throw new Error(`${name} was never scheduled`);
}

/** Holds the credits, as the reading does just before it asks the provider. Then its worker is gone. */
const hold = (t: T, executionId: Id<"aiExecutions">) => t.action(async (ctx) => reserveExecution(ctx as never, executionId));

/** Every sweep a deployment would run over the next hour and a half. */
async function timePasses(t: T) {
  for (let i = 0; i < 9; i += 1) {
    vi.advanceTimersByTime(10 * MINUTE + 1000);
    await flush(t);
    await t.mutation(internal.retentionWork.sweep, {});
    await t.mutation(internal.qualityWork.sweep, {});
    await t.mutation(internal.clientCareWork.sweep, {});
    await t.mutation(internal.salesAgent.sweep, {});
    await t.mutation(internal.billing.sweep, {});
    await flush(t);
  }
}

const paid = (t: T, task: string) => t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.task === task));

/** One reading was charged, every other attempt ended, and no credit is still held. */
async function settledOnce(t: T, companyId: Id<"companies">, task: string, before: number) {
  const rows = await paid(t, task);
  expect(rows.filter((row) => row.state === "completed")).toHaveLength(1);
  expect(rows.filter((row) => ["pending", "reserving", "reserved"].includes(row.state))).toEqual([]);
  const charged = (await t.run((ctx) => ctx.db.query("aiExecutions").collect())).reduce((sum, row) => sum + (row.charged ?? 0), 0);
  expect(billing.remaining(billing.customerFor(`company_${companyId}`))).toBe(before - charged);
}

async function credits(t: T, companyId: Id<"companies">) {
  billing.seed(companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId });
  return billing.remaining(billing.customerFor(`company_${companyId}`));
}

describe("a reading whose worker stopped part way", () => {
  it("is made by Retention on the next try, and charged once", async () => {
    const s = await retentionSetup();
    const before = await credits(s.t, s.companyId);
    process.env.RETENTION_MODEL = "mock";
    mockRetentionModel.calls = 0;
    mockRetentionModel.read = () => ({ category: "quality_miss", areas: ["tub"] });
    const jobId = await s.completed({ scope: "A full clean of the home.\n- Bathroom: Clean the shower" });
    const { caseId } = await s.as.mutation(api.retentionAgent.openCase, { companyId: s.companyId, customerId: s.place.customerId, jobId, description: "The tub still had hair in it.", origin: "staff" });
    const { runId } = (await stopAt(s.t, "retentionWork:diagnose")) as { runId: Id<"retentionRuns"> };
    const begun = await s.t.mutation(internal.retentionWork.diagnoseBegin, { runId });
    expect(await hold(s.t, begun!.executionId)).toEqual({ ok: true });

    await timePasses(s.t);
    expect(mockRetentionModel.calls).toBe(1);
    const run = (await s.t.run((ctx) => ctx.db.get(runId)))!;
    expect(run.status).toBe("done");
    expect((await s.detail(caseId)).timeline.some((entry) => entry.text.includes("already made"))).toBe(false);
    await settledOnce(s.t, s.companyId, "retention_assessment", before);
  });

  it("is made by Quality on the next try, and charged once", async () => {
    const s = await qualitySetup();
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { reader: true } });
    const before = await credits(s.t, s.companyId);
    process.env.QUALITY_MODEL = "mock";
    mockQualityReader.calls = 0;
    mockQualityReader.read = () => ({ summary: "The customer says the shower was missed.", findings: [] });
    const jobId = await s.submitted({ checklist: [{ label: "Clean the shower", state: "done" }], after: 3 });
    await s.as.mutation(api.retentionAgent.openCase, { companyId: s.companyId, customerId: s.place.customerId, jobId, description: "The shower was not cleaned.", origin: "staff" });
    const { runId } = (await stopAt(s.t, "qualityWork:interpret")) as { runId: Id<"qualityRuns"> };
    const begun = await s.t.mutation(internal.qualityWork.interpretBegin, { runId });
    expect(await hold(s.t, begun!.executionId)).toEqual({ ok: true });

    await timePasses(s.t);
    expect(mockQualityReader.calls).toBe(1);
    expect((await s.t.run((ctx) => ctx.db.get(runId)))!).toMatchObject({ status: "done" });
    await settledOnce(s.t, s.companyId, "quality_review", before);
  });

  it("is made by Care on the next try, and charged once", async () => {
    const s = await careSetup();
    const before = await credits(s.t, s.companyId);
    process.env.CARE_MODEL = "mock";
    mockCareModel.calls = 0;
    await s.t.mutation(internal.inbound.telnyx, { eventId: "evt-lost-1", to: s.smsNumber, from: CUSTOMER_PHONE, body: "Can you tell me what time you are coming on Tuesday?", receivedAt: Date.now() });
    const { runId } = (await stopAt(s.t, "clientCareWork:read")) as { runId: Id<"careRuns"> };
    vi.setSystemTime(Date.now() + MINUTE);
    const begun = await s.t.mutation(internal.clientCareWork.begin, { runId });
    expect(await hold(s.t, begun!.executionId!)).toEqual({ ok: true });

    await timePasses(s.t);
    expect(mockCareModel.calls).toBe(1);
    const run = (await s.t.run((ctx) => ctx.db.get(runId)))!;
    expect(run).toMatchObject({ status: "done", reader: "mock" });
    expect(run.result).not.toMatch(/Billing could not be checked/);
    await settledOnce(s.t, s.companyId, "care_message_reading", before);
  });
});

describe("a reading tried again", () => {
  async function retentionReading() {
    const s = await retentionSetup();
    const before = await credits(s.t, s.companyId);
    process.env.RETENTION_MODEL = "mock";
    mockRetentionModel.calls = 0;
    mockRetentionModel.read = () => ({ category: "quality_miss", areas: ["tub"] });
    const jobId = await s.completed({ scope: "A full clean of the home.\n- Bathroom: Clean the shower" });
    await s.as.mutation(api.retentionAgent.openCase, { companyId: s.companyId, customerId: s.place.customerId, jobId, description: "The tub still had hair in it.", origin: "staff" });
    const { runId } = (await stopAt(s.t, "retentionWork:diagnose")) as { runId: Id<"retentionRuns"> };
    const begun = (await s.t.mutation(internal.retentionWork.diagnoseBegin, { runId }))!;
    return { s, before, runId, executionId: begun.executionId };
  }

  it("is made though the worker stopped while its credits were still being asked for", async () => {
    const { s, before, runId, executionId } = await retentionReading();
    await s.t.mutation(internal.billing.beginLock, { executionId });
    await timePasses(s.t);
    expect(mockRetentionModel.calls).toBe(1);
    expect((await s.t.run((ctx) => ctx.db.get(runId)))!.status).toBe("done");
    await settledOnce(s.t, s.companyId, "retention_assessment", before);
  });

  it("is charged, not given away, when the first try's hold ran out a moment before", async () => {
    const { s, before, executionId } = await retentionReading();
    expect(await hold(s.t, executionId)).toEqual({ ok: true });
    // Retention's own sweep comes before billing has closed the old hold.
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    await s.t.mutation(internal.retentionWork.sweep, {});
    for (let i = 0; i < 6; i += 1) {
      vi.advanceTimersByTime(1000);
      await flush(s.t);
    }
    await s.t.mutation(internal.billing.sweep, {});
    await flush(s.t);
    expect(mockRetentionModel.calls).toBe(1);
    const rows = await paid(s.t, "retention_assessment");
    expect(rows.map((row) => row.state)).toEqual(["expired", "completed"]);
    expect(rows[1].charged).toBe(rows[1].credits);
    await settledOnce(s.t, s.companyId, "retention_assessment", before);
  });
});

/** Asks the same thing again while the first answer is still being written, four minutes in. Returns how many were ever asked at once. */
function watched<M, A extends unknown[], R>(model: M, name: keyof M, again: () => Promise<unknown>): { most: () => number; undo: () => void } {
  const real = model[name] as unknown as (...args: A) => Promise<R>;
  let calls = 0;
  let open = 0;
  let most = 0;
  (model as Record<keyof M, unknown>)[name] = async (...args: A) => {
    calls += 1;
    open += 1;
    most = Math.max(most, open);
    if (calls === 1) {
      vi.setSystemTime(Date.now() + 4 * MINUTE);
      await again();
    }
    open -= 1;
    return real(...args);
  };
  return { most: () => most, undo: () => void ((model as Record<keyof M, unknown>)[name] = real) };
}

describe("a slow reading is not started a second time beside the first", () => {
  it("in the hiring inbox", async () => {
    undo();
    undo = recruiterTestEnv();
    vi.stubEnv("RECRUITER_MODEL", "mock");
    const r = await recruiterSetup();
    await credits(r.t, r.companyId);
    const watch = watched(hiringModel(), "interpret", () => r.t.action(internal.recruiterInbox.sync, { connectionId: r.connectionId }));
    try {
      await r.receive(mail({ from: "Chris Park <chris.park@example.test>", subject: "Application for the House Cleaner position", text: "I would like to apply for the House Cleaner position.\nChris Park" }));
      await flush(r.t);
    } finally {
      watch.undo();
      vi.unstubAllEnvs();
    }
    expect(watch.most()).toBe(1);
  });

  it("in Care", async () => {
    const s = await careSetup();
    await credits(s.t, s.companyId);
    process.env.CARE_MODEL = "mock";
    const watch = watched(careModel()!, "read", async () => {
      await s.t.mutation(internal.clientCareWork.sweep, {});
      const run = (await s.t.run((ctx) => ctx.db.query("careRuns").first()))!;
      await s.t.action(internal.clientCareWork.read, { runId: run._id });
    });
    try {
      await s.t.mutation(internal.inbound.telnyx, { eventId: "evt-slow", to: s.smsNumber, from: CUSTOMER_PHONE, body: "Can you tell me what time you are coming on Tuesday?", receivedAt: Date.now() });
      await flush(s.t);
      await flush(s.t);
    } finally {
      watch.undo();
    }
    expect(watch.most()).toBe(1);
  });
});

describe("a lead's words whose reading stopped part way", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = agentTestEnv();
  });
  afterEach(() => restore());

  it("are read by Sales on the next try, and charged once", async () => {
    const s = await agentSetup({ autonomous: true });
    const before = await credits(s.t, s.companyId);
    process.env.SALES_MODEL = "mock";
    mockSalesModel.calls = 0;
    await s.t.mutation(internal.inbound.telnyx, { eventId: "evt-lost-2", to: s.smsNumber, from: PROSPECT.phone, body: `House cleaning in ${AREA} please`, receivedAt: Date.now() });
    const args = (await stopAt(s.t, "salesAgent:run")) as { runId: Id<"salesRuns">; messageId?: Id<"salesMessages"> };
    vi.setSystemTime(Date.now() + MINUTE);
    const begun = await s.t.mutation(internal.salesAgent.begin, { runId: args.runId, messageId: args.messageId });
    expect(await hold(s.t, begun!.executionId!)).toEqual({ ok: true });

    await timePasses(s.t);
    expect(mockSalesModel.calls).toBe(1);
    expect((await s.t.run((ctx) => ctx.db.get(args.runId)))!).toMatchObject({ status: "done", reader: "mock" });
    await settledOnce(s.t, s.companyId, "sales_message_reading", before);
  });
});
