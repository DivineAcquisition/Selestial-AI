/** @vitest-environment edge-runtime */
/**
 * The presenter demo's Quality scenario (convex/lib/presenter/scenarios/quality.ts): a visit reported done one photo
 * short of Juniper's standard, Quality's request waiting for the Owner, the cleaner adding the photo through her
 * private link, and the review updating. Plus the background records every reset adds for Quality.
 */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { start, type T } from "../tests/harness";
import { playScenario, presenter, resetAs, settle, demoBackendForEachTest } from "../tests/presenterHarness";

demoBackendForEachTest();

/** The presenter approves the newest request to a cleaner, as they would in Approvals. Returns how many were waiting. */
async function approveQualityRequest(t: T, companyId: Id<"companies">) {
  const as = t.withIdentity(presenter);
  const pending = (await as.query(api.approvals.list, { companyId })).filter((row) => row.action === "quality.request_cleaner_evidence").sort((a, b) => b._creationTime - a._creationTime);
  expect(pending.length).toBeGreaterThan(0);
  await as.mutation(api.approvals.decide, { companyId, approvalId: pending[0]._id, decision: "approved" });
  return pending.length;
}

type Snapshot = { job: Doc<"jobs">; reviews: Doc<"qualityReviews">[]; requests: Doc<"qualityRequests">[]; photos: Doc<"evidence">[]; texts: Doc<"messages">[] };

/** The scenario's visits (made today), newest last, each with Quality's records about it. */
async function scenarioVisits(t: T, companyId: Id<"companies">, clients: string[]): Promise<Snapshot[]> {
  return t.run(async (ctx) => {
    const customers = (await ctx.db.query("customers").collect()).filter((row) => row.companyId === companyId && clients.includes(row.name));
    const jobs = (await ctx.db.query("jobs").collect()).filter((row) => row.companyId === companyId && customers.some((c) => c._id === row.customerId) && row.checklistTemplate === undefined && row.createdAt > Date.now() - 6 * 3_600_000);
    const out: Snapshot[] = [];
    for (const job of jobs.filter((row) => row.startsAt > Date.now() - 12 * 3_600_000 && row.startsAt < Date.now() + 3 * 3_600_000)) {
      const reviews = (await ctx.db.query("qualityReviews").collect()).filter((row) => row.jobId === job._id);
      const requests = (await ctx.db.query("qualityRequests").collect()).filter((row) => row.jobId === job._id);
      const photos = (await ctx.db.query("evidence").collect()).filter((row) => row.jobId === job._id);
      const texts = (await ctx.db.query("messages").collect()).filter((row) => requests.some((r) => r._id === row.qualityRequestId));
      out.push({ job, reviews, requests, photos, texts });
    }
    return out.sort((a, b) => a.job.createdAt - b.job.createdAt);
  });
}

describe("the Quality scenario", () => {
  it("asks for the missing photo, takes it through the cleaner's link, and updates the review", async () => {
    const t = start();
    const { companyId } = await resetAs(t);
    const as = t.withIdentity(presenter);
    let approvals = 0;
    const said = await playScenario(t, "quality", async (step) => {
      expect(step).toBe("approve");
      // Advance never passes the approval: nothing is texted to the cleaner until the presenter approves it.
      const again = await as.action(api.presenter.advance, { scenario: "quality" });
      expect(again).toMatchObject({ moved: false, done: false });
      expect(again.words).toContain("Your turn");
      const [waiting] = await scenarioVisits(t, companyId, ["Sofia Martinez"]);
      expect(waiting.requests.map((row) => row.status)).toEqual(["awaiting_approval"]);
      expect(waiting.reviews.filter((row) => row.status !== "superseded").at(-1)).toMatchObject({ recommendation: "request_information", completeness: { missing: 1 } });
      expect(waiting.texts).toEqual([]);
      approvals += 1;
      expect(await approveQualityRequest(t, companyId)).toBe(1);
      await settle(t);
    });
    expect(approvals).toBe(1);
    const session = await as.query(api.presenter.session, {});
    const quality = session.scenarios.find((row) => row.id === "quality")!;
    expect(quality.state, said.join("\n")).toMatchObject({ status: "done" });

    const [visit] = await scenarioVisits(t, companyId, ["Sofia Martinez"]);
    // The crew's report came through her job link: checked in, checklist done, two photos of hers, then one more
    // through the Quality link, on the visit's own record.
    expect(visit.job).toMatchObject({ status: "in_progress" });
    expect(visit.job.completionReportedAt).toBeDefined();
    expect(visit.photos.map((row) => row.kind).sort()).toEqual(["after", "after", "before"]);
    // One request, texted once with a private link, satisfied by the photo; the latest review recommends approval.
    expect(visit.requests).toHaveLength(1);
    expect(visit.requests[0]).toMatchObject({ purpose: "missing_evidence", status: "satisfied" });
    expect(visit.texts).toHaveLength(1);
    expect(visit.texts[0].body).toContain("needs one more thing from the visit");
    expect(visit.texts[0].status).not.toBe("delivered");
    const live = visit.reviews.filter((row) => row.status !== "superseded");
    expect(live.at(-1)).toMatchObject({ recommendation: "approve", completeness: { missing: 0 } });
    // The simulated text is in the demo outbox, as the cleaner would have read it.
    const outbox = await as.query(api.presenter.outbox, { limit: 200 });
    expect(outbox.some((row) => row.direction === "outbound" && row.purpose === visit.texts[0].purpose && /needs one more thing from the visit.*\/c\/quality\//.test(row.body))).toBe(true);
  });

  it("starts again with a fresh visit for the next client, leaving the earlier one as it was", async () => {
    const t = start();
    const { companyId } = await resetAs(t);
    const as = t.withIdentity(presenter);
    await as.action(api.presenter.startScenario, { scenario: "quality" });
    await settle(t);
    await as.action(api.presenter.advance, { scenario: "quality" });
    await settle(t);
    // Restarted half way: a new visit for another client; the first keeps its record and its review.
    await playScenario(t, "quality", async () => {
      // The earlier attempt's request is still in Approvals; the presenter approves the new one.
      expect(await approveQualityRequest(t, companyId)).toBe(2);
      await settle(t);
    });
    const [first, second] = await scenarioVisits(t, companyId, ["Sofia Martinez", "Amara Nwosu"]);
    expect(first.job.customerId).not.toBe(second.job.customerId);
    expect(first.requests.map((row) => row.status)).toEqual(["awaiting_approval"]);
    expect(second.requests.map((row) => row.status)).toEqual(["satisfied"]);
    const session = await as.query(api.presenter.session, {});
    expect(session.scenarios.find((row) => row.id === "quality")!.state).toMatchObject({ status: "done" });
  });

  it("seeds Juniper's standard, approved reviews of last week's visits and one open photo request", async () => {
    const t = start();
    const made = await resetAs(t);
    expect(made.counts).toMatchObject({ qualityStandards: 1, qualityReviews: 4, qualityRequests: 1 });
    await t.run(async (ctx) => {
      const standards = (await ctx.db.query("qualityStandards").collect()).filter((row) => row.companyId === made.companyId);
      expect(standards.map((row) => [row.level, row.status])).toEqual([["company", "published"]]);
      const reviews = (await ctx.db.query("qualityReviews").collect()).filter((row) => row.companyId === made.companyId);
      expect(reviews).toHaveLength(4);
      expect(reviews.every((row) => row.status === "approved" && row.decision?.outcome === "approved")).toBe(true);
      const requests = (await ctx.db.query("qualityRequests").collect()).filter((row) => row.companyId === made.companyId);
      expect(requests.map((row) => [row.purpose, row.status])).toEqual([["missing_evidence", "sent"]]);
      const job = (await ctx.db.get(requests[0].jobId))!;
      expect(job.status).toBe("completed");
      expect(job.startsAt).toBeLessThan(Date.now());
    });
    // The request went to the demo outbox, never to a provider.
    const outbox = await t.withIdentity(presenter).query(api.presenter.outbox, { limit: 200 });
    expect(outbox.filter((row) => row.body.includes("/c/quality/"))).toHaveLength(1);
  });
});
