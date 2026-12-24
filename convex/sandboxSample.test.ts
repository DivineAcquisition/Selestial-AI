/** The sandbox's sample business, loaded through the product's own functions (docs/environments/07-sample-business.md). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { start, type T } from "../tests/harness";
import { generated, ioFor, loaderFor, SAMPLE_NOW, sandboxCompany, sandboxForEachTest } from "../tests/sandboxSampleHarness";
import { batchProblems } from "../scripts/sandbox-data/batch.mjs";
import { cleanupPreview, outcomes, preview, session } from "../scripts/sandbox-data/core.mjs";
import { destination, run } from "../scripts/sandbox-data/load.mjs";
import { api } from "./_generated/api";
import schema from "./schema";

sandboxForEachTest();

/** Anything that tries to leave fails the test. */
const left = vi.fn(async (input: unknown) => {
  throw new Error(`A request tried to leave: ${String(input)}`);
});
beforeEach(() => {
  left.mockClear();
  vi.stubGlobal("fetch", left);
});

/** Every business row there is, by table. The event log and the workers' own bookkeeping are left out. */
const BOOKKEEPING = new Set(["events", "rateLimits"]);
async function everything(t: T): Promise<Record<string, string[]>> {
  return t.run(async (ctx) => {
    const out: Record<string, string[]> = {};
    for (const table of Object.keys(schema.tables)) {
      if (BOOKKEEPING.has(table)) continue;
      const rows = await ctx.db.query(table as "jobs").collect();
      if (rows.length) out[table] = rows.map((row) => row._id as string).sort();
    }
    return out;
  });
}
const sizes = (rows: Record<string, string[]>) => Object.fromEntries(Object.entries(rows).map(([table, ids]) => [table, ids.length]));
const small = () => generated({ customers: 24, cleaners: 4 });

describe("the whole batch", () => {
  it("loads once, keeps what a person changed on a second run, sends nothing, and adds a day once", async () => {
    const t = start();
    const { as, companyId } = await sandboxCompany(t);
    const batch = generated();
    const seen = await preview(loaderFor(t, as, companyId, batch));
    expect(seen.inserts).toEqual({ customers: 80, properties: 92, cleaners: 12, recurring: 31, bookings: 31, history: 323, balances: 24 });
    expect((await everything(t)).customers).toBeUndefined();

    const first = loaderFor(t, as, companyId, batch);
    const result = await run("apply", first, "2026-12-24");
    expect(result.trouble).toEqual([]);
    expect(result.import.status).toBe("done");
    expect(result.import.rows).toEqual({ customers: 80, properties: 92, cleaners: 12, recurring: 31, bookings: 31, history: 323, balances: 24 });
    expect(result.import.problems).toEqual([]);
    expect(Object.values(result.inputs as Record<string, Record<string, number>>).reduce((sum, row) => sum + (row["not run"] ?? 0) + (row.failed ?? 0), 0)).toBe(0);
    expect(result.supporting.failed).toBeUndefined();

    const rows = await t.run(async (ctx) => ({
      jobs: await ctx.db.query("jobs").collect(),
      plans: await ctx.db.query("servicePlans").collect(),
      cleaners: await ctx.db.query("cleaners").collect(),
      messages: await ctx.db.query("messages").collect(),
      applications: await ctx.db.query("applications").collect(),
      links: await ctx.db.query("applicantLinks").collect(),
      approvals: await ctx.db.query("approvals").collect(),
      invoices: await ctx.db.query("invoices").collect(),
      won: await ctx.db.query("salesOpportunities").collect(),
      suppressions: await ctx.db.query("suppressions").collect(),
      assignments: await ctx.db.query("assignments").collect(),
    }));
    // The migration's holds stand: nothing the import brought was released to fill a screen.
    expect(rows.cleaners.filter((row) => row.status === "onboarding")).toHaveLength(12);
    expect(rows.plans.filter((row) => row.state === "setup")).toHaveLength(31);
    expect(rows.suppressions.length).toBeGreaterThan(0);
    // Work in every state: covered, left for the Owner, unstaffed, done and called off.
    expect(rows.approvals.some((row) => row.status === "approved")).toBe(true);
    expect(rows.approvals.some((row) => row.status === "pending")).toBe(true);
    expect(rows.jobs.some((row) => row.status === "cancelled")).toBe(true);
    expect(rows.jobs.filter((row) => row.status === "completed").length).toBeGreaterThanOrEqual(10);
    expect(rows.won.filter((row) => row.stage === "won")).toHaveLength(1);
    expect(rows.invoices.map((row) => row.status)).toEqual(["draft", "draft", "draft"]);
    // Nobody is on two visits at once.
    const byId = new Map(rows.jobs.map((row) => [row._id, row]));
    for (const one of rows.assignments.filter((row) => row.status === "accepted"))
      for (const other of rows.assignments.filter((row) => row.status === "accepted" && row.cleanerId === one.cleanerId && row._id !== one._id)) {
        const [a, b] = [byId.get(one.jobId)!, byId.get(other.jobId)!];
        expect(a.endsAt <= b.startsAt || b.endsAt <= a.startsAt).toBe(true);
      }
    // Nothing left, and no link was handed out.
    expect(left).not.toHaveBeenCalled();
    expect(new Set(rows.messages.map((row) => row.status))).toEqual(new Set(["not_sent"]));
    expect(rows.links.every((row) => row.revokedAt !== undefined)).toBe(true);
    expect(rows.applications.some((row) => ["offer_sent", "invited"].includes(row.stage))).toBe(false);

    // A person edits a customer and moves a visit. Another run, from a second tab, touches neither.
    const customerId = first.ids.customers.values().next().value!.id as never;
    await as.mutation(api.customers.update, { companyId, customerId, preferences: "Rings the bell twice." });
    const planned = first.visits.find((row: { kind: string; id: string | null }) => row.kind === "planned" && row.id)!;
    const job = byId.get(planned.id as never)!;
    const moved = job.startsAt + 5 * 60_000;
    await t.run((ctx) => ctx.db.patch(job._id, { startsAt: moved }));
    const before = await everything(t);
    const again = await run("apply", loaderFor(t, as, companyId, batch, 8), "2026-12-24");
    expect(sizes(await everything(t))).toEqual(sizes(before));
    expect(await everything(t)).toEqual(before);
    expect(again.inputs).toEqual(result.inputs);
    await t.run(async (ctx) => {
      expect((await ctx.db.get(customerId as (typeof job)["customerId"]))?.preferences).toBe("Rings the bell twice.");
      expect((await ctx.db.get(job._id))?.startsAt).toBe(moved);
    });

    // The same namespace with another first day would move dates under the same IDs.
    const shifted = generated({ start: "2026-12-26" });
    await expect(run("apply", loaderFor(t, as, companyId, { ...shifted, manifest: { ...shifted.manifest, namespace: batch.manifest.namespace } }), "2026-12-26")).rejects.toThrow(/already loaded with 2026-12-24/);

    // Two days on, one fresh day, once.
    vi.setSystemTime(SAMPLE_NOW + 2 * 86_400_000);
    const added = await run("day", loaderFor(t, as, companyId, batch, 9), "2026-12-26");
    expect(added.trouble).toEqual([]);
    expect(added.added.made.every((row: { outcome: string }) => row.outcome === "created")).toBe(true);
    const after = await everything(t);
    expect(after.jobs.length).toBe(before.jobs.length + 2);
    await run("day", loaderFor(t, as, companyId, batch, 10), "2026-12-26");
    expect(await everything(t)).toEqual(after);
    expect(left).not.toHaveBeenCalled();

    // A cleanup is only ever counted.
    const cleanup = await cleanupPreview(loaderFor(t, as, companyId, batch));
    expect(cleanup.removed).toBe(0);
    expect(cleanup.wouldCover.importedHistory).toBe(323);
    expect(await everything(t)).toEqual(after);
  });
});

describe("a run that is cut off", () => {
  it.each([12, 45, 120, 200])("carries on after it stopped at write %i, with no row twice", async (stopAt) => {
    const batch = small();
    const whole = start();
    const one = await sandboxCompany(whole);
    await run("apply", loaderFor(whole, one.as, one.companyId, batch), "2026-12-24");

    const t = start();
    const { as, companyId } = await sandboxCompany(t);
    const io = ioFor(t, as);
    let writes = 0;
    let cut = false;
    // The write lands and its answer is lost: the worst place to stop.
    const broken = {
      ...io,
      mutation: async (name: string, args: Record<string, unknown>) => {
        if (cut) throw new Error("The connection is gone.");
        const answer = await io.mutation(name, args);
        writes += 1;
        if (writes === stopAt) {
          cut = true;
          throw new Error("The connection is gone.");
        }
        return answer;
      },
    };
    await run("apply", session({ io: broken, batch, companyId, holder: 1 }), "2026-12-24").catch(() => {});
    expect(cut).toBe(true);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    const result = await run("apply", loaderFor(t, as, companyId, batch, 2), "2026-12-24");
    expect(result.trouble).toEqual([]);
    const [a, b] = [sizes(await everything(t)), sizes(await everything(whole))];
    for (const table of ["customers", "properties", "cleaners", "servicePlans", "jobs", "importedHistory", "openingBalances", "salesOpportunities", "applications", "applicants", "hiringNeeds", "marketingCampaigns", "prospectorOrganizations", "prospectorCampaigns", "careMessages", "invoices", "bookings", "calendarEvents", "qualityCases"]) expect([table, a[table]]).toEqual([table, b[table]]);
  });

  it("lets one run write at a time", async () => {
    const t = start();
    const { as, companyId } = await sandboxCompany(t);
    const one = loaderFor(t, as, companyId, small(), 1);
    await one.guard(true);
    await expect(run("apply", loaderFor(t, as, companyId, small(), 2), "2026-12-24")).rejects.toThrow(/Another run is loading/);
    expect((await everything(t)).customers).toBeUndefined();
  });
});

describe("where it may run", () => {
  const target = async (change: Record<string, string | undefined>) => {
    const t = start();
    const { as, companyId } = await sandboxCompany(t);
    const before = await everything(t);
    const saved = Object.fromEntries(Object.keys(change).map((key) => [key, process.env[key]]));
    for (const [key, value] of Object.entries(change)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    try {
      const s = loaderFor(t, as, companyId, small());
      await expect(run("apply", s, "2026-12-24")).rejects.toThrow();
      await expect(as.mutation(api.sandboxSample.lease, { companyId, holder: 1 })).rejects.toThrow();
      await expect(as.mutation(api.sandboxSample.note, { companyId, entries: [] })).rejects.toThrow();
    } finally {
      for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    expect(await everything(t)).toEqual(before);
  };

  it("is refused on production, on the demo and on a backend with another name", async () => {
    await target({ SANDBOX: undefined, SANDBOX_DEPLOYMENT: undefined });
    await target({ SANDBOX_DEPLOYMENT: "other-animal-123" });
    await target({ SANDBOX: undefined, SANDBOX_DEPLOYMENT: undefined, PRESENTER_DEMO: "on", DEMO_DEPLOYMENT: "quiet-sandbox-456" });
  });

  it("is refused when anything could leave", async () => {
    await target({ SANDBOX_ALLOWED_HOSTS: "api.stripe.com" });
    await target({ SANDBOX_LIVE_AI: "on" });
    await target({ TEST_RECIPIENTS: "someone@example.com" });
  });

  it("is the Owner's alone, and reaches no other company", async () => {
    const t = start();
    const mine = await sandboxCompany(t);
    const theirs = await sandboxCompany(t, "other", "Another test company");
    await expect(run("apply", loaderFor(t, theirs.as, mine.companyId, small()), "2026-12-24")).rejects.toThrow();
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === mine.companyId)!;
      await ctx.db.patch(member._id, { role: "manager" });
    });
    await expect(run("apply", loaderFor(t, mine.as, mine.companyId, small()), "2026-12-24")).rejects.toThrow();
    const customers = await t.run((ctx) => ctx.db.query("customers").collect());
    expect(customers).toEqual([]);
  });

  it("never takes a production key or a key for another address", () => {
    expect(destination({ CONVEX_DEV_URL: "https://quiet-sandbox-456.convex.cloud", CONVEX_DEV_DEPLOY_KEY: "prod:quiet-sandbox-456|x" }).refused).toMatch(/not a development key/);
    expect(destination({ CONVEX_DEV_URL: "https://happy-animal-123.convex.cloud", CONVEX_DEV_DEPLOY_KEY: "dev:quiet-sandbox-456|x" }).refused).toMatch(/different backends/);
    expect(destination({}).refused).toBeTruthy();
    expect(destination({ CONVEX_DEV_URL: "https://quiet-sandbox-456.convex.cloud", CONVEX_DEV_DEPLOY_KEY: "dev:quiet-sandbox-456|x" }).refused).toBeUndefined();
  });
});

describe("a batch that doesn't hold together", () => {
  it.each([
    ["a customer nobody has", (row: Record<string, unknown>) => ({ ...row, customer: "sba4eeba12-C9999" })],
    ["another customer's property", (row: Record<string, unknown>, other: Record<string, unknown>) => ({ ...row, property: other.property })],
  ])("is refused before anything is written: %s", async (_what, change) => {
    const t = start();
    const { as, companyId } = await sandboxCompany(t);
    const before = await everything(t);
    const batch = small();
    const at = batch.inputs.findIndex((row: { property?: string; customer?: string }) => row.property && row.customer);
    const other = batch.inputs.find((row: { property?: string; customer?: string }) => row.property && row.customer !== batch.inputs[at].customer)!;
    const broken = { ...batch, inputs: batch.inputs.map((row: Record<string, unknown>, index: number) => (index === at ? change(row, other) : row)) };
    expect(batchProblems(batch)).toEqual([]);
    expect(batchProblems(broken).length).toBeGreaterThan(0);
    await expect(run("apply", loaderFor(t, as, companyId, broken), "2026-12-24")).rejects.toThrow(/problems/);
    expect(await everything(t)).toEqual(before);
  });

  it("counts every input under its own outcome", async () => {
    const t = start();
    const { as, companyId } = await sandboxCompany(t);
    const s = loaderFor(t, as, companyId, small());
    await s.target();
    expect(Object.values(outcomes(s).inputs as Record<string, Record<string, number>>).every((row) => Object.keys(row).join() === "not run")).toBe(true);
  });
});
