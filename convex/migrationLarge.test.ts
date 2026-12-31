/**
 * @vitest-environment edge-runtime
 *
 * Moving a larger company over: exports that come in several files of the same kind of record. Every row of every file has
 * to be written once, whatever the files' lengths, whenever the import is interrupted.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

vi.setConfig({ testTimeout: 120_000 });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const clientsCsv = (file: number, count: number) => `Customer ID,First Name,Last Name,Email,Service Street,Service City,Service State,Service Zip\n${Array.from({ length: count }, (_, i) => `${file}-${i},Client${file}x${i},Smith,c${file}x${i}@example.com,${i + 1} Road ${file},Austin,TX,78701`).join("\n")}\n`;

async function opened(files: number[]) {
  const t = start();
  const { as, companyId } = await company(t, "owner-large", "Larger Cleaning");
  await as.mutation(api.migration.open, { companyId });
  await as.mutation(api.migration.save, { companyId, revision: 1, source: "jobber" });
  for (const [at, count] of files.entries()) {
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob([clientsCsv(at + 1, count)], { type: "text/csv" })));
    await as.mutation(api.migration.addFile, { companyId, storageId, name: `clients-${at + 1}.csv` });
    await settle(t);
  }
  for (const file of (await as.query(api.migration.view, { companyId }))!.files) await as.mutation(api.migration.setMapping, { companyId, fileId: file.id, mapping: file.mapping, confirm: true });
  await settle(t);
  return { t, as, companyId };
}
const clients = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("customers").collect()).filter((row) => row.companyId === companyId).length);

it("writes every row of every file, though several files hold the same kind of record", async () => {
  const { t, as, companyId } = await opened([70, 55, 61]);
  await as.mutation(api.migration.startImport, { companyId });
  await settle(t);
  expect(await clients(t, companyId)).toBe(186);
  const report = (await as.query(api.migration.report, { companyId }))!;
  expect(report.kinds.find((row) => row.kind === "customers")).toMatchObject({ source: 186, created: 186, awaiting: 0 });
});

it("passes over one row it can't write, and none of the rows in the same place of the other files", async () => {
  const { t, as, companyId } = await opened([5, 5, 5]);
  const runId = await as.mutation(api.migration.startImport, { companyId });
  // The step keeps failing, as a deploy in the middle of it would leave it: found again by the sweep, one row at a time.
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.state.kind === "pending" && job.name.includes("runStep")) await ctx.scheduler.cancel(job._id);
    await ctx.db.patch(runId, { attempts: 3, leaseUntil: NOW - 1 });
  });
  await t.mutation(internal.migration.sweep, {});
  await settle(t);
  const report = (await as.query(api.migration.report, { companyId }))!;
  expect(report.kinds.find((row) => row.kind === "customers")).toMatchObject({ created: 14, failed: 1, awaiting: 0 });
  expect(await clients(t, companyId)).toBe(14);
});

it("brings older history in another round, on the clients already here, once nothing is held", async () => {
  const { t, as, companyId } = await opened([3]);
  const first = (await as.query(api.migration.view, { companyId }))!.migration.id;
  expect(await refusal(as.mutation(api.migration.another, { companyId, after: first }))).toMatch(/Import these files first/);
  await as.mutation(api.migration.startImport, { companyId });
  await settle(t);
  // A visit still waiting for the Owner's release belongs to this round, so the next one waits for it.
  const jobId = await t.run(async (ctx) => {
    const customer = (await ctx.db.query("customers").collect()).find((row) => row.companyId === companyId)!;
    const row = (await ctx.db.query("migrationRows").collect())[0];
    const cleaner = await ctx.db.insert("cleaners", { companyId, name: "Maria", engagement: "employee", status: "onboarding", skills: [], serviceAreas: [], createdAt: NOW, migration: { migrationId: first, held: true } } as never);
    await ctx.db.insert("migrationLinks", { companyId, migrationId: first, source: "jobber", kind: "cleaners", externalId: "E1", table: "cleaners", recordId: cleaner, rowId: row._id, createdAt: NOW } as never);
    expect(customer).toBeTruthy();
    return cleaner;
  });
  expect(await refusal(as.mutation(api.migration.another, { companyId, after: first }))).toMatch(/Release your imported schedule/);
  await t.run((ctx) => ctx.db.patch(jobId as Id<"cleaners">, { migration: { migrationId: first, held: false } } as never));

  const second = await as.mutation(api.migration.another, { companyId, after: first });
  // Pressed again: the same round.
  expect(await as.mutation(api.migration.another, { companyId, after: first })).toBe(second);
  const view = (await as.query(api.migration.view, { companyId }))!;
  expect(view.migration).toMatchObject({ id: second, status: "open", step: "files", source: "jobber" });
  expect(view.files).toEqual([]);

  const csv = `Visit ID,Customer ID,Service,Completed Date,Price,Cleaner,Status\n${Array.from({ length: 50 }, (_, i) => `H${i},1-${i % 3},Standard Clean,2025-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")},$140.00,Maria,Completed`).join("\n")}\n`;
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob([csv], { type: "text/csv" })));
  await as.mutation(api.migration.addFile, { companyId, storageId, name: "history-2025.csv" });
  await settle(t);
  for (const file of (await as.query(api.migration.view, { companyId }))!.files) await as.mutation(api.migration.setMapping, { companyId, fileId: file.id, mapping: file.mapping, confirm: true });
  await settle(t);
  await as.mutation(api.migration.startImport, { companyId });
  await settle(t);
  expect((await as.query(api.migration.report, { companyId }))!.kinds).toMatchObject([{ kind: "history", source: 50, created: 50, awaiting: 0 }]);
  const kept = await t.run(async (ctx) => ({ history: await ctx.db.query("importedHistory").collect(), customers: (await ctx.db.query("customers").collect()).filter((row) => row.companyId === companyId) }));
  expect(kept.customers).toHaveLength(3);
  expect(new Set(kept.history.map((row) => row.customerId)).size).toBe(3);
});
