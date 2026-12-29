/** @vitest-environment edge-runtime */
/**
 * The presenter demo's Care scenario (convex/lib/presenter/scenarios/care.ts): a client's text moves a visit through
 * Care, the Owner's approval and the cleaner's offer link, and starting it again makes a fresh visit for another client.
 */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { start, type T } from "../tests/harness";
import { playScenario, presenter, resetAs, settle, demoBackendForEachTest } from "../tests/presenterHarness";
import { CLIENTS } from "./lib/presenter/dataset";

demoBackendForEachTest();

const phoneOf = (name: string) => CLIENTS.find((row) => row.name === name)!.phone;

/** The presenter approves Care's move in Approvals. There is only ever the one. */
async function approveCareMove(t: T, companyId: Id<"companies">) {
  const as = t.withIdentity(presenter);
  const pending = (await as.query(api.approvals.list, { companyId })).filter((row) => row.action === "care.reschedule_visit");
  expect(pending).toHaveLength(1);
  await as.mutation(api.approvals.decide, { companyId, approvalId: pending[0]._id, decision: "approved" });
}

type Snapshot = { job: Doc<"jobs">; request: Doc<"careRequests">; crew: Doc<"assignments">[] };

/** Each Care request of this client, with its visit and the visit's crew. */
async function careRecords(t: T, companyId: Id<"companies">, name: string): Promise<Snapshot[]> {
  return t.run(async (ctx) => {
    const customer = (await ctx.db.query("customers").collect()).find((row) => row.companyId === companyId && row.name === name)!;
    const requests = (await ctx.db.query("careRequests").collect()).filter((row) => row.companyId === companyId && row.customerId === customer._id);
    const out: Snapshot[] = [];
    for (const request of requests) {
      const job = (await ctx.db.get(request.jobId!))!;
      const crew = (await ctx.db.query("assignments").collect()).filter((row) => row.jobId === job._id);
      out.push({ job, request, crew });
    }
    return out;
  });
}

describe("the Care scenario", () => {
  it("moves the visit through the client's texts, the Owner's approval and the cleaner's link", async () => {
    const t = start();
    const { companyId } = await resetAs(t);
    const as = t.withIdentity(presenter);
    let before: Doc<"jobs"> | null = null;
    const said = await playScenario(t, "care", async (step) => {
      expect(step).toBe("approve");
      // Advance never passes the approval: the visit has not moved until the presenter approves it.
      const again = await as.action(api.presenter.advance, { scenario: "care" });
      expect(again).toMatchObject({ moved: false, done: false });
      expect(again.words).toContain("Your turn");
      const [waiting] = await careRecords(t, companyId, "Jasmine Cole");
      before = waiting.job;
      expect(waiting.request.status).not.toBe("resolved");
      await approveCareMove(t, companyId);
      await settle(t);
    });
    const session = await as.query(api.presenter.session, {});
    expect(session.scenarios.find((row) => row.id === "care")!.state, said.join("\n")).toMatchObject({ status: "done" });

    // One request, resolved; the visit moved to the next day at the same price; the cleaner holds the new time.
    const [record] = await careRecords(t, companyId, "Jasmine Cole");
    expect(record.request).toMatchObject({ status: "resolved", category: "reschedule" });
    expect(before).not.toBeNull();
    expect(record.job.startsAt).toBeGreaterThan(before!.startsAt);
    expect(record.job.startsAt - before!.startsAt).toBeLessThan(2 * 86_400_000);
    expect(record.job.priceCents).toBe(before!.priceCents);
    expect(record.crew.filter((row) => row.status === "accepted").map((row) => row.jobStartsAt)).toEqual([record.job.startsAt]);
    expect(record.crew.some((row) => row.status === "cancelled" && row.endCause === "job_moved")).toBe(true);

    // The client's two texts came in through the texting door; Care's answers and the cleaner's new offer went
    // only to the demo outbox.
    const outbox = await as.query(api.presenter.outbox, { limit: 200 });
    const thread = outbox.filter((row) => row.address === phoneOf("Jasmine Cole"));
    expect(thread.filter((row) => row.direction === "inbound").map((row) => row.body)).toEqual([expect.stringMatching(/^[123] please$/), expect.stringContaining("Can we move")]);
    expect(thread.some((row) => row.direction === "outbound" && / open\. (?:Either|Does that) work/.test(row.body))).toBe(true);
    expect(thread.some((row) => row.direction === "outbound" && /Done, your visit is moved to .*Same service and price/.test(row.body))).toBe(true);
    expect(outbox.some((row) => row.direction === "outbound" && /the job you accepted for .+ has moved, so please don't go then/.test(row.body))).toBe(true);
    await t.run(async (ctx) => {
      const messages = (await ctx.db.query("messages").collect()).filter((row) => row.companyId === companyId);
      expect(messages.filter((row) => row.status === "delivered")).toEqual([]);
    });
  });

  it("starts again with a fresh visit for the next client, and closes the attempt left half way", async () => {
    const t = start();
    const { companyId } = await resetAs(t);
    const as = t.withIdentity(presenter);
    await as.action(api.presenter.startScenario, { scenario: "care" });
    await settle(t);
    // The first client asks and chooses; the move waits for the presenter. Then the presenter starts again.
    for (let i = 0; i < 3; i += 1) {
      await as.action(api.presenter.advance, { scenario: "care" });
      await settle(t);
    }
    expect((await as.query(api.approvals.list, { companyId })).filter((row) => row.action === "care.reschedule_visit")).toHaveLength(1);
    await playScenario(t, "care", async () => {
      await approveCareMove(t, companyId);
      await settle(t);
    });
    const [first] = await careRecords(t, companyId, "Jasmine Cole");
    const [second] = await careRecords(t, companyId, "Henry Abbott");
    // The earlier attempt was closed through Care's own Close: its visit never moved and its approval was withdrawn.
    expect(first.request.status).toBe("closed_no_action");
    expect(first.job.status).toBe("scheduled");
    expect(first.crew.filter((row) => row.status === "accepted").map((row) => row.jobStartsAt)).toEqual([first.job.startsAt]);
    expect(second.request.status).toBe("resolved");
    expect(second.job._id).not.toBe(first.job._id);
    expect(await as.query(api.approvals.list, { companyId })).toEqual([]);
  });

  it("puts Juniper's change notice in Care's Playbook at every reset", async () => {
    const t = start();
    const made = await resetAs(t);
    expect(made.counts).toMatchObject({ carePlaybook: 1 });
    const setup = await t.withIdentity(presenter).query(api.clientCare.setup, { companyId: made.companyId });
    expect(setup.settings.policy).toMatchObject({ changeNoticeHours: 24 });
  });
});
