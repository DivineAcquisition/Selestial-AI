/**
 * @vitest-environment edge-runtime
 *
 * Failure simulation (docs/reliability/00-tracker.md, Batch 14): a dependency goes down for a while, then comes
 * back. Each scenario checks four things:
 *  - nothing a person made is lost;
 *  - nothing unchecked is handed out meanwhile;
 *  - staff see one incident, not one per record;
 *  - recovery needs no data repair.
 * Synthetic companies and files only; no provider is called.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { admitFile, fileView } from "./lib/files/intake";
import { backoff, enqueue, MAX_ATTEMPTS } from "./lib/google/jobs";
import { setFileScannerForTests } from "./lib/recruiter/fileScan";

const NOW = Date.UTC(2026, 11, 13, 15, 0);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");

const openIncidents = (t: T, check: string) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.check === check && !row.resolvedAt));
const settle = (t: T) => t.finishAllScheduledFunctions(() => vi.runAllTimers());

async function upload(t: T, companyId: Id<"companies">, bytes: Uint8Array, type: string, policy: "photo" | "document") {
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob([bytes as BlobPart], { type })));
  await t.run((ctx) => admitFile(ctx, { storageId, policy, source: "simulation", companyId, fromLink: false }));
  return storageId;
}

describe("failure simulation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    setFileScannerForTests(null);
    vi.useRealTimers();
  });

  it("rides out a virus scanner outage: holds every upload, raises one incident, and recovers by retrying alone", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");

    // The scanner is down: every scan fails, and each upload is tried again three times before it is held.
    let scannerUp = false;
    const scans = vi.fn(async () => (scannerUp ? { state: "clean" as const, engine: "ClamAV 1.4.2" } : { state: "failed" as const, why: "The malware check answered 503." }));
    setFileScannerForTests(scans);
    const files = [await upload(t, a.companyId, PNG, "image/png", "photo"), await upload(t, a.companyId, PDF, "application/pdf", "document"), await upload(t, b.companyId, PNG, "image/png", "photo")];
    await settle(t);
    expect(scans).toHaveBeenCalledTimes(12);

    // Nothing is lost and nothing unchecked is handed out.
    const checks = await t.run((ctx) => ctx.db.query("fileChecks").collect());
    expect(checks.map((row) => row.status)).toEqual(["scan_failed", "scan_failed", "scan_failed"]);
    for (const storageId of files) {
      expect(await t.run(async (ctx) => (await ctx.storage.get(storageId)) !== null)).toBe(true);
      expect(await t.run((ctx) => fileView(ctx, storageId))).toMatchObject({ url: null, gate: "unfinished" });
    }

    // Staff see one incident for the outage, not one per file or per company.
    await t.mutation(internal.operations.runCheck, { check: "file_checks" });
    const during = await openIncidents(t, "file_checks");
    expect(during).toHaveLength(1);
    expect(during[0]).toMatchObject({ kind: "file_check_held" });
    expect(during[0].title).toContain("3 uploads are held");

    // The scanner comes back. A company can retry only its own files.
    scannerUp = true;
    expect(await refusal(b.as.mutation(api.fileChecks.retry, { companyId: b.companyId, storageId: files[0] }))).toMatch(/not found/i);
    for (const storageId of files.slice(0, 2)) await a.as.mutation(api.fileChecks.retry, { companyId: a.companyId, storageId });
    await settle(t);
    expect(await t.run((ctx) => fileView(ctx, files[0]))).toMatchObject({ url: expect.any(String), gate: "ready" });
    expect(await t.run((ctx) => fileView(ctx, files[2]))).toMatchObject({ url: null, gate: "unfinished" });
    await t.mutation(internal.operations.runCheck, { check: "file_checks" });
    expect((await openIncidents(t, "file_checks"))[0].title).toContain("An upload is held");

    // Once the last held file is checked, the incident closes by itself.
    await b.as.mutation(api.fileChecks.retry, { companyId: b.companyId, storageId: files[2] });
    await settle(t);
    await t.mutation(internal.operations.runCheck, { check: "file_checks" });
    expect(await openIncidents(t, "file_checks")).toEqual([]);
    expect((await t.run((ctx) => ctx.db.query("fileChecks").collect())).map((row) => row.status)).toEqual(["clean", "clean", "clean"]);
  });
  it("rides out a Google outage: work backs off, stops after its tries without being lost, raises one incident per company, and clears on recovery", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");
    const queue = (companyId: Id<"companies">, key: string, again = false) => t.run((ctx) => enqueue(ctx, { companyId, kind: "calendar_sync", key, payload: { range: "week" }, again }));
    const jobs = [(await queue(a.companyId, "calendar:a")).jobId, (await queue(b.companyId, "calendar:b")).jobId];
    const rows = () => t.run(async (ctx) => Promise.all(jobs.map((id) => ctx.db.get(id))));

    // Google answers 503 to every read. Each attempt is the worker's "retry" outcome for a retryable error
    // (googleCall's classification is tested in convex/google.test.ts); the dispatcher is the real one.
    const waits: number[] = [];
    for (let round = 0; round < MAX_ATTEMPTS + 3; round += 1) {
      await t.mutation(internal.googleWork.tick, {});
      for (const job of (await rows()).filter((row) => row!.status === "running")) {
        await t.mutation(internal.googleWork.finish, { jobId: job!._id, outcome: "retry", error: "Google answered 503." });
        const after = (await t.run((ctx) => ctx.db.get(job!._id)))!;
        if (after.status === "queued" && job!.companyId === a.companyId) waits.push(after.nextAt - after.updatedAt);
      }
      vi.setSystemTime(Date.now() + 2 * HOUR + MINUTE);
    }

    // It backed off as designed, never ran more than its tries, and kept the work to run again.
    expect(waits).toEqual([1, 2, 3, 4].map((attempt) => backoff(attempt)));
    for (const row of await rows()) {
      expect(row).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS, payload: JSON.stringify({ range: "week" }) });
      expect(row!.lastError).toBe(`Gave up after ${MAX_ATTEMPTS} attempts: Google answered 503.`);
    }

    // Staff see one incident per company for the stopped work, not one per attempt.
    await t.mutation(internal.operations.runCheck, { check: "google" });
    const during = await openIncidents(t, "google");
    expect(during.map((row) => [row.kind, row.companyId]).sort()).toEqual(
      [
        ["google_job_failed", a.companyId],
        ["google_job_failed", b.companyId],
      ].sort(),
    );

    // Google is back. Queuing the same work again reuses the job (its key), runs it once, and the incidents close.
    for (const [companyId, key] of [
      [a.companyId, "calendar:a"],
      [b.companyId, "calendar:b"],
    ] as const) {
      expect(await queue(companyId, key, true)).toMatchObject({ repeated: false, status: "queued" });
    }
    await t.mutation(internal.googleWork.tick, {});
    for (const job of await rows()) await t.mutation(internal.googleWork.finish, { jobId: job!._id, outcome: "done" });
    expect((await rows()).map((row) => [row!.status, row!.attempts])).toEqual([
      ["done", 1],
      ["done", 1],
    ]);
    expect(await t.run(async (ctx) => (await ctx.db.query("googleJobs").collect()).length)).toBe(2);
    await t.mutation(internal.operations.runCheck, { check: "google" });
    expect(await openIncidents(t, "google")).toEqual([]);
  });
});
