/**
 * @vitest-environment edge-runtime
 *
 * "Find replacement coverage" as a company's own workflow: Dispatch's own search with its own rules (skills, hours,
 * distance, travel), ten minutes each, then one client update a person approves, or a person's decision.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor } from "../tests/dispatchHarness";
import { DROP, MINUTE, oakStreet, PHONE } from "../tests/oakStreetHarness";
import { HOUR } from "../tests/harness";
import { studio } from "../tests/workflowHarness";
import { api } from "./_generated/api";
import { CALLOUT_COVER } from "./lib/workflows/custom/fixtures";

async function setup(options: Parameters<typeof oakStreet>[0] = {}) {
  const s = await oakStreet({ rule: false, ...options });
  const w = studio(s);
  await w.enable();
  const dana = await s.t.run(async (ctx) => (await ctx.db.query("customers").collect()).find((row) => row.name === "Dana Reyes")!);
  await s.t.run((ctx) => ctx.db.patch(dana._id, { phone: "+15550707070", email: "dana@example.test" }));
  for (const action of ["care.send_update"]) await s.as.mutation(api.permissions.set, { companyId: s.companyId, action, level: "execute" });
  const names = async () => (await s.offers()).map((row) => [s.nameOf(row.cleanerId), row.status]);
  const approvals = () => s.t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((row) => row.status === "pending" && row.proposal?.kind === "workflow_step"));
  return { ...s, w, names, approvals, dana };
}

describe("Own workflows: find replacement coverage", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  it("asks one cleaner at a time for ten minutes each, and confirms the first to accept", async () => {
    const s = await setup();
    await s.w.live("Find cover", CALLOUT_COVER);
    vi.setSystemTime(DROP - HOUR);
    await s.drop();
    const [run] = await s.w.runs();
    expect(run, "a run").toBeTruthy();
    expect(await s.names(), (await s.w.story(run.id)).join("\n")).toEqual([["Priya", "offered"]]);
    await s.advance(10 * MINUTE + 1000);
    expect(await s.names()).toEqual([["Priya", "expired"], ["Mia", "offered"]]);
    // Both answer at once: Priya's offer has run out, Mia's is hers.
    const answers = await Promise.allSettled([
      s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONE.Priya, "offer") }),
      s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONE.Mia, "offer") }),
    ]);
    expect(answers.filter((row) => row.status === "fulfilled" && row.value.status === "accepted")).toHaveLength(1);
    await flush(s.t);
    const accepted = (await s.offers()).filter((row) => row.status === "accepted");
    expect(accepted).toHaveLength(1);
    // The client hears once, and only after a person approved it.
    const [approval] = await s.approvals();
    expect(approval, (await s.w.story(run.id)).join("\n")).toBeTruthy();
    expect(await s.w.messages()).toHaveLength(0);
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
    await flush(s.t);
    const messages = await s.w.messages();
    expect(messages).toHaveLength(1);
    expect(messages[0].body).toContain("9:00");
    expect((await s.w.runs())[0].status).toBe("completed");
  });

  it("gives a person the visit when everyone was asked, and never a second search beside it", async () => {
    const s = await setup({ others: ["Priya"] });
    await s.w.live("Find cover", CALLOUT_COVER);
    vi.setSystemTime(DROP - HOUR);
    await s.drop();
    await s.advance(10 * MINUTE + 1000);
    await s.advance(10 * MINUTE);
    await s.advance(3 * HOUR);
    const [run] = await s.w.runs();
    expect(await s.w.messages()).toHaveLength(0);
    expect((await s.w.story(run.id)).join("\n")).toMatch(/Nobody can cover|person/i);
    const offered = (await s.offers()).map((row) => s.nameOf(row.cleanerId));
    expect(offered).toEqual(["Priya"]);
    const tasks = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.title === "Nobody can cover this visit yet"));
    expect(tasks).toHaveLength(1);
  });

  it("goes to a person, not to nobody, when the workflow is stopped mid-search", async () => {
    const s = await setup();
    const id = await s.w.live("Find cover", { ...CALLOUT_COVER, start: "pause", steps: [{ id: "pause", kind: "wait", wait: { amount: 5, unit: "minutes" }, next: "find" }, ...CALLOUT_COVER.steps] });
    vi.setSystemTime(DROP - HOUR);
    await s.drop();
    expect(await s.names()).toEqual([]);
    await s.w.control(id, "stop");
    await flush(s.t);
    await s.advance(30 * MINUTE);
    const tasks = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => ["open", "waiting", "needs_decision"].includes(row.status)));
    expect(tasks.length).toBeGreaterThan(0);
  });

  it("does nothing new with the switch off: Dispatch covers as it always did", async () => {
    const s = await setup();
    await s.w.live("Find cover", CALLOUT_COVER);
    await s.w.enable(false);
    vi.setSystemTime(DROP - HOUR);
    await s.drop();
    expect(await s.w.runs()).toHaveLength(0);
    expect(await s.names()).toEqual([["Priya", "offered"]]);
  });
});
