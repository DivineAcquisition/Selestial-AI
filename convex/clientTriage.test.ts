/**
 * @vitest-environment edge-runtime
 *
 * Launch's client inbox triage (lib/clientCare/triage.ts): with Care's reading and workflows, it answers a visit
 * question from the record, passes a booking change to Dispatch, and brings everything else to a person, telling the
 * client each time. It changes nothing on a visit, a plan or the client's details, and opens no other Care action.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { careSetup, TUESDAY_10 } from "../tests/careHarness";
import { dispatchTestEnv } from "../tests/dispatchHarness";
import type { Id } from "./_generated/dataModel";
import { authorityFor } from "./lib/authority";

let undo: () => void;
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

async function onPlan(plan: "essentials" | "recruiter" | "operate") {
  const s = await careSetup();
  await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan, agentBonuses: [] }));
  return s;
}

const tasksFor = (s: Awaited<ReturnType<typeof careSetup>>, agent: string) => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.companyId === s.companyId && row.agent === agent && row.status !== "done" && row.about?.table === "careRequests"));

describe("client inbox triage on Launch", () => {
  it("answers a visit question from the booking record", async () => {
    const s = await onPlan("essentials");
    await s.visit(TUESDAY_10);
    await s.text("Has my cleaning on Tuesday been confirmed?");
    expect(s.replies().at(-1)).toContain("Your visit is booked for Tue, Mar 2 at 10:00 AM. A cleaner hasn't been confirmed for it yet.");
    const [request] = await s.requests();
    expect(request.status).toBe("resolved");
  });

  it("passes a reschedule to Dispatch and tells the client, without moving the visit or asking for an approval", async () => {
    const s = await onPlan("essentials");
    const jobId = await s.visit(TUESDAY_10);
    const before = await s.job(jobId);
    await s.text("Can we move Tuesday's cleaning to Thursday?");
    const [request] = await s.requests();
    expect(request).toMatchObject({ category: "reschedule", status: "waiting_team" });
    expect(await tasksFor(s, "dispatch")).toHaveLength(1);
    expect(s.replies().at(-1)).toMatch(/passed it to our scheduling team/);
    expect((await s.job(jobId)).startsAt).toBe(before.startsAt);
    expect(await s.pending()).toEqual([]);
  });

  it("brings a preference change to a person: no Care action is opened, and the client hears where it went", async () => {
    const s = await onPlan("essentials");
    await s.visit(TUESDAY_10);
    await s.text("Please don't clean the guest bedroom this Tuesday only");
    const [request] = await s.requests();
    expect(request).toMatchObject({ category: "preference", status: "waiting_owner" });
    expect(await s.pending()).toEqual([]);
    expect(s.replies().at(-1)).toMatch(/passed it to the team/);
  });

  it("opens only its three actions; everything else Care can do stays refused", async () => {
    const s = await onPlan("essentials");
    const level = (action: string) => s.t.run((ctx) => authorityFor(ctx, s.companyId as Id<"companies">, action));
    for (const action of ["care.answer_question", "care.acknowledge", "care.hand_off"]) expect((await level(action)).kind).toBe("level");
    for (const action of ["care.reschedule_visit", "care.update_preferences", "care.change_plan", "care.send_invoice_link", "care.apply_fee"]) expect((await level(action)).kind).toBe("unavailable");
  });
});

describe("outside Launch", () => {
  it("on Recruiter alone, a client's message is only recorded for a person, and nothing is sent", async () => {
    const s = await careSetup();
    await s.visit(TUESDAY_10);
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "recruiter", agentBonuses: [] }));
    const sent = s.replies().length;
    await s.text("Has my cleaning on Tuesday been confirmed?");
    const [request] = await s.requests();
    expect(request.status).toBe("waiting_owner");
    expect(s.replies()).toHaveLength(sent);
  });
});
