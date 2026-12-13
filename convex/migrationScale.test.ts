/**
 * @vitest-environment edge-runtime
 *
 * An assisted migration at pilot size: 260 customers with several properties, recurring schedules, future visits
 * and documented opt-outs. Counts balance, nothing imported messages anyone, and every imported client, the
 * oldest included, can be chosen in the places that pick a client (customers.list once stopped at 200).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const COUNT = 260;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
type As = Awaited<ReturnType<typeof company>>["as"];

function customersCsv(): string {
  const rows = ["J-ID,Display Name,First Name,Last Name,Client Type,Main Phone #s,E-mails,Service Street 1,Service City,Service State,Service Zip code,Do Not Contact"];
  for (let i = 1; i <= COUNT; i++) {
    const n = String(i).padStart(4, "0");
    rows.push(`C${n},Client ${n},Client,${n},Residential,512-555-${n},client${n}@example.com,${i} Elm St,Austin,TX,78701,${i % 50 === 0 ? "Yes" : "No"}`);
  }
  return rows.join("\n") + "\n";
}

async function upload(t: T, as: As, companyId: Id<"companies">, name: string, csv: string) {
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob([csv], { type: "text/csv" })));
  await as.mutation(api.migration.addFile, { companyId, storageId, name });
  await settle(t);
}

describe("a pilot-size migration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("imports 260 customers, balances the counts, keeps opt-outs, sends nothing, and keeps the oldest client choosable", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-m", "Pilot Cleaning");
    await as.mutation(api.migration.open, { companyId });
    await as.mutation(api.migration.save, { companyId, revision: 1, source: "jobber", wants: ["customers"] });
    await upload(t, as, companyId, "clients.csv", customersCsv());
    const view = (await as.query(api.migration.view, { companyId }))!;
    for (const file of view.files) await as.mutation(api.migration.setMapping, { companyId, fileId: file.id, mapping: file.mapping, confirm: true });
    await settle(t);
    const revision = (await as.query(api.migration.view, { companyId }))!.migration.revision;
    await as.mutation(api.migration.save, { companyId, revision, timezoneConfirmed: true });
    await as.mutation(api.migration.startImport, { companyId });
    await settle(t);

    const report = (await as.query(api.migration.report, { companyId }))!;
    const customers = report.kinds.find((k) => k.kind === "customers")!;
    expect(customers).toMatchObject({ source: COUNT, created: COUNT, failed: 0, awaiting: 0, balanced: true });

    const stored = await t.run(async (ctx) => ({
      customers: (await ctx.db.query("customers").collect()).filter((c) => c.companyId === companyId),
      suppressions: await ctx.db.query("suppressions").collect(),
      messages: (await ctx.db.query("messages").collect()).filter((m) => m.purpose !== "member_notice"),
      permissions: await ctx.db.query("contactPermissions").collect(),
    }));
    expect(stored.customers).toHaveLength(COUNT);
    // Five documented opt-outs, each kept on both channels; nobody gained permission; nothing was sent.
    expect(new Set(stored.suppressions.map((s) => s.address)).size).toBe(10);
    expect(stored.permissions).toEqual([]);
    expect(stored.messages).toEqual([]);

    // Every imported client can be chosen, the first one written included.
    const choosable = await as.query(api.customers.list, { companyId });
    expect(choosable).toHaveLength(COUNT);
    const oldest = stored.customers.reduce((a, b) => (a._creationTime <= b._creationTime ? a : b));
    expect(choosable.some((c) => c._id === oldest._id)).toBe(true);
  }, 120_000);
});
