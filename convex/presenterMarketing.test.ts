/** @vitest-environment edge-runtime */
/**
 * The presenter demo's Marketing scenario (docs/presenter/scenarios-recruiter-marketing.md): Juniper's Playbook and
 * last month's campaign are in place, and a new campaign goes from Juniper's records to a draft by Marketing, the
 * presenter's own approval and a launch the presenter records by hand. Nothing reaches an ad platform.
 */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { start, type T } from "../tests/harness";
import { playScenario, presenter, resetAs, settle, demoBackendForEachTest } from "../tests/presenterHarness";
import { PREPARED_DRAFT_NOTE, SCENARIO_CAMPAIGN } from "./lib/presenter/scenarios/marketing";

demoBackendForEachTest();

// Nothing hands the writer an answer here: on the presenter demo lib/marketing/drafter.ts gives the mock writer the
// prepared draft itself.

/** The scenario's working campaign: the one not archived, by its name. */
async function scenarioCampaign(t: T, companyId: Id<"companies">) {
  const listed = await t.withIdentity(presenter).query(api.marketing.campaigns, { companyId, view: "active" });
  const found = listed.campaigns.filter((c) => c.name === SCENARIO_CAMPAIGN);
  expect(found).toHaveLength(1);
  return found[0].id;
}

async function stateOf(t: T) {
  const session = await t.withIdentity(presenter).query(api.presenter.session, {});
  return session.scenarios.find((row) => row.id === "marketing")!;
}

/** What the presenter does on the campaign page, as the Owner, for each of their steps. */
function presenterActs(t: T, companyId: Id<"companies">) {
  const as = t.withIdentity(presenter);
  return async (step: string) => {
    // Advance never does the presenter's step: pressing it again changes nothing.
    const before = await stateOf(t);
    expect(await as.action(api.presenter.advance, { scenario: "marketing" })).toMatchObject({ moved: false });
    expect((await stateOf(t)).state!.step).toBe(before.state!.step);
    const campaignId = await scenarioCampaign(t, companyId);
    const view = await as.query(api.marketing.campaign, { companyId, campaignId });
    if (step === "approved") {
      expect(view.problems.filter((p) => p.level === "block")).toEqual([]);
      await as.mutation(api.marketing.approve, { companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision });
    }
    if (step === "launched") await as.mutation(api.marketing.markLaunched, { companyId, campaignId, externalCampaignId: "2026120801", note: "Demo: launched by hand in Google Ads." });
    await settle(t);
  };
}

describe("the Marketing scenario", () => {
  it("seeds Juniper's Playbook and last month's campaign through Marketing's own doors", { timeout: 60_000 }, async () => {
    const t = start();
    const made = await resetAs(t);
    expect(made.counts).toMatchObject({ marketingPlaybook: 1, marketingClaims: 1, marketingCampaigns: 1, marketingResultRows: 15 });
    const as = t.withIdentity(presenter);
    const setup = await as.query(api.marketing.setup, { companyId: made.companyId });
    expect(setup.setup).toMatchObject({ website: "https://juniper-cleaning.example.com", channels: ["google_search", "meta_to_booking"] });
    expect(setup.setup!.claims).toEqual([expect.objectContaining({ kind: "guarantee" })]);
    const listed = await as.query(api.marketing.campaigns, { companyId: made.companyId, view: "all" });
    expect(listed.campaigns).toHaveLength(1);
    const earlier = listed.campaigns[0];
    // Labelled as demo data, launched by a person a month ago, never read from an ad platform.
    expect(earlier.name).toMatch(/demo data/i);
    expect(earlier).toMatchObject({ state: "launched", channel: "google_search" });
    const view = await as.query(api.marketing.campaign, { companyId: made.companyId, campaignId: earlier.id });
    expect(view.campaign.launch).toMatchObject({ externalCampaignId: "2026110801", note: expect.stringMatching(/^Demo data:/) });
    expect(view.campaign.launch!.at).toBeLessThan(Date.now() - 25 * 24 * 60 * 60 * 1000);
    expect(view.campaign.platform.status).toBe("not_connected");
    const results = await t.run((ctx) => ctx.db.query("marketingResults").collect());
    expect(results).toHaveLength(15);
    expect(results.every((row) => row.source === "manual")).toBe(true);
    expect(await t.run((ctx) => ctx.db.query("googleJobs").collect())).toEqual([]);
  });

  it("plays from Juniper's records to an approved package the presenter launches by hand", { timeout: 60_000 }, async () => {
    const t = start();
    const made = await resetAs(t);
    const companyId = made.companyId;
    const as = t.withIdentity(presenter);
    const acted: string[] = [];
    const act = presenterActs(t, companyId);
    const said = await playScenario(t, "marketing", async (step) => {
      acted.push(step);
      await act(step);
    });
    expect(acted).toEqual(["approved", "launched"]);
    const state = await stateOf(t);
    expect(state.state, said.join("\n")).toMatchObject({ status: "done" });

    // The real records: Marketing's draft, labelled as prepared; the presenter's approval; the hand-recorded launch.
    const campaignId = await scenarioCampaign(t, companyId);
    const view = await as.query(api.marketing.campaign, { companyId, campaignId });
    expect(view.campaign).toMatchObject({ name: SCENARIO_CAMPAIGN, state: "launched", channel: "google_search" });
    expect(view.versions.find((v) => v.origin === "agent")!.note).toContain(PREPARED_DRAFT_NOTE);
    expect(view.approved).toMatchObject({ approvedBy: expect.any(String) });
    expect(view.campaign.launch).toMatchObject({ externalCampaignId: "2026120801", version: view.approved!.number });
    expect(view.package).toMatchObject({ platform: "google" });
    expect(view.package!.url).toContain(`utm_campaign=${view.campaign.trackingCode}`);
    expect(view.current!.stages.audience.postalCodes).toEqual(["78701", "78702", "78703", "78704", "78705"]);
    expect(view.runs[0]).toMatchObject({ kind: "campaign_draft", state: "complete" });
    // Nothing reached an ad platform: no Google job, and Selestial does not know the platform's status.
    expect(await t.run((ctx) => ctx.db.query("googleJobs").collect())).toEqual([]);
    expect(view.campaign.platform.status).toBe("not_connected");

    // Starting again archives this run's campaign and drafts a fresh one: nothing is doubled.
    await as.action(api.presenter.startScenario, { scenario: "marketing" });
    await settle(t);
    const active = await as.query(api.marketing.campaigns, { companyId, view: "active" });
    expect(active.campaigns.filter((c) => c.name === SCENARIO_CAMPAIGN)).toHaveLength(1);
    expect(active.campaigns.find((c) => c.name === SCENARIO_CAMPAIGN)!.id).not.toBe(campaignId);
    const archived = await as.query(api.marketing.campaigns, { companyId, view: "archived" });
    expect(archived.campaigns.map((c) => c.id)).toContain(campaignId);
    expect((await as.query(api.marketing.campaign, { companyId, campaignId })).campaign.state).toBe("archived");
    await as.action(api.presenter.advance, { scenario: "marketing" });
    await settle(t);
    expect((await stateOf(t)).state!.step).toBe(1);
  });

  it("waits for the presenter's approval when Marketing's draft is ready", { timeout: 60_000 }, async () => {
    const t = start();
    const made = await resetAs(t);
    const as = t.withIdentity(presenter);
    await as.action(api.presenter.startScenario, { scenario: "marketing" });
    await settle(t);
    // Marketing's draft is written, so Advance passes it and stops at the presenter's approval.
    expect(await as.action(api.presenter.advance, { scenario: "marketing" })).toMatchObject({ moved: true, words: "Done: Marketing drafted the campaign" });
    for (let i = 0; i < 3; i += 1) {
      expect(await as.action(api.presenter.advance, { scenario: "marketing" })).toMatchObject({ moved: false, done: false, words: expect.stringMatching(/^Your turn:/) });
    }
    const state = await stateOf(t);
    expect(state.steps[state.state!.step].key).toBe("approved");
    const view = await as.query(api.marketing.campaign, { companyId: made.companyId, campaignId: await scenarioCampaign(t, made.companyId) });
    expect(view.campaign.state).toBe("draft");
    expect(view.approved).toBeNull();
    expect(view.package).toBeNull();
  });
});
