/**
 * @vitest-environment edge-runtime
 *
 * Work the agents do in their own runs (agents/runtime/takeover.ts), production's default: the older checks stand aside
 * while a run is on a record, and finish what the run left undone (agents/runtime/unfinished.ts). One offer per open
 * place, at the company's own level, whichever of the two makes it. And nothing is called paused unless someone paused
 * it. The other suites run with that default off (tests/setupBilling.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_START } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockAgentLLM, resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { pausedLabel, pausedWords } from "./lib/authority";
import { ALL_TOOLS, type ToolCtx } from "./lib/chat/tools";
import { mockOutbox } from "./lib/messaging/provider";

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
  process.env.AGENT_EVENTS_DEFAULT = "on";
  process.env.AGENT_LLM_PROVIDER = "mock";
  resetMockAgentLLM();
});
afterEach(() => {
  undo();
  delete process.env.AGENT_LLM_PROVIDER;
});

type Level = "propose" | "execute";

async function booked(level: Level = "execute", names: Parameters<typeof setup>[0] = ["Lena", "Rosa"]) {
  const s = await setup(names);
  for (const action of ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage"]) await s.allow(action, level);
  const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
  const suggest = (name: "Lena" | "Rosa") => ({ toolCalls: [{ name: "offer_visit", input: { jobId, cleanerId: s.cleaners[name] } }] });
  /** Four rounds of the fifteen-minute check. */
  const checks = async () => {
    for (let i = 0; i < 4; i += 1) {
      vi.advanceTimersByTime(15 * 60_000);
      await s.t.mutation(internal.dispatch.sweep, {});
      await flush(s.t);
    }
  };
  const name = (id: Id<"cleaners">) => Object.entries(s.cleaners).find(([, row]) => row === id)?.[0];
  /** Every offer on the visit, in order: "Lena declined". */
  const offers = async () => (await s.job(jobId)).assignments.sort((a, b) => a.offeredAt - b.offeredAt).map((row) => `${name(row.cleanerId)} ${row.status}`);
  const says = async () => [...(await s.tasks("open")).map((task) => task.nextAction), ...(await s.tasks("needs_decision")).map((task) => task.openQuestion)];
  const decline = async (who: "Lena" | "Rosa") => {
    await s.t.mutation(api.links.declineOffer, { token: linkFor(s.phone[who], "offer") });
    await flush(s.t);
  };
  const pending = () => s.as.query(api.approvals.list, { companyId: s.companyId });
  const decide = async (decision: "approved" | "changed" | "skipped") => {
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: (await pending())[0]._id, decision, ...(decision === "changed" ? { note: "I will ask someone myself." } : {}) });
    await flush(s.t);
  };
  return { ...s, jobId, suggest, checks, offers, says, decline, pending, decide };
}

describe("a visit Dispatch's own run left without a cleaner", { timeout: 30_000 }, () => {
  it("is left to the run while it works, then offered once the run ends without doing it", async () => {
    const s = await booked();
    expect(await s.offers()).toEqual([]);
    expect(await s.says()).toEqual(["Dispatch is working on this visit now."]);
    await flush(s.t);
    expect(await s.offers()).toEqual(["Lena offered"]);
    // Whoever made it, one open place has one offer.
    await s.checks();
    expect(await s.offers()).toEqual(["Lena offered"]);
    expect(mockOutbox.filter((row) => /\/c\/offer\//.test(row.body))).toHaveLength(1);
  });

  it("is offered to the next cleaner when the one the run asked says no, and comes to a person when nobody is left", async () => {
    const s = await booked();
    mockAgentLLM.script = [s.suggest("Lena"), { text: "Offered it to Lena." }];
    await flush(s.t);
    expect(await s.offers()).toEqual(["Lena offered"]);
    await s.decline("Lena");
    expect(await s.offers()).toEqual(["Lena declined", "Rosa offered"]);
    await s.decline("Rosa");
    await s.checks();
    expect(await s.offers()).toEqual(["Lena declined", "Rosa declined"]);
    expect(await s.tasks("needs_decision")).toHaveLength(1);
  });

  it("is picked up when the run fails", async () => {
    const s = await booked();
    mockAgentLLM.script = [{ error: "The provider is down." }];
    await flush(s.t);
    expect((await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).map((run) => run.status)).toEqual(["failed"]);
    expect(await s.offers()).toEqual(["Lena offered"]);
    // The run goes on by itself minutes later (agents/runtime/recover.ts). It finds the offer, and adds none.
    mockAgentLLM.script = [s.suggest("Rosa"), { text: "Somebody was already asked." }];
    vi.advanceTimersByTime(6 * 60_000);
    await flush(s.t);
    expect((await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).map((run) => [run.status, run.autoRetries])).toEqual([["done", 1]]);
    expect(await s.offers()).toEqual(["Lena offered"]);
  });

  it("still asks first where the company says so: a suggestion in Approvals, and no text", async () => {
    const s = await booked("propose");
    await flush(s.t);
    await s.checks();
    expect((await s.pending()).map((row) => row.summary)).toEqual([expect.stringMatching(/^Offer .* to Lena$/)]);
    expect(await s.offers()).toEqual([]);
    expect(mockOutbox).toHaveLength(0);
  });

  it("offers nothing while the agent is paused or every agent is stopped, and says which", async () => {
    const s = await booked();
    await s.as.mutation(api.companies.pauseAgent, { companyId: s.companyId, agent: "dispatch" });
    await flush(s.t);
    await s.checks();
    expect(await s.says()).toEqual(["Dispatch is paused. Resume Dispatch, or offer this visit to a cleaner yourself."]);
    await s.as.mutation(api.companies.resumeAgent, { companyId: s.companyId, agent: "dispatch" });
    await s.as.mutation(api.agentRuntime.setKillSwitch, { companyId: s.companyId, killed: true });
    await s.checks();
    expect(await s.says()).toEqual(["All agents are stopped. Resume them in Settings, or offer this visit to a cleaner yourself."]);
    expect(await s.offers()).toEqual([]);
  });

  it("is never offered to a cleaner a person agreed not to send there", async () => {
    const s = await booked();
    await s.t.run((ctx) => ctx.db.patch(s.jobId, { avoidCleanerIds: [s.cleaners.Lena] }));
    await flush(s.t);
    expect(await s.offers()).toEqual(["Rosa offered"]);
  });

  it("keeps to the Owner's daily limit on Dispatch's messages, and goes on the next day", async () => {
    const s = await booked();
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "dispatch", enabled: true, dailySendCap: 1 });
    await flush(s.t);
    expect(await s.offers()).toEqual(["Lena offered"]);
    await s.decline("Lena");
    await s.checks();
    expect(await s.offers()).toEqual(["Lena declined"]);
    expect(await s.says()).toEqual(["Dispatch reached today's limit on messages. It asks a cleaner tomorrow, or offer this visit to one yourself."]);
    vi.setSystemTime(Date.now() + 12 * HOUR);
    await s.t.mutation(internal.dispatch.sweep, {});
    await flush(s.t);
    expect(await s.offers()).toEqual(["Lena declined", "Rosa offered"]);
  });
});

describe("a visit booked further ahead than Dispatch looks", { timeout: 30_000 }, () => {
  const DAY = 24 * HOUR;
  const far = async () => {
    const s = await setup(["Lena"]);
    await s.allow("dispatch.request_acceptance", "execute");
    for (const cleanerId of Object.values(s.cleaners)) await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1_440 })) });
    const jobId = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START + 20 * DAY, endsAt: JOB_START + 20 * DAY + 2 * HOUR });
    await flush(s.t);
    const runs = () => s.t.run(async (ctx) => (await ctx.db.query("agentRuns").collect()).filter((row) => row.entityKey === `jobs:${jobId}`));
    const check = async (at: number) => {
      vi.setSystemTime(at);
      await s.t.mutation(internal.dispatch.sweep, {});
      await flush(s.t);
    };
    return { ...s, jobId, runs, check };
  };

  it("starts Dispatch's run once the visit is near, once, and not when it was booked", async () => {
    const s = await far();
    expect(await s.runs()).toHaveLength(0);
    expect((await s.tasks("open")).map((task) => task.nextAction)).toEqual(["Find a cleaner once the visit is within 7 days"]);
    await s.check(JOB_START + 12 * DAY);
    expect(await s.runs()).toHaveLength(0);
    await s.check(JOB_START + 13 * DAY + HOUR);
    expect(await s.runs()).toHaveLength(1);
    // The run did nothing here, so the older check finishes it, as for any visit. No second run starts.
    for (let i = 1; i < 4; i += 1) await s.check(JOB_START + 13 * DAY + HOUR + i * 15 * 60_000);
    expect(await s.runs()).toHaveLength(1);
    expect((await s.job(s.jobId)).assignments).toHaveLength(1);
  });

  it("starts no run for a visit that already has its cleaner by then", async () => {
    const s = await far();
    const assignmentId = await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId: s.jobId, cleanerId: s.cleaners.Lena, respondBy: Date.now() + HOUR, payCents: 8_000 });
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId, answer: "accepted" });
    await s.check(JOB_START + 15 * DAY);
    expect(await s.runs()).toHaveLength(0);
  });

  it("covers it all the same when the agents' own runs are off", async () => {
    const s = await far();
    process.env.AGENT_EVENTS_DEFAULT = "off";
    await s.check(JOB_START + 13 * DAY + HOUR);
    expect(await s.runs()).toHaveLength(0);
    expect((await s.job(s.jobId)).assignments).toMatchObject([{ cleanerId: s.cleaners.Lena, status: "offered" }]);
  });
});

describe("what a person decided about the run's own suggestion", { timeout: 30_000 }, () => {
  async function suggested() {
    const s = await booked("propose");
    mockAgentLLM.script = [s.suggest("Lena")];
    await flush(s.t);
    await s.checks();
    expect((await s.pending()).map((row) => row.proposal?.kind)).toEqual(["agent_runtime"]);
    expect(await s.says()).toEqual(["Dispatch has a suggestion for this visit. It waits for your decision in Approvals."]);
    return s;
  }

  it("skipped: that cleaner is not suggested again, the next one is", async () => {
    const s = await suggested();
    await s.decide("skipped");
    await s.checks();
    expect((await s.pending()).map((row) => row.summary)).toEqual([expect.stringMatching(/to Rosa$/)]);
  });

  it("changed: the visit is theirs until they hand it back", async () => {
    const s = await suggested();
    await s.decide("changed");
    await s.checks();
    expect(await s.pending()).toEqual([]);
    expect(await s.says()).toEqual(["You changed Dispatch's proposal to offer this visit to Lena. Offer the visit yourself, or hand it back to Dispatch."]);
    await s.as.mutation(api.dispatch.handBack, { companyId: s.companyId, jobId: s.jobId });
    expect(await s.pending()).toHaveLength(1);
  });

  it("changed on a crew that already has one of its cleaners: the open place is theirs all the same", async () => {
    const s = await suggested();
    await s.t.run((ctx) => ctx.db.patch(s.jobId, { requiredCrew: 2 }));
    const rosa = await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId: s.jobId, cleanerId: s.cleaners.Rosa, respondBy: Date.now() + HOUR, payCents: 5000 });
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: rosa, answer: "accepted" });
    await s.decide("changed");
    await s.checks();
    // Dispatch went on to suggest the next cleaner to someone who had just said they would ask one themselves.
    expect(await s.pending()).toEqual([]);
    expect(await s.says()).toEqual(["You changed Dispatch's proposal to offer this visit to Lena. Offer the visit yourself, or hand it back to Dispatch."]);
  });

  it("not decided in time: it waits for a person", async () => {
    const s = await suggested();
    vi.setSystemTime(Date.now() + 25 * HOUR);
    await s.t.mutation(internal.approvals.expireDue, {});
    await flush(s.t);
    await s.checks();
    expect(await s.pending()).toEqual([]);
    expect(await s.offers()).toEqual([]);
    expect(await s.says()).toEqual(["Nobody decided on offering this visit to Lena before the deadline. Offer the visit yourself, or hand it back to Dispatch."]);
  });

  it("asks nobody while a problem Dispatch raised with the visit is open", async () => {
    const s = await booked();
    mockAgentLLM.script = [{ toolCalls: [{ name: "escalate_visit", input: { jobId: s.jobId, issue: "The client may want to cancel this visit." } }] }, { text: "Told the owner." }];
    await flush(s.t);
    await s.checks();
    expect(await s.offers()).toEqual([]);
    expect(await s.says()).toEqual(["Dispatch asked you to decide about a problem with this visit. It asks no other cleaner until that is settled.", "The client may want to cancel this visit."]);
  });
});

describe("Selestial AI's chat", { timeout: 30_000 }, () => {
  it("says who has the work, not that Dispatch is paused", async () => {
    const s = await booked();
    const why = await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId))!;
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === "owner")!;
      const tool = ALL_TOOLS.find((row) => row.name === "request_dispatch_offer")!;
      const answer = await tool.preview!({ ...ctx, company, member, role: "owner", conversationId: undefined, runId: undefined, idempotencyKey: "k" } as unknown as ToolCtx, { jobId: s.jobId, cleanerId: s.cleaners.Lena });
      return answer.status === "refused" ? answer.why : answer.status;
    });
    expect(why).toBe("Dispatch does this in its own work now, so nothing was done here. Ask Dispatch in its own chat, or offer the visit yourself on the Dispatch Board.");
  });
});

it("asks the owner to check on a new applicant Recruiter handles itself, and says paused only when Recruiter is", { timeout: 30_000 }, async () => {
  const s = await setup();
  const needId = await s.as.mutation(api.hiringNeeds.create, { companyId: s.companyId, title: "Cleaner", responsibilities: "Clean homes to the checklist.", location: "Austin, TX", requiredAvailability: "Weekdays", engagement: "employee", openings: 1 });
  const add = (name: string) => s.as.mutation(api.applications.addManually, { companyId: s.companyId, needId, name, email: `${name.toLowerCase()}@example.test` });
  const next = async (id: Awaited<ReturnType<typeof add>>) => (await s.t.run((ctx) => ctx.db.get(id)))!.nextAction?.what;
  expect(await next(await add("Nadia"))).toBe("Check that Recruiter sent the application link, or send it yourself.");
  await s.as.mutation(api.companies.pauseAgent, { companyId: s.companyId, agent: "recruiter" });
  expect(await next(await add("Jerome"))).toBe("Recruiter is paused. Send the application link yourself, or resume Recruiter.");
});

it("calls an agent paused only when someone paused it", () => {
  expect(pausedWords("Sales", undefined)).toBe("Sales is paused, so it does nothing.");
  expect(pausedLabel("Sales", undefined)).toBe("Sales is paused");
  for (const by of ["run", "stop"] as const) expect(`${pausedWords("Sales", by)} ${pausedLabel("Sales", by)}`).not.toMatch(/Sales is paused/);
});
