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
import { setFileScannerForTests } from "./lib/recruiter/fileScan";

const NOW = Date.UTC(2026, 11, 13, 15, 0);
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
});
