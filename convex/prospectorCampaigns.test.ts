/**
 * Prospector campaigns, from a draft to a booked walkthrough (docs/prospector/05-campaigns.md).
 *
 * Every provider, website and mailbox here is a fixture on a `.example` or `.test` domain (tests/prospectorFixtures.ts,
 * tests/fakeGoogle.ts): no test reaches Hunter, Gmail, a real website or a real person, and billing runs against the
 * Autumn stand-in and the fixture rate card. Nothing here sends a real email or spends real credits.
 */
import { writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { billing } from "../tests/setupBilling";
import { addMember, company, drainScheduled, refusal, runSteps, start, TEST_LINK_SECRET, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { fixtures, page, prospectorTransport, type Fixtures } from "../tests/prospectorFixtures";
import { fakeGoogle } from "../tests/fakeGoogle";
import type { InboxPurpose } from "./lib/recruiter/schema";
import { authorityFor } from "./lib/authority";
import { PROSPECTOR_TOOLS } from "./lib/chat/prospectorTools";
import { offeredMailboxOf, outreachMailboxOf } from "./lib/prospector/mailbox";
import { placesFor } from "./lib/prospector/places";
import { pricingFor } from "./lib/prospector/service";
import { TOOL_BY_NAME } from "./lib/chat/tools";
import { stateFact } from "./lib/setup/facts";
import { mockAgentLLM, resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { linkToken } from "./lib/sales/links";
import { setProspectorTransportForTests } from "./lib/prospector/providers/transport";
import { seal } from "./lib/recruiter/secrets";
import { blankSpec } from "./lib/services/spec";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 11)));
const ENV = {
  GOOGLE_CLIENT_ID: "client-id.apps.test",
  GOOGLE_CLIENT_SECRET: "client-secret-not-real",
  MAILBOX_TOKEN_KEY: KEY,
  CONVEX_SITE_URL: "https://deployment.convex.site.test",
  APP_ORIGIN: "https://app.selestial.test",
  LINK_ORIGIN: "https://app.selestial.test",
  ACTION_LINK_SECRET: TEST_LINK_SECRET,
  HUNTER_API_KEY: "hunter-fixture-key",
  HUNTER_PLATFORM_USE: "approved",
  SALES_REPLY_DOMAIN: "reply.selestial.test",
};
const OUTREACH = "outreach@juniper-cleaning.example";
// Monday 1 March 2027, 10:00 in Austin: inside sending hours where every fixture business is.
const MONDAY_10AM = Date.UTC(2027, 2, 1, 16, 0);
const AREAS = ["78701", "78702", "78703"];

async function setup(t: T, subject = "owner-c", name = "Juniper Commercial Cleaning", commercial = true) {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "expand", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: AREAS } });
  });
  await owner.as.mutation(api.compliance.updateIdentity, { companyId: owner.companyId, tradingName: name, address: { line1: "100 Congress Ave", city: "Austin", region: "TX", postalCode: "78701", country: "US" } });
  if (commercial) await publish(owner.as, owner.companyId, homeSpec({ ...blankSpec("commercial"), name: "Office cleaning", summary: "Offices and clinics.", category: "commercial", pricing: { method: "custom_quote", fromCents: 25000, laborMinutes: null } }));
  return { t, ...owner };
}
type S = Awaited<ReturnType<typeof setup>>;

describe("Prospector · campaigns", () => {
  let t: T;
  let fx: Fixtures;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MONDAY_10AM);
    t = start();
    fx = fixtures();
    setProspectorTransportForTests(prospectorTransport(fx));
    Object.assign(process.env, ENV);
    vi.stubGlobal("fetch", fakeGoogle({ email: OUTREACH }).fetch);
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setProspectorTransportForTests(null);
    for (const key of Object.keys(ENV)) delete process.env[key];
  });

  /** Two offices in the area, each with one verified buyer of cleaning. */
  function twoOffices() {
    fx.discover = [
      { domain: "maple-offices.example", organization: "Maple Offices" },
      { domain: "cedar-suites.example", organization: "Cedar Suites" },
    ];
    fx.companies = {
      "maple-offices.example": { name: "Maple Offices", street: "200 Lamar Blvd", city: "Austin", state: "TX", postalCode: "78701", employees: 40 },
      "cedar-suites.example": { name: "Cedar Suites", city: "Austin", state: "TX", postalCode: "78702", employees: 25 },
    };
    fx.people = {
      "maple-offices.example": [{ first: "Jordan", last: "Reyes", email: "jordan.reyes@maple-offices.example", position: "Facilities Manager" }],
      "cedar-suites.example": [{ first: "Avery", last: "Kim", email: "avery.kim@cedar-suites.example", position: "Office Manager" }],
    };
    fx.verify = { "jordan.reyes@maple-offices.example": "valid", "avery.kim@cedar-suites.example": "valid" };
    fx.sites["maple-offices.example"] = { home: page("Maple Offices", "Office space downtown.") };
    fx.sites["cedar-suites.example"] = { home: page("Cedar Suites", "Executive suites.") };
  }

  async function connectOutreach(s: S, over: { purposes?: InboxPurpose[]; canSend?: boolean } = {}) {
    return t.run(async (ctx) => {
      const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
      const connectionId = await ctx.db.insert("mailboxConnections", { companyId: s.companyId, provider: "gmail", address: OUTREACH, sources: [], processFrom: Date.now(), status: "connected", failures: 0, canSend: over.canSend ?? true, purposes: over.purposes ?? ["outreach"], createdBy: owner._id, createdAt: Date.now() });
      await ctx.db.insert("mailboxCredentials", { companyId: s.companyId, connectionId, sealedRefreshToken: (await seal("refresh-secret-token", connectionId))!, scopes: ["https://www.googleapis.com/auth/gmail.send"], createdAt: Date.now() });
      return connectionId;
    });
  }

  async function settle(runId: Id<"prospectorRuns">) {
    for (let i = 0; i < 80; i += 1) {
      await drainScheduled(t);
      const run = await t.run((ctx) => ctx.db.get(runId));
      if (run && run.status !== "queued" && run.status !== "running") return run;
    }
    throw new Error("The batch never settled.");
  }

  const view = (s: S, id: Id<"prospectorCampaigns">) => s.as.query(api.prospectorCampaigns.campaign, { companyId: s.companyId, id });
  const sequences = () => t.run((ctx) => ctx.db.query("prospectorSequences").collect());
  const campaignRow = (id: Id<"prospectorCampaigns">) => t.run(async (ctx) => (await ctx.db.get(id))!);

  /** A draft campaign for offices, its search run and its businesses chosen: everything before the Owner's approval. */
  async function readyToApprove(s: S, ask: "walkthrough" | "quote" = "quote") {
    twoOffices();
    const id = await s.as.mutation(api.prospectorCampaigns.create, { companyId: s.companyId, name: "Austin offices" });
    const before = await view(s, id);
    await s.as.mutation(api.prospectorCampaigns.saveWho, { companyId: s.companyId, id, name: "Austin offices", source: "find", targets: ["office"], roles: before!.roles, places: ["Austin, TX"], exclusions: [], next: true });
    const { runId } = await s.as.mutation(api.prospectorCampaigns.findBusinesses, { companyId: s.companyId, id, count: 5, creditCeiling: 40, acknowledged: true });
    await settle(runId);
    const audience = await s.as.query(api.prospectorCampaigns.audience, { companyId: s.companyId, id, bucket: "ready" });
    await s.as.mutation(api.prospectorCampaigns.choose, { companyId: s.companyId, id, organizationIds: audience.rows.map((r) => r.id) });
    await s.as.mutation(api.prospectorCampaigns.saveAsk, { companyId: s.companyId, id, ask, guidance: "", next: true });
    const prepared = await s.as.mutation(api.prospectorCampaigns.prepareDrafts, { companyId: s.companyId, id });
    return { id, runId, ready: audience.rows, prepared };
  }

  it("uses all of what the Owner authorized for a search, and not one credit more", async () => {
    const s = await setup(t);
    const names = ["maple", "cedar", "birch", "alder", "aspen", "elm", "fir", "hazel", "linden", "oak"].map((tree) => ({ tree, domain: `${tree}-offices.example`, name: `${tree[0]!.toUpperCase()}${tree.slice(1)} Offices` }));
    fx.discover = names.map(({ domain, name }) => ({ domain, organization: name }));
    fx.companies = Object.fromEntries(names.map(({ domain, name }) => [domain, { name, city: "Austin", state: "TX", postalCode: "78701", employees: 30 }]));
    fx.people = Object.fromEntries(names.map(({ domain }) => [domain, [{ first: "Jordan", last: "Reyes", email: `jordan@${domain}`, position: "Facilities Manager" }]]));
    fx.verify = Object.fromEntries(names.map(({ domain }) => [`jordan@${domain}`, "valid" as const]));
    for (const { domain, name } of names) fx.sites[domain] = { home: page(name, "Office space.") };
    const id = await s.as.mutation(api.prospectorCampaigns.create, { companyId: s.companyId, name: "Austin offices" });
    const before = await view(s, id);
    await s.as.mutation(api.prospectorCampaigns.saveWho, { companyId: s.companyId, id, name: "Austin offices", source: "find", targets: ["office"], roles: before!.roles, places: ["Austin, TX"], exclusions: [], next: true });
    // Ten businesses found through to an address would take fifty. Thirty were authorized.
    const { runId } = await s.as.mutation(api.prospectorCampaigns.findBusinesses, { companyId: s.companyId, id, count: 10, creditCeiling: 30, acknowledged: true });
    const run = await settle(runId);
    const receipts = (await t.run((ctx) => ctx.db.query("prospectorReceipts").collect())).filter((row) => row.runId === runId);
    const used = receipts.reduce((sum, row) => sum + row.credits, 0);
    // It stops only when the next step no longer fits. Before January 2, 2027 it stopped at about fifteen.
    expect(used).toBeLessThanOrEqual(30);
    expect(used).toBeGreaterThanOrEqual(29);
    expect(run.blockedReason).toMatch(/reached the 30 credits you authorized/);
  });

  it("drafts, searches within an approved ceiling and writes to no one before the Owner approves", async () => {
    const s = await setup(t);
    const manager = await addMember(t, s.as, s.companyId, "manager-c", "manager");
    const id = await manager.mutation(api.prospectorCampaigns.create, { companyId: s.companyId, name: "Austin offices" });
    // A manager drafts; only the Owner approves paid work.
    expect(await refusal(manager.mutation(api.prospectorCampaigns.findBusinesses, { companyId: s.companyId, id, count: 5, creditCeiling: 40, acknowledged: true }))).toBe("Not allowed.");
    // The ceiling covers at least one business and no more than this month's limit.
    expect(await refusal(s.as.mutation(api.prospectorCampaigns.findBusinesses, { companyId: s.companyId, id, count: 5, creditCeiling: 1, acknowledged: true }))).toMatch(/Authorize at least/);
    expect(await refusal(s.as.mutation(api.prospectorCampaigns.findBusinesses, { companyId: s.companyId, id, count: 5, creditCeiling: 1_000_000, acknowledged: true }))).toMatch(/credits left/);
    // A draft changed no permission.
    expect(await t.run((ctx) => authorityFor(ctx, s.companyId, "prospector.send_outreach"))).toMatchObject({ kind: "level", level: "propose" });

    const { id: campaignId, runId, ready, prepared } = await readyToApprove(s);
    expect(prepared).toMatchObject({ made: 2, problems: [] });
    expect((await t.run((ctx) => ctx.db.get(runId)))!).toMatchObject({ campaignId: expect.anything(), creditCeiling: 40 });
    expect(ready.map((r) => r.name).sort()).toEqual(["Cedar Suites", "Maple Offices"]);
    // Research ran, nothing was written to anyone and the permission is unchanged.
    expect(await sequences()).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.query("prospectorSettings").collect()))[0]).toMatchObject({ status: "active", campaignsAt: expect.any(Number) });
    expect(await t.run((ctx) => authorityFor(ctx, s.companyId, "prospector.send_outreach"))).toMatchObject({ kind: "level", level: "propose" });
    const drafts = await s.as.query(api.prospectorCampaigns.drafts, { companyId: s.companyId, id: campaignId });
    expect(drafts!.emails.length).toBeGreaterThan(0);
    for (const email of drafts!.emails) {
      // Plain text, a link Selestial made and nothing else: no tracking, no personal details in it.
      expect(email.body).not.toMatch(/<img|bit\.ly|utm_/i);
      const urls = email.body.match(/https?:\/\/\S+/g) ?? [];
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) {
        // Only Selestial's own visit link and the existing opt-out link: nothing a model made up.
        expect(/^https:\/\/app\.selestial\.test\/c\/visit\/[\w.-]+$|^https:\/\/deployment\.convex\.site\.test\/prospector\/unsubscribe\?t=\w+$/.test(url)).toBe(true);
        expect(url).not.toMatch(/jordan|reyes|avery|maple|cedar|%40|@/i);
      }
    }
  });

  it("keeps a person's own words, reads the business they choose first, leaves one out and sets the pace", async () => {
    const s = await setup(t);
    const { id, ready } = await readyToApprove(s);
    const args = { companyId: s.companyId, id };
    // The first emails are written for a sample; one of those is edited, the other business is left out.
    const written = await t.run(async (ctx) => (await ctx.db.query("prospectorDrafts").collect()).filter((row) => row.campaignId === id));
    const second = ready.find((row) => row.id === written[0]!.organizationId);
    const first = ready.find((row) => row.id !== second!.id);
    await s.as.mutation(api.prospectorCampaigns.chooseFirst, { ...args, organizationId: second!.id });
    expect((await campaignRow(id)).firstOrganizationId).toBe(second!.id);

    const draftOf = (organizationId: Id<"prospectorOrganizations">) => t.run(async (ctx) => (await ctx.db.query("prospectorDrafts").collect()).find((row) => row.campaignId === id && row.organizationId === organizationId)!);
    const draft = await draftOf(second!.id);
    const parts = { subject: draft.subject, opening: draft.opening, offer: draft.offer, closing: draft.closing };
    expect(await s.as.mutation(api.prospectorCampaigns.editDraft, { ...args, organizationId: second!.id, ...parts })).toEqual({ changed: false });
    const version = (await campaignRow(id)).version;
    expect(await s.as.mutation(api.prospectorCampaigns.editDraft, { ...args, organizationId: second!.id, ...parts, subject: "Evening cleaning in Austin" })).toEqual({ changed: true });
    expect(await draftOf(second!.id)).toMatchObject({ subject: "Evening cleaning in Austin", edited: true });
    expect((await campaignRow(id)).version).toBeGreaterThan(version);

    await s.as.mutation(api.prospectorCampaigns.exclude, { ...args, organizationIds: [first!.id], reason: "We clean next door." });
    const places = () => t.run(async (ctx) => (await ctx.db.query("prospectorEnrollments").collect()).filter((row) => row.campaignId === id && row.organizationId === first!.id));
    expect(await places()).toMatchObject([{ state: "excluded", reason: "We clean next door." }]);
    await s.as.mutation(api.prospectorCampaigns.exclude, { ...args, organizationIds: [first!.id], undo: true });
    expect(await places()).toEqual([]);

    await s.as.mutation(api.prospectorCampaigns.goTo, { ...args, step: "when" });
    expect((await campaignRow(id)).step).toBe("when");
    const { schedule, keepFinding } = await campaignRow(id);
    await s.as.mutation(api.prospectorCampaigns.saveWhen, { ...args, schedule: { ...schedule, dailyNew: 5, followUps: 1, followUpDays: [4] }, reviewMode: "every_email", keepFinding });
    expect(await campaignRow(id)).toMatchObject({ reviewMode: "every_email", schedule: { dailyNew: 5, followUps: 1, followUpDays: [4] } });
    // A paid search every week is the Owner's to turn on.
    const manager = await addMember(t, s.as, s.companyId, "manager-c", "manager");
    expect(await refusal(manager.mutation(api.prospectorCampaigns.saveWhen, { ...args, schedule, reviewMode: "every_email", keepFinding: { on: true, weeklyTarget: 5 } }))).toMatch(/Only the Owner/);
  });

  it("starts only on the exact version the Owner approved, one live campaign at a time", async () => {
    const s = await setup(t);
    const { id } = await readyToApprove(s);
    let campaign = await view(s, id);
    // No mailbox: the approval is refused and nothing is enrolled.
    expect(await refusal(s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: campaign!.review.hash }))).toMatch(/Nothing was approved/);
    await connectOutreach(s);
    campaign = await view(s, id);
    expect(await refusal(s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: "stale" }))).toMatch(/Something changed/);
    const manager = await addMember(t, s.as, s.companyId, "manager-c", "manager");
    expect(await refusal(manager.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: campaign!.review.hash }))).toBe("Not allowed.");
    expect(await sequences()).toHaveLength(0);

    expect(await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: campaign!.review.hash })).toEqual({ already: false });
    // A second click is the same approval.
    expect(await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: campaign!.review.hash })).toEqual({ already: true });
    await drainScheduled(t);
    const threads = await sequences();
    expect(threads).toHaveLength(2);
    expect(threads.every((row) => row.campaignId === id)).toBe(true);
    expect(await t.run((ctx) => authorityFor(ctx, s.companyId, "prospector.send_outreach"))).toMatchObject({ kind: "level", level: "execute_and_report" });
    expect((await campaignRow(id)).approval).toMatchObject({ recipients: 2, version: (await campaignRow(id)).version });

    // Another campaign can be drafted but not started while this one is live.
    const other = await s.as.mutation(api.prospectorCampaigns.create, { companyId: s.companyId, name: "Clinics" });
    const otherView = await view(s, other);
    expect(await refusal(s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id: other, hash: otherView!.review.hash }))).toMatch(/Only one campaign sends at a time/);
  });

  it("goes on finding matches each week for the campaign that asked for it, past 500 others that are running", async () => {
    const s = await setup(t);
    const { id } = await readyToApprove(s);
    await connectOutreach(s);
    await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: (await view(s, id))!.review.hash });
    await drainScheduled(t);
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(id))!;
      void [_id, _creationTime];
      for (let i = 0; i < 500; i += 1) await ctx.db.insert("prospectorCampaigns", { ...row, updatedAt: row.updatedAt - 1000, keepFinding: { on: false, weeklyTarget: 5 } });
      await ctx.db.patch(id, { keepFinding: { on: true, weeklyTarget: 5 } });
    });
    const runs = async () => (await t.run((ctx) => ctx.db.query("prospectorRuns").collect())).filter((run) => run.key.startsWith(`keep:${id}:`)).length;
    await t.mutation(internal.prospectorCampaigns.keepFinding, {});
    await runSteps(t, { "prospectorCampaigns:keepFinding": internal.prospectorCampaigns.keepFinding });
    expect(await runs()).toBe(1);
    // At most one a week.
    await t.mutation(internal.prospectorCampaigns.keepFinding, {});
    await runSteps(t, { "prospectorCampaigns:keepFinding": internal.prospectorCampaigns.keepFinding });
    expect(await runs()).toBe(1);
  });

  it("pauses itself when what was approved changes, and resumes only after a new approval", async () => {
    const s = await setup(t);
    const { id } = await readyToApprove(s);
    await connectOutreach(s);
    await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: (await view(s, id))!.review.hash });
    await drainScheduled(t);
    const row = await campaignRow(id);
    // A wider area is a change the Owner didn't approve: the campaign pauses and its emails wait.
    await s.as.mutation(api.prospectorCampaigns.saveWho, { companyId: s.companyId, id, name: row.name, source: row.source, targets: row.targets, roles: row.roles, places: [...row.places, "Round Rock, TX"], exclusions: row.exclusions });
    expect(await campaignRow(id)).toMatchObject({ status: "paused", pausedReason: expect.stringMatching(/changed/i) });
    expect(await refusal(s.as.mutation(api.prospectorCampaigns.resume, { companyId: s.companyId, id }))).toMatch(/approve/i);
    // The gate holds a paused campaign's first emails.
    const before = await t.run((ctx) => ctx.db.query("prospectorMessages").collect());
    await t.mutation(internal.prospectorSend.tick, {});
    await drainScheduled(t);
    const after = await t.run((ctx) => ctx.db.query("prospectorMessages").collect());
    expect(after.filter((m) => m.state === "sent").length).toBe(before.filter((m) => m.state === "sent").length);
    // Approving again starts it.
    await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: (await view(s, id))!.review.hash });
    expect((await campaignRow(id)).status).toBe("active");
  });

  it("archives: stops its threads and cancels what was waiting", async () => {
    const s = await setup(t);
    const { id } = await readyToApprove(s);
    await connectOutreach(s);
    await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: (await view(s, id))!.review.hash });
    await drainScheduled(t);
    await s.as.mutation(api.prospectorCampaigns.pause, { companyId: s.companyId, id });
    expect((await campaignRow(id)).status).toBe("paused");
    await s.as.mutation(api.prospectorCampaigns.archive, { companyId: s.companyId, id });
    expect((await campaignRow(id)).status).toBe("archived");
    const threads = await sequences();
    expect(threads.every((row) => row.state === "stopped" || row.state === "completed")).toBe(true);
    const waiting = (await t.run((ctx) => ctx.db.query("prospectorMessages").collect())).filter((m) => m.state === "draft" || m.state === "queued" || m.state === "awaiting_approval");
    expect(waiting).toHaveLength(0);
  });

  it("chat drafts a campaign without searching, spending or sending", async () => {
    const s = await setup(t);
    const owner = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!);
    const companyRow = (await t.run((ctx) => ctx.db.get(s.companyId)))!;
    const tool = PROSPECTOR_TOOLS.find((x) => x.name === "prospector_draft_campaign")!;
    expect(tool.confirm).toBe(true);
    const out = await t.run(async (ctx) => {
      const toolCtx = Object.assign(ctx, { company: companyRow, member: owner, role: "owner" as const, conversationId: undefined as never, runId: undefined as never, idempotencyKey: "k1" });
      const preview = await tool.preview!(toolCtx as never, { name: "Clinics", targets: ["medical"], ask: "both" });
      const done = await tool.run(toolCtx as never, { name: "Clinics", targets: ["medical"], ask: "both" });
      return { preview, done };
    });
    expect(out.preview).toMatchObject({ status: "needs_approval", preview: { lines: expect.arrayContaining([expect.stringMatching(/Nothing is searched, no credits are used and nothing is sent/)]) } });
    expect(out.done).toMatchObject({ status: "done", link: { href: expect.stringMatching(/\/campaigns\//) } });
    const rows = await t.run((ctx) => ctx.db.query("prospectorCampaigns").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "draft", ask: "both", runIds: [] });
    expect(await t.run((ctx) => ctx.db.query("prospectorRuns").collect())).toHaveLength(0);
    // Once campaigns are in use, chat can't start a paid batch either.
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("prospectorSettings").collect())[0]!;
      await ctx.db.patch(settings._id, { status: "active", campaignsAt: Date.now() });
    });
    const more = PROSPECTOR_TOOLS.find((x) => x.name === "prospector_find_more")!;
    const refused = await t.run(async (ctx) => more.preview!(Object.assign(ctx, { company: companyRow, member: owner, role: "owner" as const, idempotencyKey: "k2" }) as never, {}));
    expect(refused).toMatchObject({ status: "refused", why: expect.stringMatching(/prospector_find_businesses on the campaign/) });
  });

  describe("the Gmail the company already connected", () => {
    const inboxRow = (id: Id<"mailboxConnections">) => t.run(async (ctx) => (await ctx.db.get(id))!);

    it("is offered to a campaign, becomes Prospector's only when the Owner approves, and sends the emails", async () => {
      const s = await setup(t);
      const { id } = await readyToApprove(s);
      const inboxId = await connectOutreach(s, { purposes: ["sales", "care"] });
      const campaign = (await view(s, id))!;
      const sending = campaign.readiness.checks.find((check) => check.area === "sending")!;
      expect(sending).toMatchObject({ status: "ready", reason: expect.stringContaining(`${OUTREACH}, the Gmail you already connected`) });
      expect(campaign.review).toMatchObject({ sender: `Juniper Commercial Cleaning <${OUTREACH}>`, blockers: [] });
      // Looking at it gave Prospector nothing: only the approval does.
      expect((await inboxRow(inboxId)).purposes).toEqual(["sales", "care"]);
      expect(await t.run((ctx) => outreachMailboxOf(ctx, s.companyId))).toBeNull();
      await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: campaign.review.hash });
      expect((await inboxRow(inboxId)).purposes).toEqual(["sales", "care", "outreach"]);
      await drainScheduled(t);
      vi.setSystemTime(Date.now() + 2 * 60_000);
      await t.mutation(internal.prospectorSend.tick, {});
      for (let i = 0; i < 4; i += 1) await drainScheduled(t);
      // The approved first email went; the other needs a person to read it first, as its draft says.
      const sent = (await t.run((ctx) => ctx.db.query("prospectorMessages").collect())).filter((m) => m.state === "sent");
      expect(sent.map((m) => m.from)).toEqual([OUTREACH]);
      // The Owner takes Outreach off again: a running campaign doesn't help itself to the inbox.
      await s.as.mutation(api.inboxes.update, { companyId: s.companyId, connectionId: inboxId, purposes: ["sales"] });
      const after = (await view(s, id))!.readiness.checks.find((check) => check.area === "sending")!;
      expect(after).toMatchObject({ status: "needs_setup", reason: expect.stringContaining("not for Outreach"), next: { label: "Turn on Outreach" } });
    });

    it("says what is wrong with a Gmail that can only read, rather than asking for Gmail to be connected", async () => {
      const s = await setup(t);
      const { id } = await readyToApprove(s);
      await connectOutreach(s, { purposes: ["sales"], canSend: false });
      const campaign = (await view(s, id))!;
      expect(campaign.readiness.checks.find((check) => check.area === "sending")).toMatchObject({ status: "needs_setup", reason: expect.stringMatching(/connected for reading only/), next: { label: "Reconnect Gmail" } });
      expect(await refusal(s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: campaign.review.hash }))).toMatch(/Nothing was approved/);
    });

    it("isn't offered where Prospector writes without campaigns: emails prepared there never waited for this inbox", async () => {
      const s = await setup(t);
      await s.as.mutation(api.prospectorCampaigns.create, { companyId: s.companyId });
      await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("prospectorSettings").collect())[0]!._id, { status: "active" }));
      await connectOutreach(s, { purposes: ["sales"] });
      expect(await t.run((ctx) => offeredMailboxOf(ctx, s.companyId))).toMatchObject({ connection: null, shared: false, other: { address: OUTREACH } });
    });
  });

  it("chat takes a campaign from a draft to its first email, with the Owner's approval at each step that spends or sends", async () => {
    const s = await setup(t);
    twoOffices();
    await connectOutreach(s, { purposes: ["sales"] });
    const chat = (name: string, args: Record<string, unknown> = {}, step: "preview" | "run" = "run") =>
      t.run(async (ctx) => {
        const companyRow = (await ctx.db.get(s.companyId))!;
        const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
        const tool = PROSPECTOR_TOOLS.find((row) => row.name === name)!;
        const toolCtx = { ...ctx, company: companyRow, member, role: "owner" as const, conversationId: "c" as never, runId: "r" as never, idempotencyKey: `k-${name}` };
        return (step === "preview" ? tool.preview!(toolCtx as never, args) : tool.run(toolCtx as never, args)) as unknown as Promise<Record<string, unknown> & { data: Record<string, unknown>; preview: { summary: string; lines: string[] } }>;
      });

    // Before anything: no dead end about another screen, and the connected Gmail is named.
    expect(await chat("prospector_overview")).toMatchObject({ status: "done", data: { mailbox: expect.stringContaining(OUTREACH), campaign: null, next: expect.stringContaining("prospector_draft_campaign") } });
    await chat("prospector_draft_campaign", { name: "Austin offices", targets: ["office"], places: ["Austin"], ask: "quote" });
    expect((await chat("prospector_overview")).data.next).toMatch(/prospector_find_businesses/);

    // The search: the Owner sees what it may spend. Seeing it starts nothing.
    for (const name of ["prospector_find_businesses", "prospector_start_campaign"]) expect(PROSPECTOR_TOOLS.find((row) => row.name === name)).toMatchObject({ confirm: true, minimumRole: "owner" });
    const search = await chat("prospector_find_businesses", { count: 5 }, "preview");
    expect(search).toMatchObject({ status: "needs_approval", preview: { summary: expect.stringMatching(/Find up to 5 businesses for “Austin offices”, using at most [\d,]+ credits/), lines: expect.arrayContaining([expect.stringMatching(/Work stops at/), expect.stringMatching(/sets Prospector up/), expect.stringMatching(/Nobody is written to/)]) } });
    expect(await t.run((ctx) => ctx.db.query("prospectorRuns").collect())).toHaveLength(0);
    expect(await chat("prospector_find_businesses", { count: 5, creditCeiling: 1_000_000 }, "preview")).toMatchObject({ status: "refused", why: expect.stringMatching(/credits left/) });
    expect(await chat("prospector_find_businesses", { count: 5 })).toMatchObject({ status: "done" });
    expect(await chat("prospector_find_businesses", { count: 5 }, "preview")).toMatchObject({ status: "refused", why: expect.stringMatching(/already running/) });
    const run = (await t.run((ctx) => ctx.db.query("prospectorRuns").collect()))[0]!;
    expect(run.creditCeiling).toBeGreaterThan(0);
    await settle(run._id);

    // Nothing can start before there is an email to read.
    expect(await chat("prospector_start_campaign", {}, "preview")).toMatchObject({ status: "refused" });
    expect(await chat("prospector_campaign")).toMatchObject({ data: { businesses: { readyInItsPlaces: 2, chosen: 0 }, next: expect.stringContaining("prospector_prepare_campaign") } });
    expect(await chat("prospector_prepare_campaign")).toMatchObject({ status: "done", summary: "Chose 2 businesses and wrote the first emails. Nothing was sent.", data: { stillNeeded: [], next: expect.stringContaining("prospector_start_campaign") } });
    expect(await sequences()).toHaveLength(0);

    // The start: the whole email, the sender, who gets it and the pace.
    const started = await chat("prospector_start_campaign", {}, "preview");
    expect(started).toMatchObject({ status: "needs_approval", preview: { summary: `Start emailing 2 businesses from ${OUTREACH}` } });
    const shown = started.preview.lines.join("\n");
    expect(shown).toMatch(/Approving also turns on Outreach for this Gmail/);
    expect(shown).toMatch(/Cedar Suites/);
    expect(shown).toMatch(/Maple Offices/);
    expect(shown).toMatch(/Subject: .+\n\nHi/);
    expect(shown).toContain("100 Congress Ave");
    expect(await sequences()).toHaveLength(0);
    expect(await chat("prospector_start_campaign")).toMatchObject({ status: "done", data: { businesses: 2 } });
    await drainScheduled(t);
    expect(await sequences()).toHaveLength(2);
    expect(await chat("prospector_start_campaign", {}, "preview")).toMatchObject({ status: "refused", why: "This campaign is already sending." });
    expect(await chat("prospector_prepare_campaign")).toMatchObject({ status: "refused" });
  });

  /** One of chat's tools, as the Owner or the manager chatting. */
  const inChat = (s: S, name: string, args: Record<string, unknown> = {}, step: "preview" | "run" = "run") =>
    t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "owner")!;
      const tool = TOOL_BY_NAME.get(name)!;
      const toolCtx = { ...ctx, company: (await ctx.db.get(s.companyId))!, member, role: "owner" as const, conversationId: undefined, runId: undefined, idempotencyKey: `k-${name}` };
      return (step === "preview" ? tool.preview!(toolCtx as never, args) : tool.run(toolCtx as never, args)) as unknown as Promise<Record<string, unknown> & { why: string; data: Record<string, unknown>; preview: { summary: string; lines: string[] } }>;
    });

  describe("a company with no commercial service yet", () => {
    type Set = { serviceId: string; draft: { name: string; price: string; customersRead: string; includes: string[]; notIncluded: string[] }; whereItCameFrom?: string[]; ask: { key: string; options: string[] } | null; stillToAskAfter: string[]; next: string };
    const setUp = async (s: S, args: Record<string, unknown> = {}) => (await inChat(s, "prospector_commercial_service", args)).data as unknown as Set;

    it("gets one drafted from its records, asked about one thing at a time, published by the Owner, and then the search goes on", async () => {
      const s = await setup(t, "owner-c", "Juniper Cleaning", false);
      twoOffices();
      await t.run(async (ctx) => {
        const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
        await stateFact(ctx, s.companyId, member._id, "commercial.shifts", ["evening"]);
      });
      await inChat(s, "prospector_draft_campaign", { name: "Austin", targets: ["office", "multifamily"], places: ["Austin"], ask: "quote" });
      // The refusal says what to do here, not which screen to go to.
      expect(await inChat(s, "prospector_find_businesses", {}, "preview")).toMatchObject({ status: "refused", why: expect.stringMatching(/set up here in chat first/), data: { next: expect.stringContaining("prospector_commercial_service") } });
      expect((await inChat(s, "prospector_campaign")).data.next).toMatch(/prospector_commercial_service/);

      const first = await setUp(s);
      expect(first.draft).toMatchObject({ name: "Commercial cleaning", price: expect.stringMatching(/quote|walkthrough/i), customersRead: expect.stringMatching(/offices, apartment clubhouses, gyms and mail rooms and vacant units between tenants.*Visits are in the evening\./) });
      expect(first.draft.includes).toEqual(expect.arrayContaining(["Empty trash and recycling", "Wipe equipment surfaces"]));
      expect(first.whereItCameFrom!.join(" ")).toMatch(/kinds of business your campaign approaches.*when you said your crews work/);
      // What the records say isn't asked again; one question comes first.
      expect(first.ask).toMatchObject({ key: "price", options: expect.arrayContaining(["Quote after a walkthrough"]) });
      expect(first.stillToAskAfter).toEqual(["tasks"]);

      // An amount is asked for, never filled in.
      expect((await setUp(s, { price: "starting_price" })).ask).toMatchObject({ key: "amount" });
      const priced = await setUp(s, { price: "starting_price", amount: 250 });
      expect(priced).toMatchObject({ serviceId: first.serviceId, draft: { price: expect.stringContaining("$250") }, ask: { key: "tasks" } });
      const done = await setUp(s, { answered: ["price"], addTasks: ["Water the plants"], removeTasks: ["Clean sink", "Polish the brass"] });
      expect(done).toMatchObject({ notOnTheList: ["Polish the brass"], ask: null, next: expect.stringContaining("publish_service"), draft: { price: expect.stringContaining("$250") } });
      expect(done.draft.includes).toContain("Water the plants");
      expect(done.draft.includes).not.toContain("Clean sink");
      // One draft, not live, and nothing in it is a template's example price.
      const drafts = await t.run(async (ctx) => (await ctx.db.query("serviceDrafts").collect()).filter((row) => row.companyId === s.companyId));
      expect(drafts).toHaveLength(1);
      expect(drafts[0]!.spec).toMatchObject({ illustrative: false, addOns: [], modifiers: { minimumCents: null, recurring: { enabled: false }, afterHours: { enabled: false } } });
      expect(await inChat(s, "prospector_find_businesses", {}, "preview")).toMatchObject({ status: "refused" });

      // The Owner reads all of it, then publishes; the campaign drafted before it offers it.
      const args = { service: done.serviceId, reason: "So Prospector can offer it." };
      const shown = await inChat(s, "publish_service", args, "preview");
      expect(shown.preview.lines.join("\n")).toMatch(/Includes: .*Water the plants/);
      expect(await inChat(s, "publish_service", args)).toMatchObject({ status: "done" });
      const search = await inChat(s, "prospector_find_businesses", { count: 5 }, "preview");
      expect(search).toMatchObject({ status: "needs_approval", preview: { lines: expect.arrayContaining(["Offers: Commercial cleaning."]) } });
      expect(await inChat(s, "prospector_find_businesses", { count: 5 })).toMatchObject({ status: "done" });
      expect((await t.run((ctx) => ctx.db.query("prospectorSettings").collect()))[0]!.serviceIds).toEqual([done.serviceId]);
      expect(await setUp(s)).toMatchObject({ published: ["Commercial cleaning"] });
    });

    it("asks what it cleans when nothing says, and won't claim equipment nobody confirmed", async () => {
      const s = await setup(t, "owner-c", "Juniper Cleaning", false);
      expect((await setUp(s)).ask).toMatchObject({ key: "buildings" });
      const warehouse = await setUp(s, { buildings: ["warehouses"], price: "walkthrough", hours: ["overnight"], answered: ["tasks"] });
      expect(warehouse.ask).toMatchObject({ key: "requirements" });
      expect(await inChat(s, "publish_service", { service: warehouse.serviceId, reason: "Go." }, "preview")).toMatchObject({ status: "refused", why: expect.stringMatching(/Confirm that your company has this/) });
      // "No, leave that work out": the buildings change, and the warehouse's tasks and needs go with it.
      const offices = await setUp(s, { buildings: ["offices"], answered: ["price", "tasks", "hours"] });
      expect(offices).toMatchObject({ serviceId: warehouse.serviceId, ask: null });
      expect(offices.draft.includes.join()).not.toMatch(/Sweep or scrub/);
    });

    it("sets a rate only from what the person said", () => {
      expect(pricingFor({ price: "hourly_per_cleaner", amount: 45 })).toEqual({ needs: expect.stringMatching(/least number of cleaner-hours/) });
      expect(pricingFor({ price: "hourly_per_cleaner", amount: 45, minimumHours: 3 })).toMatchObject({ pricing: { rateCents: 4500, minimumHours: 3 } });
      expect(pricingFor({ price: "per_sq_ft", amount: 0.12 })).toMatchObject({ pricing: { rateMillicents: 12_000 } });
      expect(pricingFor({ price: "per_sq_ft", amount: 120 })).toMatchObject({ needs: expect.stringMatching(/really/) });
      expect(pricingFor({ price: "starting_price" })).toMatchObject({ needs: expect.any(String) });
    });
  });

  it("starts from Prospector's own chat too: its approval card carries the whole first email", async () => {
    process.env.AGENT_LLM_PROVIDER = "mock";
    try {
      const s = await setup(t);
      const { id } = await readyToApprove(s);
      await connectOutreach(s, { purposes: ["sales"] });
      const review = (await view(s, id))!.review;
      resetMockAgentLLM();
      mockAgentLLM.script = [{ toolCalls: [{ name: "use_app_action", input: { tool: "prospector_start_campaign", arguments: "{}" } }] }, { text: "Waiting for you." }];
      await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "prospector", text: "Start it." });
      for (let i = 0; i < 10; i += 1) await drainScheduled(t);
      const approval = (await t.run((ctx) => ctx.db.query("approvals").collect())).find((row) => row.proposal?.kind === "agent_runtime")!;
      expect(approval.summary).toBe(`Start emailing 2 businesses from ${OUTREACH}`);
      expect(approval.authorizes).toMatch(/Subject: .+\n\nHi [\s\S]+and we won't write again\./);
      expect(approval.authorizes).toMatch(/monthly limit: [\d,]+ credits\./);
      expect(approval.proposal).toMatchObject({ ownerOnly: true });
      expect(await sequences()).toHaveLength(0);
      await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
      await drainScheduled(t);
      expect(await campaignRow(id)).toMatchObject({ status: "active", approval: { hash: review.hash } });
      expect(await sequences()).toHaveLength(2);
    } finally {
      delete process.env.AGENT_LLM_PROVIDER;
      resetMockAgentLLM();
    }
  });

  it("looks for businesses in the towns a campaign names, and where the company works when it names none", async () => {
    const s = await setup(t);
    const places = (wanted?: string[]) => t.run(async (ctx) => placesFor(ctx, (await ctx.db.get(s.companyId))!, wanted));
    expect(await places()).toEqual([{ city: "Austin", state: "TX" }]);
    expect(await places(["Baytown", "Baytown, TX", "Lake Charles, Louisiana"])).toEqual([{ city: "Baytown", state: "TX" }, { city: "Lake Charles", state: "LA" }]);
    // A ZIP code or a county isn't a town a search understands.
    expect(await places(["77520", "Harris County"])).toEqual([{ city: "Austin", state: "TX" }]);
  });

  /**
   * The screens' own answers at each stage, from this backend, for the visual check (tests/visual/app.mjs
   * "prospector-*"): written to tests/fixtures/prospectorScreens.json when PROSPECTOR_SCREENS_OUT is set.
   */
  it("records each stage's answers for the screens", async () => {
    const s = await setup(t);
    const owner = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!);
    const stages: Record<string, Record<string, unknown>> = {};
    stages.first = { "prospectorCampaigns:home": await s.as.query(api.prospectorCampaigns.home, { companyId: s.companyId }) };
    await s.as.mutation(api.salesWalkthroughs.save, { companyId: s.companyId, enabled: true, memberId: owner._id, durationMinutes: 45, bufferMinutes: 15, hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: 9 * 60, end: 17 * 60 })), exceptions: [], minNoticeHours: 24, horizonDays: 14 });
    stages.hours = { "salesWalkthroughs:get": await s.as.query(api.salesWalkthroughs.get, { companyId: s.companyId }) };
    const { id } = await readyToApprove(s, "walkthrough");
    const at = async () => ({
      "prospectorCampaigns:home": await s.as.query(api.prospectorCampaigns.home, { companyId: s.companyId }),
      "prospectorCampaigns:campaign": await view(s, id),
      "prospectorCampaigns:audience": await s.as.query(api.prospectorCampaigns.audience, { companyId: s.companyId, id, bucket: "ready" }),
      "prospectorCampaigns:drafts": await s.as.query(api.prospectorCampaigns.drafts, { companyId: s.companyId, id }),
      id,
    });
    stages.setup = await at();
    await connectOutreach(s);
    stages.review = await at();
    await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: (await view(s, id))!.review.hash });
    await drainScheduled(t);
    stages.running = await at();
    const links = await t.run((ctx) => ctx.db.query("prospectorLinks").collect());
    const live = links.find((l) => !l.preview && l.purpose === "walkthrough")!;
    const token = (await t.run(() => linkToken("prospect", live.publicId)))!;
    const page = (await t.query(api.prospectorPublic.page, { token }))!;
    stages.visit = { "prospectorPublic:page": page };
    const slots = ("slots" in page ? page.slots : undefined) ?? [];
    await t.mutation(api.prospectorPublic.submit, { token, clientKey: "rec", purpose: "walkthrough", startsAt: slots[2]!, contact: { name: "Jordan Reyes", email: "jordan.reyes@maple-offices.example" }, business: { name: "Maple Offices", line1: "200 Lamar Blvd", city: "Austin", state: "TX", postalCode: "78701", buildingType: "Office", size: "5,000 to 20,000 sq ft", frequency: "Weekly" } });
    await drainScheduled(t);
    const request = (await t.run((ctx) => ctx.db.query("prospectorRequests").collect()))[0]!;
    stages.manage = { "prospectorPublic:manage": await t.query(api.prospectorPublic.manage, { token: (await t.run(() => linkToken("prospect_booking", request.manageId)))! }) };
    stages.results = await at();
    expect(stages.running["prospectorCampaigns:campaign"]).toMatchObject({ status: "active" });
    expect(stages.manage["prospectorPublic:manage"]).toMatchObject({ confirmed: true });
    const out = process.env.PROSPECTOR_SCREENS_OUT;
    if (out) writeFileSync(out, `${JSON.stringify({ recordedAt: Date.now(), ...stages }, null, 2)}\n`);
  });

  describe("the link in the email", () => {
    async function launched(s: S, ask: "walkthrough" | "quote") {
      const { id } = await readyToApprove(s, ask);
      await connectOutreach(s);
      await s.as.mutation(api.prospectorCampaigns.launch, { companyId: s.companyId, id, hash: (await view(s, id))!.review.hash });
      await drainScheduled(t);
      const links = await t.run((ctx) => ctx.db.query("prospectorLinks").collect());
      const live = links.find((l) => !l.preview && l.purpose === ask)!;
      const preview = links.find((l) => l.preview)!;
      return { id, live, preview, token: (await t.run(() => linkToken("prospect", live.publicId)))!, previewToken: (await t.run(() => linkToken("prospect", preview.publicId)))! };
    }
    const form = { contact: { name: "Jordan Reyes", email: "jordan.reyes@maple-offices.example" }, business: { name: "Maple Offices", line1: "200 Lamar Blvd", city: "Austin", state: "TX", postalCode: "78701", buildingType: "Office", size: "5,000 to 20,000 sq ft", frequency: "Weekly" } };

    it("shows the company's offer and nothing about the person it was sent to; opening it changes nothing", async () => {
      const s = await setup(t);
      const { token, live } = await launched(s, "quote");
      const page = await t.query(api.prospectorPublic.page, { token });
      expect(page).toMatchObject({ state: "open", mode: "quote", company: { name: "Juniper Commercial Cleaning" } });
      expect(JSON.stringify(page)).not.toMatch(/Jordan|Reyes|maple|Cedar|Avery/i);
      await t.mutation(api.prospectorPublic.opened, { token });
      expect((await t.run((ctx) => ctx.db.get(live._id)))!.opens).toBe(1);
      // Opening is not interest: no request, no Sales record, the thread goes on.
      expect(await t.run((ctx) => ctx.db.query("prospectorRequests").collect())).toHaveLength(0);
      expect((await t.run((ctx) => ctx.db.get(live.sequenceId!)))!.state).not.toBe("stopped");
      expect(await t.query(api.prospectorPublic.page, { token: "not-a-token" })).toBeNull();
    });

    it("a preview files nothing", async () => {
      const s = await setup(t);
      const { previewToken } = await launched(s, "quote");
      expect(await t.mutation(api.prospectorPublic.submit, { token: previewToken, clientKey: "p1", purpose: "quote", ...form })).toMatchObject({ ok: false, preview: true });
      expect(await t.run((ctx) => ctx.db.query("prospectorRequests").collect())).toHaveLength(0);
    });

    it("a quote request is filed once, goes to Sales and ends the outreach", async () => {
      const s = await setup(t);
      const { token, live } = await launched(s, "quote");
      // A bot that fills in the hidden field is refused quietly.
      expect(await t.mutation(api.prospectorPublic.submit, { token, clientKey: "bot", purpose: "quote", ...form, website: "http://spam.example" })).toMatchObject({ ok: false });
      const first = await t.mutation(api.prospectorPublic.submit, { token, clientKey: "k1", purpose: "quote", ...form });
      const again = await t.mutation(api.prospectorPublic.submit, { token, clientKey: "k1", purpose: "quote", ...form });
      expect(first).toMatchObject({ ok: true, state: "received" });
      expect(again).toMatchObject({ ok: true, words: "Already received." });
      await drainScheduled(t);
      // Route runs again (a retry): still one request, one Sales record.
      const requests = await t.run((ctx) => ctx.db.query("prospectorRequests").collect());
      expect(requests).toHaveLength(1);
      await t.mutation(internal.prospectorPublic.route, { requestId: requests[0]!._id });
      expect((await t.run((ctx) => ctx.db.get(requests[0]!._id)))!.state).toBe("routed");
      const org = (await t.run((ctx) => ctx.db.get(live.organizationId!)))!;
      expect(org).toMatchObject({ owner: "sales" });
      expect((await t.run((ctx) => ctx.db.get(live.sequenceId!)))!.state).toBe("stopped");
      // Nothing more waits to go to them.
      const waiting = (await t.run((ctx) => ctx.db.query("prospectorMessages").collect())).filter((m) => m.sequenceId === live.sequenceId && (m.state === "draft" || m.state === "queued" || m.state === "awaiting_approval"));
      expect(waiting).toHaveLength(0);
    });
    it("books a walkthrough once per time, and lets them change or cancel it", async () => {
      const s = await setup(t);
      const owner = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!);
      await s.as.mutation(api.salesWalkthroughs.save, { companyId: s.companyId, enabled: true, memberId: owner._id, durationMinutes: 45, bufferMinutes: 15, hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: 9 * 60, end: 17 * 60 })), exceptions: [], minNoticeHours: 24, horizonDays: 14 });
      const { token } = await launched(s, "walkthrough");
      const page = (await t.query(api.prospectorPublic.page, { token }))!;
      expect(page).toMatchObject({ state: "open", mode: "book", durationMinutes: 45 });
      const slots = ("slots" in page ? page.slots : undefined) ?? [];
      expect(slots.length).toBeGreaterThan(1);
      const booked = await t.mutation(api.prospectorPublic.submit, { token, clientKey: "w1", purpose: "walkthrough", startsAt: slots[0]!, ...form });
      expect(booked).toMatchObject({ ok: true, startsAt: slots[0] });
      // The same time can't be booked twice, even from another link.
      const second = await t.mutation(api.prospectorPublic.submit, { token, clientKey: "w2", purpose: "walkthrough", startsAt: slots[0]!, ...form, business: { ...form.business, name: "Cedar Suites" } });
      expect(second).toMatchObject({ ok: false, taken: true });
      await drainScheduled(t);
      const request = (await t.run((ctx) => ctx.db.query("prospectorRequests").collect())).find((r) => r.clientKey === "w1")!;
      expect(request.state).toBe("routed");
      const assessment = (await t.run((ctx) => ctx.db.get(request.walkthrough!.assessmentId!)))!;
      expect(assessment).toMatchObject({ status: "scheduled", scheduledAt: slots[0] });
      const manageToken = (await t.run(() => linkToken("prospect_booking", request.manageId)))!;
      expect(await t.query(api.prospectorPublic.manage, { token: manageToken })).toMatchObject({ confirmed: true, startsAt: slots[0], canChange: true });
      // A booking link opens only its own kind of page.
      expect(await t.query(api.prospectorPublic.page, { token: manageToken })).toBeNull();
      await t.mutation(api.prospectorPublic.reschedule, { token: manageToken, startsAt: slots[1]! });
      expect((await t.run((ctx) => ctx.db.get(assessment._id)))!.scheduledAt).toBe(slots[1]);
      await t.mutation(api.prospectorPublic.cancel, { token: manageToken });
      expect((await t.run((ctx) => ctx.db.get(assessment._id)))!.status).toBe("cancelled");
      expect(await t.query(api.prospectorPublic.manage, { token: manageToken })).toMatchObject({ state: "cancelled", canChange: false });
    });
  });
});
