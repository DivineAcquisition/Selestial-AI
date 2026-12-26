/** @vitest-environment edge-runtime */
/**
 * The presenter demo's Prospector scenario (convex/lib/presenter/scenarios/prospector.ts): Prospector finds and
 * verifies a buyer at a fictional clinic, the Owner approves the first email, a walkthrough reply goes to Sales. Every
 * provider answer comes from the demo's fictional businesses; nothing reaches Hunter, Google or a real person.
 */
import { describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { start, type T } from "../tests/harness";
import { presenter, resetAs, demoBackendForEachTest, settle } from "../tests/presenterHarness";
import { DEMO_OUTREACH } from "./presenterProspector";

// Monday, December 21, 2026, 10:00 in Austin: after Prospector's general release, inside a business's sending hours.
demoBackendForEachTest(Date.UTC(2026, 11, 21, 16, 0));

const LONG = 180_000;

async function approveReview(t: T, companyId: Id<"companies">) {
  const as = t.withIdentity(presenter);
  const pending = (await as.query(api.approvals.list, { companyId })).filter((row) => row.status === "pending" && row.action.startsWith("prospector."));
  expect(pending.length).toBeGreaterThan(0);
  for (const row of pending) await as.mutation(api.approvals.decide, { companyId, approvalId: row._id, decision: "approved" });
}

describe("the Prospector scenario", () => {
  it("finds, verifies, waits for the Owner's review, sends to the demo outbox only, and hands a walkthrough request to Sales", async () => {
    const t = start();
    const fetched = vi.fn(globalThis.fetch);
    vi.stubGlobal("fetch", fetched);
    const made = await resetAs(t);
    const as = t.withIdentity(presenter);
    await as.action(api.presenter.startScenario, { scenario: "prospector" });
    await settle(t);
    const said: string[] = [];
    const acted: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      const result = await as.action(api.presenter.advance, { scenario: "prospector" });
      said.push(result.words);
      // On a live backend time moves and the send loop runs every five minutes; here the test moves the clock and runs it.
      vi.setSystemTime(Date.now() + 60_000);
      await t.mutation(internal.prospectorSend.tick, {});
      await settle(t);
      if (result.done) break;
      if (!result.moved) {
        const session = await as.query(api.presenter.session, {});
        const state = session.scenarios.find((row) => row.id === "prospector")!;
        const step = state.steps[state.state!.step];
        if (step.who === "presenter" && !acted.includes(step.key)) {
          acted.push(step.key);
          if (step.key === "review") await approveReview(t, made.companyId);
          await settle(t);
        }
      }
    }
    const session = await as.query(api.presenter.session, {});
    const state = session.scenarios.find((row) => row.id === "prospector")!;
    expect(state.state?.step, said.join("\n")).toBe(state.steps.length);
    // Advance waited for the presenter's review and approved nothing itself.
    expect(acted).toEqual(["review"]);

    const records = await t.run(async (ctx) => {
      const own = <R extends { companyId: Id<"companies"> }>(rows: R[]) => rows.filter((row) => row.companyId === made.companyId);
      return {
        orgs: own(await ctx.db.query("prospectorOrganizations").collect()),
        contacts: own(await ctx.db.query("prospectorContacts").collect()),
        outbox: own(await ctx.db.query("presenterOutbox").collect()),
        opportunities: own(await ctx.db.query("salesOpportunities").collect()),
      };
    });
    // The clinic whose address cannot be checked is never written to.
    expect(records.contacts.find((row) => row.email?.startsWith("priya.nair@"))?.verification?.result).toBe("unknown");
    const outbound = records.outbox.filter((row) => row.direction === "outbound" && row.channel === "email" && row.purpose === "prospector_outreach");
    expect(outbound.length).toBeGreaterThan(0);
    expect(outbound.map((row) => row.address).sort()).toEqual(["dana.whitfield@mueller-family-medicine.example", "marcus.bell@seaholm-dental.example"]);
    // Handed to Sales, with a deal Sales can see.
    const handed = records.orgs.find((row) => row.owner === "sales");
    expect(handed).toBeTruthy();
    expect(records.opportunities.some((row) => row._id === handed!.opportunityId)).toBe(true);
    // Nothing left the demo: no request to a provider host.
    const hosts = fetched.mock.calls.map(([input]) => new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).hostname);
    expect(hosts.filter((host) => /hunter|google|apollo/.test(host))).toEqual([]);
    expect(DEMO_OUTREACH.endsWith(".example")).toBe(true);
    vi.unstubAllGlobals();
  }, LONG);

  it("never answers Prospector from the demo's businesses off the demo", async () => {
    delete process.env.PRESENTER_DEMO;
    delete process.env.DEMO_DEPLOYMENT;
    const { hunterStatus } = await import("./lib/prospector/providers/hunter");
    const { replyDomain } = await import("./lib/sales/replyAddress");
    const saved = process.env.HUNTER_API_KEY;
    delete process.env.HUNTER_API_KEY;
    expect(hunterStatus().state).toBe("not_configured");
    expect(replyDomain()).toBeNull();
    if (saved !== undefined) process.env.HUNTER_API_KEY = saved;
  });
});
