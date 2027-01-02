/**
 * @vitest-environment edge-runtime
 *
 * Prospector's watches (docs/prospector/07-watches.md), with a stand-in for Grok's Responses API in the shapes real
 * requests returned on December 27, 2026. No test reaches Grok or spends anything.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import { setUnitTariffForTests } from "./lib/aiBudget/tariffs";
import type { Id } from "./_generated/dataModel";
import { nameKeyOf } from "./lib/prospector/fit";
import { addressIn, questionFor } from "./lib/prospector/watches";
import { buildRequest, extractFindings, parseResponse, sameSource, WATCH_KINDS } from "./lib/research/grok";

const DAY = 24 * 60 * 60 * 1000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const day = (at: number) => new Date(at).toISOString().slice(0, 10);

type Row = { business: string; domain?: string | null; fact: string; geography?: string; sourceUrl: string; cited?: boolean; openedOn?: string; deadline?: string | null };

/** A Grok answer with these findings: web searches, or X searches (which come back as custom_tool_call items). */
function answer(rows: Row[], onX = false) {
  const findings = rows.map((row) => ({ business: row.business, domain: row.domain ?? null, fact: row.fact, openedOn: row.openedOn ?? null, publishedOn: null, deadline: row.deadline ?? null, geography: row.geography ?? "Austin, TX", sourceUrl: row.sourceUrl, sourceTitle: "", publisher: null, basis: "verified", nextAction: "" }));
  return {
    output: [
      { type: onX ? "custom_tool_call" : "web_search_call" },
      { type: "message", content: [{ type: "output_text", text: "```json\n" + JSON.stringify({ findings }) + "\n```", annotations: rows.filter((row) => row.cited !== false).map((row) => ({ type: "url_citation", url: onX ? row.sourceUrl.replace(/x\.com\/\w+\//, "x.com/i/") : row.sourceUrl, title: "1" })) }] },
    ],
    usage: { input_tokens: 20_000, output_tokens: 1_000, server_side_tool_usage_details: { web_search_calls: onX ? 0 : 1, x_search_calls: onX ? 1 : 0, x_posts_fetched: onX ? 10 : 0, x_users_fetched: 0 } },
  };
}

describe("Prospector's watches: the rules", () => {
  it("asks each question whole, with only the place, and searches X only for posts", () => {
    for (const kind of WATCH_KINDS) {
      const { question, fromDate } = questionFor(kind, NOW, ["Offices", "Medical offices", "Fitness", "Property management", "Childcare"]);
      expect(question.length, kind).toBeLessThanOrEqual(400);
      const body = buildRequest({ question, location: "Austin, TX", watch: kind, ...(fromDate ? { fromDate } : {}) }, "grok-4.7", "2026-12-27") as { tools: { type: string; from_date?: string }[]; input: { content: string }[] };
      expect(body.tools.map((tool) => tool.type)).toEqual([kind === "x_requests" ? "x_search" : "web_search"]);
      expect(body.input[1]!.content).toContain(question);
      expect(body.input[0]!.content).toContain("Today is 2026-12-27");
      if (kind === "x_requests") expect(body.tools[0]!.from_date).toBe(day(NOW - 8 * DAY));
    }
  });

  it("knows an X post by its number, and counts an X search as a search", () => {
    expect(sameSource("https://x.com/someone/status/123?s=20")).toBe(sameSource("https://x.com/i/status/123"));
    expect(sameSource("https://www.city.example/bid/")).toBe(sameSource("http://city.example/bid"));
    const parsed = parseResponse(answer([{ business: "Someone on X", fact: "Asked for a move-out clean.", sourceUrl: "https://x.com/someone/status/123" }], true));
    expect(parsed).toMatchObject({ webCalls: 0, xCalls: 1, xPosts: 10 });
    expect(extractFindings(parsed, NOW).findings[0]).toMatchObject({ validation: "cited", basis: "verified" });
  });

  it("reads a ZIP code only where a place states one", () => {
    expect(addressIn("3500 E. Parmer Lane, Austin, TX 78754")).toEqual({ state: "TX", postalCode: "78754", country: "US" });
    expect(addressIn("12720 square feet, Austin, TX")).toBeNull();
  });
});

describe("Prospector's watches: end to end", () => {
  let t: T;
  let rows: Row[];
  let onX: boolean;
  let status: number;
  let calls: number;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    t = start();
    rows = [];
    onX = false;
    status = 200;
    calls = 0;
    vi.stubEnv("GROK_RESEARCH", "on");
    vi.stubEnv("XAI_API_KEY", "xai-test-key");
    const billed = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith("https://api.grok.com/")) return billed(input, init);
      calls += 1;
      return new Response(JSON.stringify(status === 200 ? answer(rows, onX) : {}), { status, headers: { "content-type": "application/json" } });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function setup(cap = 1000) {
    const owner = await company(t, "owner-w", "Juniper Commercial Cleaning");
    billing.seed(owner.companyId, { plan: "expand", grant: 1000 });
    await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(owner.companyId))!;
      await ctx.db.patch(owner.companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: ["78701"], radii: [{ id: "a", label: "Austin, TX", lat: 30.27, lng: -97.74, miles: 20 }] } as never });
      await ctx.db.insert("prospectorSettings", {
        companyId: owner.companyId,
        status: "active",
        mode: "focused",
        targets: ["office"],
        customSegments: [],
        roles: [],
        serviceIds: [],
        claims: [],
        excludedPostalCodes: [],
        limits: { monthlyCreditCap: cap, firstBatch: 20, dailyNew: 15, dailyNewAfterRamp: 30, followUps: 2, followUpDays: [3, 7], coolDownDays: 90, sendStartHour: 8, sendEndHour: 17 },
        sources: { hunter: true, apollo: false, dataAxle: false },
        prefilled: [],
        createdAt: NOW,
        updatedAt: NOW,
      });
    });
    const view = async () => {
      const result = await owner.as.query(api.prospectorWatches.view, { companyId: owner.companyId });
      if (!result.started) throw new Error("Not started.");
      return result;
    };
    const spend = () => t.run(async (ctx) => (await ctx.db.query("prospectorSpend").first()) ?? { used: 0, reserved: 0 });
    return { ...owner, view, spend };
  }
  const later = async (days: number) => {
    vi.setSystemTime(Date.now() + days * DAY);
    await t.mutation(internal.prospectorWatches.sweep, {});
    await settle(t);
  };

  it("asks Claude's search instead while Grok keeps to no limit, and leaves X alone", async () => {
    setUnitTariffForTests("xai:grok-4.7:request", null);
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
    const s = await setup();
    const finding = { business: "Club Studio", domain: "clubstudio.example", fact: "Opened a gym.", geography: "Austin, TX 78748", sourceUrl: "https://news.example/club", basis: "verified", openedOn: "2026-11-20" };
    const asked: { model: string; tools: { type: string; max_uses: number }[]; system: string }[] = [];
    const others = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith("https://api.anthropic.com/v1/messages")) return others(input, init);
      asked.push(JSON.parse(String(init?.body)));
      const body = {
        id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", stop_sequence: null,
        content: [
          { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: finding.sourceUrl, title: "Club opens", encrypted_content: "", page_age: null }] },
          { type: "text", text: "```json\n" + JSON.stringify({ findings: [finding, { ...finding, business: "Rumor Cafe", domain: null, sourceUrl: "https://blog.example/rumor" }] }) + "\n```" },
        ],
        usage: { input_tokens: 20_000, output_tokens: 1_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 3, web_fetch_requests: 0 } },
      };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
    expect(await refusal(s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "x_requests" }))).toMatch(/Watching X isn't available right now/);
    await s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "openings" });
    // Run by hand with real waits: running every timer at once would fire the client's own time limit first.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    await t.action(internal.grokResearch.run, { researchId: (await t.run((ctx) => ctx.db.query("publicResearchRuns").first()))!._id });
    expect(calls).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.tools).toMatchObject([{ type: "web_search_20260209", max_uses: 5 }]);
    expect((await s.view()).spotted.map((row) => row.name)).toEqual(["Club Studio"]);
    const run = await t.run((ctx) => ctx.db.query("publicResearchRuns").first());
    expect(run).toMatchObject({ state: "done", provider: "claude", providerCostMicros: 80_000 });
    const month = await t.run((ctx) => ctx.db.query("aiBudgetPeriods").first());
    expect(month).toMatchObject({ settledMicros: 80_000, openMicros: 0, unresolvedMicros: 0 });
  });

  it("spends nothing until the Owner turns a watch on, and only the Owner can", async () => {
    const s = await setup();
    const manager = await addMember(t, s.as, s.companyId, "manager-w", "manager");
    expect((await s.view()).watches.every((row) => !row.on)).toBe(true);
    expect((await s.view()).ready).toMatchObject({ ok: true, place: "Austin, TX" });
    await later(30);
    expect(calls).toBe(0);
    expect(await refusal(manager.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "openings" }))).toBe("Not allowed.");
  });

  it("looks at once, keeps only what its own search cited, charges Prospector's limit, and looks again each week", async () => {
    const s = await setup();
    rows = [
      { business: "Club Studio", domain: "clubstudio.example", fact: "Opened a gym.", geography: "1824 W. Slaughter Lane, Austin, TX 78748", sourceUrl: "https://news.example/club", openedOn: "2026-11-20" },
      { business: "Rumor Cafe", fact: "Might open.", sourceUrl: "https://blog.example/rumor", cited: false },
    ];
    await s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "openings" });
    expect((await s.view()).watches.find((row) => row.kind === "openings")).toMatchObject({ on: true, looking: true });
    await settle(t);
    const first = await s.view();
    expect(first.spotted.map((row) => row.name)).toEqual(["Club Studio"]);
    const credits = first.ready.ok ? first.ready.credits : 0;
    expect(credits).toBeGreaterThan(0);
    expect(await s.spend()).toMatchObject({ used: credits, reserved: 0 });
    // Off and on again in the same week goes on from the last look: no second charge.
    await s.as.mutation(api.prospectorWatches.turnOff, { companyId: s.companyId, kind: "openings" });
    await s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "openings" });
    await later(3);
    expect(calls).toBe(1);
    // A week on it looks again. The business it found before isn't listed twice.
    await later(5);
    expect(calls).toBe(2);
    expect((await s.view()).spotted).toHaveLength(1);
    // Dismissed, it doesn't come back.
    await s.as.mutation(api.prospectorWatches.dismiss, { companyId: s.companyId, spottedId: first.spotted[0]!.id });
    await later(8);
    expect(calls).toBe(3);
    expect((await s.view()).spotted).toHaveLength(0);
    await s.as.mutation(api.prospectorWatches.turnOff, { companyId: s.companyId, kind: "openings" });
    await later(30);
    expect(calls).toBe(3);
  }, 30_000);

  it("adds a spotted business only when a person says so, with its source, and writes to nobody", async () => {
    const s = await setup();
    rows = [
      { business: "Club Studio", domain: "clubstudio.example", fact: "Opened a gym.", geography: "1824 W. Slaughter Lane, Austin, TX 78748", sourceUrl: "https://news.example/club" },
      { business: "Never Again LLC", fact: "Opened an office.", sourceUrl: "https://news.example/never" },
    ];
    await s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "openings" });
    await settle(t);
    expect(await t.run((ctx) => ctx.db.query("prospectorOrganizations").collect())).toHaveLength(0);
    const { spotted } = await s.view();
    const id = (name: string) => spotted.find((row) => row.name === name)!.id;
    const office = await addMember(t, s.as, s.companyId, "office-w", "office");
    expect(await refusal(office.mutation(api.prospectorWatches.add, { companyId: s.companyId, spottedId: id("Club Studio") }))).toBe("Not allowed.");
    const other = await company(t, "owner-x", "Another Company");
    expect(await refusal(other.as.mutation(api.prospectorWatches.add, { companyId: other.companyId, spottedId: id("Club Studio") }))).not.toBe("");

    const { organizationId } = await s.as.mutation(api.prospectorWatches.add, { companyId: s.companyId, spottedId: id("Club Studio") });
    // Pressed twice: still one business.
    expect((await s.as.mutation(api.prospectorWatches.add, { companyId: s.companyId, spottedId: id("Club Studio") })).organizationId).toBe(organizationId);
    const org = await t.run((ctx) => ctx.db.get(organizationId as Id<"prospectorOrganizations">));
    expect(org).toMatchObject({ name: "Club Studio", domain: "clubstudio.example", stage: "new", owner: "prospector", address: { postalCode: "78748", state: "TX" } });
    const facts = await t.run((ctx) => ctx.db.query("prospectorFacts").collect());
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ usable: false, source: { url: "https://news.example/club" } });
    expect(await t.run((ctx) => ctx.db.query("prospectorMessages").collect())).toHaveLength(0);

    await t.run((ctx) => ctx.db.insert("prospectorExclusions", { companyId: s.companyId, kind: "name", value: nameKeyOf("Never Again LLC"), reason: "Asked by phone.", addedBy: { kind: "reply" }, createdAt: NOW }));
    expect(await refusal(s.as.mutation(api.prospectorWatches.add, { companyId: s.companyId, spottedId: id("Never Again LLC") }))).toMatch(/do-not-contact/);
  }, 30_000);

  it("lists two bids from one city, leaves out a closed one, and drops one once it closes", async () => {
    const s = await setup();
    rows = [
      { business: "City of Round Rock", fact: "Janitorial for libraries.", sourceUrl: "https://city.example/bid/1", deadline: day(NOW + 3 * DAY) },
      { business: "City of Round Rock", fact: "Janitorial for city hall.", sourceUrl: "https://city.example/bid/2" },
      { business: "Travis County", fact: "Custodial services.", sourceUrl: "https://county.example/bid/9", deadline: day(NOW - DAY) },
    ];
    await s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "bids" });
    await settle(t);
    const { spotted } = await s.view();
    expect(spotted.map((row) => row.fact).sort()).toEqual(["Janitorial for city hall.", "Janitorial for libraries."]);
    expect(await refusal(s.as.mutation(api.prospectorWatches.add, { companyId: s.companyId, spottedId: spotted[0]!.id }))).toMatch(/isn't here/);
    vi.setSystemTime(NOW + 5 * DAY);
    expect((await s.view()).spotted.map((row) => row.fact)).toEqual(["Janitorial for city hall."]);
  }, 30_000);

  it("keeps a post on X by its link, never by who wrote it", async () => {
    const s = await setup();
    onX = true;
    rows = [{ business: "Pat Doe", fact: "@patdoe asked for a move-out clean on Friday.", sourceUrl: "https://x.com/patdoe/status/99" }];
    await s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "x_requests" });
    await settle(t);
    expect((await s.view()).spotted[0]).toMatchObject({ name: "Someone on X", fact: "someone asked for a move-out clean on Friday.", sourceUrl: "https://x.com/i/status/99", adds: false });
    // Nor in the search record behind it, which is in the company's export.
    const kept = await t.run(async (ctx) => [await ctx.db.query("publicResearchRuns").collect(), await ctx.db.query("prospectorSpotted").collect()]);
    expect(JSON.stringify(kept)).not.toMatch(/patdoe|Pat Doe/i);
  }, 30_000);

  it("charges nothing for a look that fails, says why, and tries again the next day", async () => {
    const s = await setup();
    status = 429;
    await s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "expansions" });
    await settle(t);
    expect(await s.spend()).toMatchObject({ used: 0, reserved: 0 });
    expect((await s.view()).watches.find((row) => row.kind === "expansions")!.why).toMatch(/limiting requests/);
    status = 200;
    await later(1.1);
    expect(calls).toBe(2);
    expect((await s.view()).watches.find((row) => row.kind === "expansions")!.why).toBeNull();
  }, 30_000);

  it("stops at Prospector's monthly limit, and while Prospector is paused", async () => {
    const s = await setup(1);
    await s.as.mutation(api.prospectorWatches.turnOn, { companyId: s.companyId, kind: "openings" });
    await settle(t);
    expect(calls).toBe(0);
    expect((await s.view()).watches.find((row) => row.kind === "openings")!.why).toMatch(/1-credit limit/);
    await t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["prospector"] }));
    await later(2);
    expect(calls).toBe(0);
    expect((await s.view()).ready).toMatchObject({ ok: false, reason: expect.stringMatching(/paused/) });
  }, 30_000);
});
