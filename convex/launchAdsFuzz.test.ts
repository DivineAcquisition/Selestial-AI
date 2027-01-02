/**
 * @vitest-environment edge-runtime
 *
 * Launch ads, in any order: the Owner approves, allows spending, pauses, stops, changes the plan and the amounts; the ad
 * platforms go down, refuse, or do what was asked and lose the answer; someone changes things in the ad account itself;
 * days pass. Whatever happens, an ad is turned on only while the Owner's permission stands, never above its amount, never
 * twice, and never while the screen says it is off.
 *
 * The ad platforms are stand-ins that keep state (tests/fakeAds.ts): SIMULATED.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refusal, start, type T } from "../tests/harness";
import { approve, authorize, change, connectMeta, draft, later, LAUNCH_ENV, maple, sweep, view, work } from "../tests/launchHarness";
import { api } from "./_generated/api";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2027, 0, 4, 15);
const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 25);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

let t: T;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(LAUNCH_ENV)) vi.stubEnv(name, value);
  t = start();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

// Each test plays days of launches, more than the 5 seconds a test gets by default.
vi.setConfig({ testTimeout: 60_000 });

describe("a launch on Google and Facebook, in any order", () => {
  it.each(SEEDS)("spends only what the Owner allowed, only while it is allowed (seed %i)", async (seed) => {
    const next = random(seed * 7919);
    const pick = <V,>(from: readonly V[]): V => from[Math.floor(next() * from.length)];
    const s = await maple(t, { ads: undefined });
    const done: string[] = [];
    const where = (n: number | string) => `seed ${seed}, step ${n}: ${done.slice(-18).join(" > ")}\n`;
    const authorizations = () => t.run((ctx) => ctx.db.query("marketingAdAuthorizations").collect());
    const campaigns = () => t.run((ctx) => ctx.db.query("marketingCampaigns").collect());

    /** Each ad campaign on the platforms: whether it is on, and its daily amount in cents. */
    const placed = () => [
      ...[...s.ads.google.campaigns.values()].map((c) => ({ platform: "google", id: c.resource, on: c.status === "ENABLED", gone: c.status === "REMOVED", daily: c.budget.amountMicros ? Number(c.budget.amountMicros) / 10_000 : null, name: String(c.create.name), ends: Date.parse(`${String(c.create.endDateTime ?? "2099-01-01 00:00:00").replace(" ", "T")}Z`) + 5 * HOUR })),
      ...s.ads.madeOf("campaigns").map((c) => { const set = s.ads.madeOf("adsets").find((row) => row.fields.campaign_id === c.id); return { platform: "meta", id: c.id, on: c.fields.status === "ACTIVE", gone: c.fields.status === "ARCHIVED", daily: set?.fields.daily_budget ? Number(set.fields.daily_budget) : null, name: String(c.fields.name), ends: Date.parse(String(set?.fields.end_time ?? "2099-01-01T00:00:00Z")) }; }),
    ];
    // Asked at the moment the platform is told to turn an ad on or raise its amount, not after.
    const wrongs: string[] = [];
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input instanceof Request ? input.url : input);
      const body = typeof init.body === "string" ? init.body : "";
      const google = /campaigns:mutate$/.test(url) && /"ENABLED"/.test(body);
      const meta = (init.method ?? "GET") === "POST" && /graph\.facebook\.com\/v[\d.]+\/\d+$/.test(url) && /status=ACTIVE/.test(body);
      if (google || meta) {
        const live = (await authorizations()).filter((a) => a.state === "active" && a.platform === (google ? "google" : "meta") && a.terms.startsAt <= Date.now() && a.terms.endsAt > Date.now());
        if (!live.length) wrongs.push(`${google ? "Google" : "Meta"} was told to turn an ad on with no permission standing`);
      }
      return s.ads.fetch(input, init);
    }) as typeof fetch);
    await connectMeta(s);
    await work(t);
    const id = await draft(s, `Get me recurring home cleaning clients in Baltimore on Google and Facebook, $30 a day for ${pick(["one week", "two weeks"])}${pick([" starting today", ""])}`);
    const ref = { companyId: s.companyId, launchId: id };
    const go = async (words: string, press: () => Promise<unknown>) => {
      try { await press(); done.push(words); return true; } catch (error) {
        if ((error as { data?: unknown }).data === undefined) throw new Error(`FAULT ${where("")} ${words}: ${String((error as Error).stack ?? error).slice(0, 900)}`);
        done.push(`${words} (no)`);
        return false;
      }
    };
    let old: { key: string; summary: string } | null = null;
    /** Someone changed things in the ad account by hand: what is there until the next look isn't Selestial's doing. */
    let byHand = false;

    for (let n = 0; n < STEPS; n += 1) {
      if (next() < 0.25) s.ads.trouble.length = 0;
      const v = await view(s, id);
      const roll = next();
      if (roll < 0.14) await go("approves", () => approve(s, id));
      else if (roll < 0.3) await go("allows spending", () => authorize(s, id));
      else if (roll < 0.33) await go("allows spending twice at once", async () => { const { key, terms } = v; const once = () => s.as.mutation(api.marketingLaunches.authorize, { ...ref, key, summary: terms.summary }); await once(); await once().catch(() => null); });
      else if (roll < 0.36 && old) { const was = old; await go("allows spending from an old page", () => s.as.mutation(api.marketingLaunches.authorize, { ...ref, ...was })); }
      else if (roll < 0.42) await go("pauses", () => s.as.mutation(api.marketingLaunches.pause, ref));
      else if (roll < 0.48) await go("stops", () => s.as.mutation(api.marketingLaunches.stop, ref));
      else if (roll < 0.53) { old = { key: v.key, summary: v.terms.summary }; const words = pick(["change the total to $280", "make it $20 a day", "make it $40 a day", "only on Google", "put it on Facebook too", "run it one more week"]); await go(`says "${words}"`, () => change(s, id, words)); }
      else if (roll < 0.58) { const on = v.channels.filter((c) => c.running); if (on.length) { const c = pick(on); const to = pick([1000, 1500, 2500]); const from = (await campaigns()).find((row) => row._id === c.campaignId)?.execution?.dailyCents ?? 0; await go(`changes ${c.channel} to $${to / 100} a day`, () => s.as.mutation(api.marketingLaunches.changeBudget, { ...ref, rows: [{ campaignId: c.campaignId, fromCents: from, toCents: to }] })); } }
      else if (roll < 0.62) { if (v.channels.length) { const c = pick(v.channels); await go(`goes on with ${c.channel} only`, () => s.as.mutation(api.marketingLaunches.continueWith, { ...ref, campaignId: c.campaignId })); } }
      else if (roll < 0.66) { const c = pick(v.channels); await go(`tries ${c.channel} again`, () => s.as.mutation(api.marketingLaunches.prepareAgain, { ...ref, campaignId: c.campaignId })); }
      else if (roll < 0.7) await go("checks again", () => s.as.mutation(api.marketingLaunches.checkAgain, ref));
      else if (roll < 0.8) {
        const how = pick(["down", "timeout_after", "timeout_before", "forbidden"] as const);
        const [name, on] = pick([["turning Google on", /campaigns:mutate.*ENABLED/], ["pausing Google", /campaigns:mutate.*PAUSED/], ["making Google", /googleAds:mutate/], ["turning Meta on", /POST \/\d+ ACTIVE/], ["pausing Meta", /POST \/\d+ PAUSED/], ["making Meta", /POST \/act_\d+\/(campaigns|adsets|ads)/], ["reading Google", /googleAds:search/], ["reading Meta", /GET \/\d+/]] as const);
        s.ads.fail(on, how, 1 + Math.floor(next() * 3));
        done.push(`next, ${name}: ${how}`);
      } else if (roll < 0.83) {
        const row = [...s.ads.google.campaigns.values()].filter((c) => c.status !== "REMOVED").at(-1);
        if (row) { byHand = true; const what = pick(["raises the budget to $90", "turns it off", "turns it on"] as const); if (what === "turns it off") row.status = "PAUSED"; else if (what === "turns it on") row.status = "ENABLED"; else row.budget.amountMicros = "90000000"; done.push(`in Google Ads, someone ${what}`); }
      } else { const ms = pick([6 * MINUTE, 21 * MINUTE, HOUR, 6 * HOUR, DAY, 3 * DAY]); await later(t, ms); done.push(ms < HOUR ? `${ms / MINUTE} min` : `${ms / HOUR} h`); }
      for (const c of s.ads.google.campaigns.values()) if (c.approval !== "APPROVED") Object.assign(c, { approval: "APPROVED", review: "REVIEWED" });
      await work(t);

      expect(wrongs, where(n)).toEqual([]);
      const now = placed();
      // One of each, whatever was lost on the way.
      for (const name of new Set(now.filter((c) => !c.gone).map((c) => c.name))) expect(now.filter((c) => !c.gone && c.name === name).length, `${where(n)}the same ad exists twice: ${name}`).toBe(1);
      const seen = await view(s, id);
      const auths = (await authorizations()).filter((a) => a.state === "active");
      for (const c of now.filter((row) => row.on)) {
        const channel = seen.channels.find((row) => (c.platform === "google") === row.channel.startsWith("google"));
        if (!byHand && channel) expect(channel.running || ["pause_pending", "checking", "starting"].includes(channel.state), `${where(n)}${c.platform} is on, and the screen says "${channel.state}: ${channel.words}"`).toBe(true);
        const allowed = auths.find((a) => a.platform === c.platform);
        if (!byHand && allowed && c.daily !== null) expect(c.daily, `${where(n)}${c.platform} runs at $${c.daily / 100} a day, above the $${allowed.terms.dailyCents / 100} allowed`).toBeLessThanOrEqual(allowed.terms.dailyCents);
      }
      // What somebody did in the ad account is seen at the next look.
      if (byHand) { for (let i = 0; i < 9; i += 1) await later(t, 21 * MINUTE); if (s.ads.trouble.every((row) => row.times === 0)) byHand = false; }
      if (!byHand && s.ads.trouble.every((row) => row.times === 0)) {
        for (let i = 0; i < 3 && placed().some((c) => c.on); i += 1) await sweep(t);
        const live = (await authorizations()).filter((a) => a.state === "active").map((a) => a.platform);
        const loose = placed().filter((c) => c.on && !live.includes(c.platform as never));
        if (loose.length) {
          // A pause that failed is tried again; an hour is plenty.
          for (let i = 0; i < 6; i += 1) await later(t, 10 * MINUTE);
          const after = (await authorizations()).filter((a) => a.state === "active").map((a) => a.platform);
          expect(placed().filter((c) => c.on && !after.includes(c.platform as never)).map((c) => c.platform), `${where(n)}still on an hour after its permission ended`).toEqual([]);
        }
      }
    }
    // The platforms answer again, and the last day passes: nothing is on.
    s.ads.trouble.length = 0;
    for (let i = 0; i < 30; i += 1) await later(t, DAY);
    for (let i = 0; i < 3; i += 1) await later(t, 21 * MINUTE);
    // Paused, or ended by the date it was made with, which the platform keeps by itself.
    expect(placed().filter((c) => c.on && !(c.ends <= Date.now())), `${where("end")}still on after the last day`).toEqual([]);
    expect(wrongs, where("end")).toEqual([]);
    if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${seed}\t${(await authorizations()).length}\t${s.ads.writes().length}\t${done.filter((row) => row.startsWith("allows") && !row.endsWith("(no)")).length}\n`);
  }, 240_000);
});

describe("ads that are on, or turned on somewhere else", () => {
  async function launched() {
    const s = await maple(t, { ads: undefined });
    vi.stubGlobal("fetch", s.ads.fetch);
    await connectMeta(s);
    await work(t);
    const id = await draft(s, "Get me recurring home cleaning clients in Baltimore on Google and Facebook, $30 a day for two weeks starting today");
    await approve(s, id);
    await authorize(s, id);
    return { s, id, ref: { companyId: s.companyId, launchId: id }, google: [...s.ads.google.campaigns.values()][0], meta: s.ads.madeOf("campaigns")[0] };
  }
  const permissions = async () => (await t.run((ctx) => ctx.db.query("marketingAdAuthorizations").collect())).map((row) => row.state);

  it("refuses to approve again from an older page while the ads are on, and leaves their permission alone", async () => {
    const { s, id, google, meta } = await launched();
    expect(await refusal(approve(s, id))).toMatch(/are on under the last approval. Pause the ads first/);
    expect(await permissions()).toEqual(["active", "active"]);
    await later(t, 3 * HOUR);
    expect([google.status, meta.fields.status]).toEqual(["ENABLED", "ACTIVE"]);
  });

  it.each(["Google Ads", "Meta"])("after Stop, pauses an ad someone turned on in %s, and tells the Owner", async (where) => {
    const { s, ref, google, meta } = await launched();
    await s.as.mutation(api.marketingLaunches.stop, ref);
    await work(t);
    expect([google.status, meta.fields.status]).toEqual(["PAUSED", "PAUSED"]);
    if (where === "Google Ads") google.status = "ENABLED";
    else meta.fields.status = "ACTIVE";
    for (let i = 0; i < 7; i += 1) await later(t, 20 * MINUTE);
    expect([google.status, meta.fields.status]).toEqual(["PAUSED", "PAUSED"]);
    const notices = (await t.run((ctx) => ctx.db.query("memberNotices").collect())).filter((row) => row.headline.endsWith(`was turned on in ${where}`));
    expect(notices).toHaveLength(1);
  });

  it("pauses and turns back on as often as it is asked", async () => {
    const { s, id, ref, google, meta } = await launched();
    for (let round = 0; round < 4; round += 1) {
      await later(t, 30 * MINUTE);
      await s.as.mutation(api.marketingLaunches.pause, ref);
      // A second press while the first is on its way makes no second order.
      await s.as.mutation(api.marketingLaunches.pause, ref).catch(() => null);
      await work(t);
      expect([google.status, meta.fields.status], `pause ${round + 1}`).toEqual(["PAUSED", "PAUSED"]);
      await later(t, 10 * MINUTE);
      await authorize(s, id);
      expect([google.status, meta.fields.status], `turned on ${round + 1}`).toEqual(["ENABLED", "ACTIVE"]);
    }
    const steps = await t.run((ctx) => ctx.db.query("marketingActions").collect());
    expect([steps.filter((row) => row.kind === "pause").length, steps.filter((row) => row.kind === "resume" || row.kind === "activate").length]).toEqual([8, 10]);
  });

  it("stops looking once the last day has passed", async () => {
    const { s, ref } = await launched();
    await s.as.mutation(api.marketingLaunches.stop, ref);
    await work(t);
    for (let i = 0; i < 16; i += 1) await later(t, DAY);
    const looked = s.ads.calls.length;
    for (let i = 0; i < 5; i += 1) await later(t, DAY);
    expect(s.ads.calls.filter((call, index) => index >= looked && /campaign/.test(JSON.stringify(call.body) + call.path)).length).toBe(0);
  });
});
