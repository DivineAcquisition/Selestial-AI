/**
 * Many companies at once in Prospector's five views, and a directory deep enough to page through for a while. The mix of what people do is the brief's:
 * 45% looking, 20% opening a business, 10% saving, 10% finding contacts, 10% campaigns and replies, 5% credits.
 *
 * What it can show: that nothing is lost or shown twice across pages, that companies never see or pay for each other, and that every balance adds up after
 * thousands of steps in a random order. What it can't: how fast the real database is, or what its own retries do when many write one row at once.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { setProspectorTransportForTests } from "../../convex/lib/prospector/providers/transport";
import { reconcile } from "../../convex/lib/prospector/wallet/ledger";
import { cleaner, load, places, record, type Cleaner } from "../directoryHarness";
import { drainScheduled, start, type T } from "../harness";
import { fixtures, page, prospectorTransport, type Fixtures } from "../prospectorFixtures";

const SIZE = Number(process.env.STRESS ?? 1);
const SEED = Number(process.env.STRESS_SEED ?? 20270102);
const KINDS = ["dental_clinic", "gym", "restaurant", "attorney_or_law_firm", "preschool", "hotel", "manufacturer"];
const NOW = Date.UTC(2027, 2, 1, 15, 0);

function dice(seed: number) {
  let state = seed % 2_147_483_647;
  const next = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  return { next, pick: <X>(from: readonly X[]) => from[Math.floor(next() * from.length)]! };
}
const quantile = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))]!;

/** Most of them in two crowded places and the rest spread thin, on shared and missing websites, as the real thing is. */
function directory(count: number, random: ReturnType<typeof dice>) {
  return places(
    Array.from({ length: count }, (_, i) => {
      const crowded = random.next() < 0.7;
      const spread = crowded ? 0.02 : 0.15;
      return record({ name: `Business ${String(i).padStart(5, "0")}`, kind: random.pick(KINDS), primary: undefined, street: `${i + 1} Test Street`, lat: 30.267 + (random.next() - 0.5) * spread + (crowded && i % 2 ? 0.05 : 0), lng: -97.743 + (random.next() - 0.5) * spread, zip: "78701", site: i % 10 === 0 ? null : `https://business-${i}.example` });
    }),
  );
}

describe("Prospector's five views under load", () => {
  let t: T;
  let fx: Fixtures;
  beforeAll(() => {
    for (const [name, value] of Object.entries({ PROSPECTOR_VIEWS: "on", PROSPECTOR_DIRECTORY: "on", HUNTER_API_KEY: "hunter-fixture-key", HUNTER_PLATFORM_USE: "approved" })) vi.stubEnv(name, value);
  });
  afterAll(() => {
    setProspectorTransportForTests(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  const fresh = () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    t = start();
  };
  const clock = () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  };

  it("pages through a deep directory with nothing missing and nothing twice, and the same again while it is being added to", async () => {
    fresh();
    const random = dice(SEED);
    const c = await cleaner(t, "owner-deep", "Deep Cleaning", { miles: 12 });
    const found = directory(1500 * SIZE, random);
    await load(t, found);
    clock();
    const times: number[] = [];
    const walk = async (during?: (pages: number) => Promise<void>) => {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const before = performance.now();
        const answer: { rows: { id: string }[]; cursor: string | null } = await c.as.query(api.prospectorDiscover.businesses, { companyId: c.companyId, view: "all", ...(cursor ? { cursor } : {}) });
        times.push(performance.now() - before);
        seen.push(...answer.rows.map((row) => row.id));
        cursor = answer.cursor;
        pages += 1;
        await during?.(pages);
      } while (cursor && pages < 2000);
      return { seen, pages };
    };
    const first = await walk();
    expect(first.seen).toHaveLength(found.length);
    expect(new Set(first.seen).size).toBe(found.length);
    // Businesses saved while someone else is paging: nothing already on the list is shown twice or dropped.
    const again = await walk(async (pages) => {
      if (pages % 10 === 0) await c.as.mutation(api.prospectorDiscover.save, { companyId: c.companyId, placeId: first.seen[first.seen.length - pages]! as Id<"directoryPlaces"> });
    });
    const original = new Set(first.seen);
    const kept = again.seen.filter((id) => original.has(id));
    expect(new Set(again.seen).size).toBe(again.seen.length);
    const savedAs = new Set((await t.run((ctx) => ctx.db.query("prospectorOrganizations").collect())).map((row) => String(row.placeId)));
    expect([...original].filter((id) => !kept.includes(id) && !savedAs.has(id))).toEqual([]);
    console.info(`[stress] ${found.length} businesses in ${first.pages} pages; a page took ${quantile(times, 0.5).toFixed(0)} ms at the middle and ${quantile(times, 0.95).toFixed(0)} ms at the 95th percentile in the test database`);
  });

  it("keeps companies apart and every balance right through a mixed crowd", async () => {
    fresh();
    const random = dice(SEED + 1);
    const companies: Cleaner[] = [];
    for (let i = 0; i < Math.min(100, Math.max(10, 10 * SIZE)); i += 1) companies.push(await cleaner(t, `owner-crowd-${i}`, `Crowd ${i}`, { miles: 8 + (i % 4) * 3 }));
    const wallets = companies.filter((_, i) => i % 2 === 0).map((c) => c.companyId);
    vi.stubEnv("PROSPECTOR_WALLET", wallets.join(","));
    const found = directory(Math.round(300 * Math.max(1, SIZE)), random);
    await load(t, found);
    clock();
    const sites = found.flatMap((place) => (place.domain ? [place.domain] : []));
    fx = fixtures({
      people: Object.fromEntries(sites.map((site, i) => [site, i % 4 === 0 ? [] : [{ first: "Pat", last: `Person${i}`, email: `pat@${site}`, position: "Office Manager" }]])),
      verify: Object.fromEntries(sites.map((site, i) => [`pat@${site}`, i % 5 === 0 ? "invalid" : "valid"])),
    });
    for (const site of sites) fx.sites[site] = { home: page("A business", "A business.") };
    setProspectorTransportForTests(prospectorTransport(fx));

    const times: Record<string, number[]> = {};
    const refused: Record<string, number> = {};
    const mine = new Map<string, Id<"prospectorOrganizations">[]>(companies.map((c) => [c.companyId, []]));
    const steps = 500 * SIZE;
    const one = async (i: number) => {
      const c = random.pick(companies);
      const { companyId } = c;
      const accounts = mine.get(companyId)!;
      const roll = random.next();
      const timed = async <X>(what: string, work: () => Promise<X>): Promise<X | null> => {
        const before = performance.now();
        try {
          return await work();
        } catch (error) {
          const words = (error as { data?: { message?: string } }).data?.message;
          // Said no in words: expected when two press at once or credits run out. Anything else is a failure.
          if (!words) throw error;
          refused[words.replace(/\d+/g, "N").slice(0, 60)] = (refused[words.replace(/\d+/g, "N").slice(0, 60)] ?? 0) + 1;
          return null;
        } finally {
          (times[what] ??= []).push(performance.now() - before);
        }
      };
      if (roll < 0.45 || !accounts.length) {
        const list = await timed("look", () => c.as.query(api.prospectorDiscover.businesses, { companyId, view: "all", ...(random.next() < 0.4 ? { segments: [random.pick(["dental", "fitness", "restaurant"])] } : {}), ...(random.next() < 0.3 ? { miles: random.pick([2, 5, 10]) } : {}) }));
        const row = list?.rows.length ? random.pick(list.rows) : null;
        if (row && (roll < 0.12 || !accounts.length)) {
          const placeId = await t.run((ctx) => Promise.resolve(ctx.db.normalizeId("directoryPlaces", row.id)));
          if (placeId) {
            const saved = await timed("save", () => c.as.mutation(api.prospectorDiscover.save, { companyId, placeId }));
            if (saved && !accounts.includes(saved.organizationId)) accounts.push(saved.organizationId);
          }
        }
      } else if (roll < 0.65) {
        const record = await timed("open", () => c.as.query(api.prospectorDiscover.next, { companyId, organizationId: random.pick(accounts) }));
        expect(record).not.toBeNull();
      } else if (roll < 0.75) {
        const list = await timed("look", () => c.as.query(api.prospectorDiscover.businesses, { companyId, view: "all" }));
        const open = list?.rows.filter((row) => !row.saved) ?? [];
        const placeId = open.length ? await t.run((ctx) => Promise.resolve(ctx.db.normalizeId("directoryPlaces", random.pick(open).id))) : null;
        if (placeId) {
          const [a, b] = await Promise.all([0, 1].map(() => timed("save", () => c.as.mutation(api.prospectorDiscover.save, { companyId, placeId }))));
          expect(a!.organizationId).toBe(b!.organizationId);
          if (!accounts.includes(a!.organizationId)) accounts.push(a!.organizationId);
        }
      } else if (roll < 0.85) {
        const organizationId = random.pick(accounts);
        const next = await c.as.query(api.prospectorDiscover.next, { companyId, organizationId });
        if (next?.quote?.ok) {
          const { credits } = next.quote;
          await Promise.all([0, 1].map(() => timed("find", () => c.as.mutation(api.prospectorDiscover.findContact, { companyId, organizationId, credits, requestId: `press-${i}` }))));
        }
      } else if (roll < 0.95) {
        await timed("campaigns", () => c.as.query(api.prospectorDiscover.campaigns, { companyId }));
        await timed("opportunities", () => c.as.query(api.prospectorDiscover.opportunities, { companyId }));
      } else {
        await timed("credits", () => c.as.query(api.prospectorDiscover.shell, { companyId }));
        await timed("credits", () => c.as.query(api.prospectorDiscover.receipts, { companyId }));
        // Someone else's business, by its real id: there is nothing there.
        const other = random.pick(companies.filter((row) => row !== c && mine.get(row.companyId)!.length));
        if (other) expect(await c.as.query(api.prospectorDiscover.next, { companyId, organizationId: random.pick(mine.get(other.companyId)!) })).toBeNull();
      }
    };
    const started = performance.now();
    for (let i = 0; i < steps; i += 10) {
      await Promise.all(Array.from({ length: 10 }, (_, j) => one(i + j)));
      if (i % 50 === 0) await drainScheduled(t);
    }
    for (let i = 0; i < 14; i += 1) await drainScheduled(t);
    const seconds = (performance.now() - started) / 1000;

    await t.run(async (ctx) => {
      const [organizations, receipts, spend, runs, holds, messages, sequences, executions] = await Promise.all([ctx.db.query("prospectorOrganizations").collect(), ctx.db.query("prospectorReceipts").collect(), ctx.db.query("prospectorSpend").collect(), ctx.db.query("prospectorRuns").collect(), ctx.db.query("prospectorHolds").collect(), ctx.db.query("prospectorMessages").collect(), ctx.db.query("prospectorSequences").collect(), ctx.db.query("aiExecutions").collect()]);
      expect(messages).toEqual([]);
      expect(sequences).toEqual([]);
      for (const c of companies) {
        const own = organizations.filter((row) => row.companyId === c.companyId);
        // One account for one business, however many pressed Save.
        expect(new Set(own.map((row) => row.placeId)).size).toBe(own.length);
        const paid = receipts.filter((row) => row.companyId === c.companyId);
        expect(paid.every((row) => row.status !== "pending")).toBe(true);
        for (const row of paid) expect(organizations.find((org) => org._id === row.organizationId)?.companyId).toBe(c.companyId);
        const wallet = wallets.includes(c.companyId);
        expect(paid.every((row) => (row.ledger === "wallet") === wallet)).toBe(true);
        const counted = spend.filter((row) => row.companyId === c.companyId);
        expect(counted.reduce((sum, row) => sum + row.used, 0)).toBe(paid.reduce((sum, row) => sum + row.credits, 0));
        expect(counted.every((row) => row.reserved === 0)).toBe(true);
        // None of the plan's credits for a company on the wallet, and none of the wallet's for one that isn't.
        const shared = executions.filter((row) => row.companyId === c.companyId).reduce((sum, row) => sum + (row.charged ?? 0), 0);
        expect(shared).toBe(wallet ? 0 : paid.reduce((sum, row) => sum + row.credits, 0));
        expect(holds.some((row) => row.companyId === c.companyId)).toBe(wallet && paid.length > 0);
        expect(await reconcile(ctx, c.companyId)).toMatchObject({ ok: true, totals: { held: 0, used: wallet ? paid.reduce((sum, row) => sum + row.credits, 0) : 0 } });
      }
      expect(runs.every((row) => row.status === "done" || row.status === "failed")).toBe(true);
      const keys = receipts.map((row) => `${row.companyId}:${row.key}`);
      expect(new Set(keys).size).toBe(keys.length);
    });
    expect(await t.query(internal.prospectorWallet.reconcile, { companyId: companies[0]!.companyId })).toMatchObject({ ok: true });
    console.info(`[stress] seed ${SEED}: ${steps} steps by ${companies.length} companies in ${seconds.toFixed(0)} s, ${fx.calls.filter((call) => call.includes("hunter")).length} stand-in Hunter calls`);
    for (const [what, all] of Object.entries(times)) console.info(`[stress]   ${what.padEnd(14)} ${String(all.length).padStart(5)} times, ${quantile(all, 0.5).toFixed(0)} ms middle, ${quantile(all, 0.95).toFixed(0)} ms 95th`);
    for (const [words, count] of Object.entries(refused)) console.info(`[stress]   said no ${count} times: ${words}`);
  });
});
