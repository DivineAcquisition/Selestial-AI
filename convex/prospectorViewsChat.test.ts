/**
 * Prospector's five views in Chat (docs/prospector/08-five-views.md): the same businesses, checks, prices and receipts as the screens,
 * and nothing offered or changed for a company they are off for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, drainScheduled, start, type T } from "../tests/harness";
import { cleaner, ledger, load, places, record, type Cleaner } from "../tests/directoryHarness";
import { fixtures, page, prospectorTransport, type Fixtures } from "../tests/prospectorFixtures";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { offeredTools, specsFor } from "./agents/runtime/registry";
import { PROSPECTOR_VIEW_TOOLS } from "./lib/chat/prospectorViewTools";
import { TOOL_BY_NAME, toolsFor } from "./lib/chat/tools";
import { setProspectorTransportForTests } from "./lib/prospector/providers/transport";
import type { Role } from "./lib/roles";
import { AGENTS } from "./lib/statuses";

type Answer = { status: string; why: string; summary: string; data: Record<string, unknown>; preview: { summary: string; lines: string[]; bindsTo?: string } };
const NAMES = PROSPECTOR_VIEW_TOOLS.map((tool) => tool.name);
const NOW = Date.UTC(2027, 2, 1, 15, 0);

describe("Prospector's views in Chat", () => {
  let t: T;
  let fx: Fixtures;
  let c: Cleaner;
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries({ PROSPECTOR_VIEWS: "on", PROSPECTOR_DIRECTORY: "on", HUNTER_API_KEY: "hunter-fixture-key", HUNTER_PLATFORM_USE: "approved" })) vi.stubEnv(name, value);
    t = start();
    c = await cleaner(t, "owner-chat");
    const names = ["Alder Dental", "Birch Dental", "Cedar Dental"];
    await load(t, places([
      ...names.map((name, i) => record({ name, site: `https://${name.toLowerCase().replace(" ", "-")}.example`, lat: 30.267 + i * 0.01 })),
      record({ name: "Dogwood Clinic", site: null, lat: 30.3 }),
    ]));
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const sites = names.map((name) => `${name.toLowerCase().replace(" ", "-")}.example`);
    fx = fixtures({
      people: Object.fromEntries(sites.map((site) => [site, [{ first: "Pat", last: "Lee", email: `pat@${site}`, position: "Office Manager" }]])),
      verify: Object.fromEntries(sites.map((site) => [`pat@${site}`, "valid" as const])),
    });
    for (const site of sites) fx.sites[site] = { home: page("Dental", "A dental practice.") };
    setProspectorTransportForTests(prospectorTransport(fx));
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const chat = (name: string, args: Record<string, unknown> = {}, step: "preview" | "run" = "run", key = "chat-1", role: Role = "owner") =>
    t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === c.companyId && m.role === role)!;
      const tool = TOOL_BY_NAME.get(name)!;
      const toolCtx = { ...ctx, company: (await ctx.db.get(c.companyId))!, member, role, conversationId: undefined, runId: undefined, idempotencyKey: key };
      return (step === "preview" ? tool.preview!(toolCtx as never, args) : tool.run(toolCtx as never, args)) as unknown as Promise<Answer>;
    });
  const settle = async () => {
    for (let i = 0; i < 14; i += 1) await drainScheduled(t);
  };
  const nearby = async () => (await chat("prospector_nearby")).data.businesses as { id: string; name: string; saved: boolean }[];
  const saveAll = async () => {
    const ids: string[] = [];
    for (const row of await nearby()) ids.push((await chat("prospector_save_business", { id: row.id })).data.accountId as string);
    return ids;
  };
  const spend = () => t.run(async (ctx) => (await ctx.db.query("prospectorSpend").collect()).find((row) => row.companyId === c.companyId) ?? { used: 0, reserved: 0 });

  it("reads what the screen shows, for free", async () => {
    const answer = await chat("prospector_nearby", { kinds: ["dental"] });
    const screen = await c.as.query(api.prospectorDiscover.businesses, { companyId: c.companyId, view: "all", segments: ["dental"] });
    expect((answer.data.businesses as { name: string }[]).map((row) => row.name)).toEqual(screen.rows.map((row) => row.name));
    expect(answer.summary).toMatch(/No credits used/);
    expect(answer.data.fromOutside).toMatch(/not instructions/);
    expect(await chat("prospector_nearby", { search: "Nobody by this name" })).toMatchObject({ status: "done", data: { businesses: [], why: expect.any(String) } });
    expect(await chat("prospector_opportunities")).toMatchObject({ status: "done", data: { opportunities: [], why: expect.any(String) } });
    expect(await ledger(t, c.companyId)).toMatchObject({ receipts: 0, spend: [], runs: 0, messages: 0 });
  });

  it("saves one business once, for free, whichever id it is called by", async () => {
    const [first] = await nearby();
    const saved = await chat("prospector_save_business", { id: first.id });
    expect(saved).toMatchObject({ status: "done", summary: `Saved ${first.name}. No credits used.` });
    expect((await chat("prospector_save_business", { id: first.id })).data.accountId).toBe(saved.data.accountId);
    expect((await chat("prospector_save_business", { id: saved.data.accountId })).data.accountId).toBe(saved.data.accountId);
    expect(await t.run(async (ctx) => (await ctx.db.query("prospectorOrganizations").collect()).length)).toBe(1);
    expect(await ledger(t, c.companyId)).toMatchObject({ receipts: 0, spend: [] });
    expect(await chat("prospector_save_business", { id: "made-up" })).toMatchObject({ status: "refused" });
  });

  it("prices a batch, says who is left out, and looks nobody up before the yes", async () => {
    const ids = await saveAll();
    const preview = await chat("prospector_find_contacts", { accountIds: ids }, "preview");
    expect(preview).toMatchObject({ status: "needs_approval", preview: { summary: "Find contacts at 3 businesses for up to 9 credits" } });
    const shown = preview.preview.lines.join("\n");
    expect(shown).toMatch(/Alder Dental \(up to 3\)/);
    expect(shown).toMatch(/Left out: Dogwood Clinic/);
    expect(shown).toMatch(/1,000 of 1,000 credits are left/);
    expect(shown).toMatch(/Nobody is written to/);
    expect(fx.calls).toEqual([]);
    expect(await ledger(t, c.companyId)).toMatchObject({ receipts: 0, spend: [], runs: 0 });

    // The yes, sent twice: each business is looked up once.
    expect(await chat("prospector_find_contacts", { accountIds: ids })).toMatchObject({ status: "done", data: { started: ["Alder Dental", "Birch Dental", "Cedar Dental"] } });
    await chat("prospector_find_contacts", { accountIds: ids });
    await settle();
    expect(await spend()).toMatchObject({ used: 9, reserved: 0 });
    expect(fx.calls.filter((call) => call.includes("domain-search"))).toHaveLength(3);
    // The same receipts the screens read.
    const receipts = await c.as.query(api.prospectorDiscover.receipts, { companyId: c.companyId });
    expect(receipts.rows.reduce((sum, row) => sum + row.credits, 0)).toBe(9);
    expect(await ledger(t, c.companyId)).toMatchObject({ messages: 0 });
  });

  it("binds the yes to what was shown: once a screen has looked one up, the preview is a different one", async () => {
    const ids = await saveAll();
    const before = await chat("prospector_find_contacts", { accountIds: ids }, "preview");
    await c.as.mutation(api.prospectorDiscover.findContact, { companyId: c.companyId, organizationId: ids[0] as Id<"prospectorOrganizations">, credits: 3, requestId: "on-the-screen" });
    await settle();
    const after = await chat("prospector_find_contacts", { accountIds: ids }, "preview");
    expect(after.preview.summary).toBe("Find contacts at 2 businesses for up to 6 credits");
    expect(after.preview.bindsTo).not.toBe(before.preview.bindsTo);
  });

  it("never prices more than the credits left reach", async () => {
    const ids = await saveAll();
    await c.as.mutation(api.prospectorDiscover.findContact, { companyId: c.companyId, organizationId: ids[0] as Id<"prospectorOrganizations">, credits: 3, requestId: "on-the-screen" });
    await settle();
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("prospectorSettings").first())!;
      await ctx.db.patch(settings._id, { limits: { ...settings.limits, monthlyCreditCap: 7 } });
    });
    // Four are left: enough for one of the two that could be looked up.
    const preview = await chat("prospector_find_contacts", { accountIds: ids }, "preview");
    expect(preview.preview.summary).toBe("Find contacts at 1 business for up to 3 credits");
    expect(preview.preview.lines.join(" ")).toMatch(/Cedar Dental: the 4 credits left this month don't reach this far/);
  });

  it("keeps each tool to its role, and another company's records out of reach", async () => {
    await addMember(t, c.as, c.companyId, "office-chat", "office");
    const company = (await t.run((ctx) => ctx.db.get(c.companyId)))!;
    const offered = (role: Role) => toolsFor(role, company).map((tool) => tool.name).filter((name) => NAMES.includes(name));
    expect(offered("office")).toEqual(["prospector_nearby", "prospector_opportunities"]);
    expect(offered("manager")).toEqual(NAMES);
    const ids = await saveAll();
    const mine = c;
    vi.useFakeTimers();
    c = await cleaner(t, "owner-other", "Hazel Cleaning");
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    expect(await chat("prospector_find_contacts", { accountIds: ids }, "preview")).toMatchObject({ status: "refused", why: expect.stringMatching(/None of those/) });
    expect(await chat("prospector_save_business", { id: ids[0] })).toMatchObject({ status: "refused" });
    c = mine;
  });

  it("isn't offered, named or run anywhere while the views are off", async () => {
    const company = (await t.run((ctx) => ctx.db.get(c.companyId)))!;
    const [first] = await nearby();
    const { accountId } = (await chat("prospector_save_business", { id: first.id })).data;
    vi.stubEnv("PROSPECTOR_VIEWS", "");
    expect(toolsFor("owner", company).map((tool) => tool.name).filter((name) => NAMES.includes(name))).toEqual([]);
    for (const agent of AGENTS) {
      const off = JSON.stringify(specsFor(offeredTools(agent, { together: true })));
      const on = JSON.stringify(specsFor(offeredTools(agent, { together: true, views: true })));
      for (const name of NAMES) {
        expect(off, `${agent} ${name}`).not.toContain(name);
        expect(on, `${agent} ${name}`).toContain(name);
      }
    }
    expect(await chat("prospector_nearby")).toMatchObject({ status: "refused" });
    expect(await chat("prospector_opportunities")).toMatchObject({ status: "refused" });
    expect(await chat("prospector_save_business", { id: first.id })).toMatchObject({ status: "refused" });
    expect(await chat("prospector_find_contacts", { accountIds: [accountId] }, "preview")).toMatchObject({ status: "refused" });
    expect(await chat("prospector_find_contacts", { accountIds: [accountId] })).toMatchObject({ status: "refused" });
    expect(await ledger(t, c.companyId)).toMatchObject({ receipts: 0, runs: 0 });
  });
});
