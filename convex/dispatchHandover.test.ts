/**
 * @vitest-environment edge-runtime
 *
 * What people read about work the agents do in their own runs (agents/runtime/takeover.ts). That is production's default,
 * and the older checks stand aside for it. Nothing is paused then, so nothing may say it is: an agent is called paused
 * only when someone paused it. The other suites run with that default off (tests/setupBilling.ts).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv, flush, linkFor, setup } from "../tests/dispatchHarness";
import { dispatchJob } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockAgentLLM, resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { pausedLabel, pausedWords } from "./lib/authority";
import { ALL_TOOLS, type ToolCtx } from "./lib/chat/tools";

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

async function booked() {
  const s = await setup();
  await s.autonomous();
  const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
  /** The fifteen-minute check, then what the visit's task says comes next. */
  const says = async () => {
    await s.t.mutation(internal.dispatch.sweep, {});
    await flush(s.t);
    return (await s.tasks("open")).map((task) => task.nextAction);
  };
  return { ...s, jobId, says };
}

describe("what a visit says while Dispatch handles it in its own runs", { timeout: 30_000 }, () => {
  const IDLE = "Dispatch isn't working on this visit now. Offer it to a cleaner yourself, or ask Dispatch to find one.";

  it("says Dispatch is working on it while the run is going, and plainly that it isn't once the run ends", async () => {
    const s = await booked();
    expect((await s.tasks("open")).map((task) => task.nextAction)).toEqual(["Dispatch is working on this visit now."]);
    await flush(s.t);
    expect(await s.says()).toEqual([IDLE]);
  });

  it("points at Approvals while the run waits for a decision", async () => {
    const s = await booked();
    await s.allow("dispatch.request_acceptance", "propose");
    mockAgentLLM.script = [{ toolCalls: [{ name: "offer_visit", input: { jobId: s.jobId, cleanerId: s.cleaners.Lena } }] }];
    await flush(s.t);
    expect(await s.says()).toEqual(["Dispatch has a suggestion for this visit. It waits for your decision in Approvals."]);
  });

  it("doesn't call Dispatch paused after the cleaner it asked says no", async () => {
    const s = await booked();
    mockAgentLLM.script = [{ toolCalls: [{ name: "offer_visit", input: { jobId: s.jobId, cleanerId: s.cleaners.Lena } }] }, { text: "Offered it to Lena." }];
    await flush(s.t);
    await s.t.mutation(api.links.declineOffer, { token: linkFor(s.phone.Lena, "offer") });
    await flush(s.t);
    expect(await s.says()).toEqual([IDLE]);
  });

  it("still says paused when someone paused Dispatch, and stopped when every agent is stopped", async () => {
    const s = await booked();
    await flush(s.t);
    await s.as.mutation(api.companies.pauseAgent, { companyId: s.companyId, agent: "dispatch" });
    expect(await s.says()).toEqual(["Dispatch is paused. Resume Dispatch, or offer this visit to a cleaner yourself."]);
    await s.as.mutation(api.companies.resumeAgent, { companyId: s.companyId, agent: "dispatch" });
    await s.as.mutation(api.agentRuntime.setKillSwitch, { companyId: s.companyId, killed: true });
    expect(await s.says()).toEqual(["All agents are stopped. Resume them in Settings, or offer this visit to a cleaner yourself."]);
  });

  it("tells Selestial AI's chat who has the work, not that Dispatch is paused", async () => {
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
