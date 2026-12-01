/**
 * @vitest-environment edge-runtime
 *
 * The daily removal of uploads nobody filed (platform review P5-005). It read the first 200 uploads of all companies,
 * filed ones included; filed ones stay, so once there were 200 of them an abandoned upload was never removed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start } from "../tests/harness";
import { internal } from "./_generated/api";

const DAY = 24 * 60 * 60 * 1000;

describe("removing abandoned agreement uploads", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("removes an upload nobody filed, however many filed documents came before it, and keeps the filed ones", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { abandoned, abandonedFile, filedCount } = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      const filedFile = await ctx.storage.store(new Blob(["%PDF-1.4 filed"], { type: "application/pdf" }));
      const row = { companyId, contentType: "application/pdf", size: 14, access: "company" as const, extraction: { state: "read" as const }, scan: "not_scanned" as const, uploadedBy: member._id };
      // Two hundred filed documents from earlier in the year.
      for (let i = 0; i < 200; i += 1) await ctx.db.insert("agreementFiles", { ...row, storageId: filedFile, name: `agreement-${i}.pdf`, classification: "agreement", createdAt: NOW - 60 * DAY + i });
      // An upload two days ago that nobody filed.
      const abandonedFile = await ctx.storage.store(new Blob(["%PDF-1.4 abandoned"], { type: "application/pdf" }));
      const abandoned = await ctx.db.insert("agreementFiles", { ...row, storageId: abandonedFile, name: "scan.pdf", classification: "unclassified", createdAt: NOW - 2 * DAY });
      return { abandoned, abandonedFile, filedCount: 200 };
    });
    await t.mutation(internal.agreementFiles.cleanup, {});
    const after = await t.run(async (ctx) => ({ row: await ctx.db.get(abandoned), file: await ctx.storage.get(abandonedFile), filed: (await ctx.db.query("agreementFiles").collect()).filter((row) => row.classification === "agreement").length }));
    expect(after.row).toBeNull();
    expect(after.file).toBeNull();
    expect(after.filed).toBe(filedCount);
  });

  it("keeps an upload from less than a day ago", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const id = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      const storageId = await ctx.storage.store(new Blob(["%PDF-1.4"], { type: "application/pdf" }));
      return ctx.db.insert("agreementFiles", { companyId, storageId, name: "new.pdf", contentType: "application/pdf", size: 8, classification: "unclassified", access: "company", extraction: { state: "pending" }, scan: "not_scanned", uploadedBy: member._id, createdAt: NOW - 2 * 60 * 60 * 1000 });
    });
    await t.mutation(internal.agreementFiles.cleanup, {});
    expect(await t.run((ctx) => ctx.db.get(id))).not.toBeNull();
  });
});
