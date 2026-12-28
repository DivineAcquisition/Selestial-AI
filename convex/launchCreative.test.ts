/**
 * The ten marketing drafts, drawn for real: every file here is read back from its own bytes. Two companies with their own
 * color and place, Selestial's own style and one read from a reference, a drawing that fails, and who may do what.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { readMp4, readPng } from "./lib/launch/creative/raster";
import { addMember, drainScheduled, refusal, start, type T } from "../tests/harness";
import { approve, decide, items, launchEnv, outside, ready, type Owner } from "../tests/launchHarness";

let t: T;
beforeEach(() => { launchEnv(); outside(); t = start(); });
afterEach(async () => { await drainScheduled(t); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const rowsOf = (companyId: Id<"companies">) => t.run((ctx) => ctx.db.query("launchCreatives").withIndex("by_company_slot", (q) => q.eq("companyId", companyId)).collect());
const bytesOf = (assetId: Id<"mediaAssets">) => t.run(async (ctx) => { const asset = (await ctx.db.get(assetId))!; const blob = await ctx.storage.get(asset.storageId); return await blob!.arrayBuffer(); });

/** Only the drafts are allowed, so nothing else is published. Waits for `slots` to be finished. */
async function drafted(owner: Owner, color: string, slots: (slot: string) => boolean = () => true) {
  await t.run(async (ctx) => {
    const settings = await ctx.db.query("bookingSettings").withIndex("by_company", (q) => q.eq("companyId", owner.companyId)).first();
    if (settings) await ctx.db.patch(settings._id, { profile: { ...settings.profile, brandColor: color } });
  });
  await decide(owner, (d) => { for (const key of Object.keys(d.authorize) as (keyof typeof d.authorize)[]) d.authorize[key] = key === "media" || key === "services"; });
  await approve(owner);
  const until = Date.now() + 100_000;
  for (;;) {
    const rows = await rowsOf(owner.companyId);
    if (rows.length === 10 && rows.filter((row) => slots(row.slot)).every((row) => row.status === "ready" || row.status === "failed")) return rows;
    if (Date.now() > until) throw new Error(`Still drawing: ${rows.map((row) => `${row.slot} ${row.status}`).join(", ")}`);
    await new Promise((done) => setTimeout(done, 200));
  }
}

/** A short style, as one read from a reference would be. */
const quick = () =>
  t.run(async (ctx) => { await ctx.db.insert("creativeStyles", { version: 1, label: "Quick reference", style: { fps: 24, seconds: [2, 2, 2], transition: "cut", transitionSeconds: 0, enterSeconds: 0.3, staggerSeconds: 0.1 }, reference: { sha256: "a".repeat(64), seconds: 6, shots: 3 }, active: true, addedBy: "staff-a@example.com", createdAt: 0 } as never); });

describe("ten marketing drafts", () => {
  it("draws eight different images and two playable videos, private and free, and nothing of another company's", async () => {
    // A style read from a reference is in use, so its pace is what the videos have.
    await quick();
    const a = await ready(t, { subject: "owner-a", name: "Harbor Home Cleaning" });
    const b = await ready(t, { subject: "owner-b", name: "Lone Star Cleaning", location: "Austin, TX" });
    const rowsA = await drafted(a, "#1f6f78");
    const rowsB = await drafted(b, "#8a2f4f");
    const kept = new Set<string>();
    for (const [rows, company] of [[rowsA, a], [rowsB, b]] as const) {
      expect(rows.map((row) => [row.slot, row.status, row.problem ?? null])).toEqual(rows.map((row) => [row.slot, "ready", null]));
      expect(new Set(rows.map((row) => (row.concept as { hook: string }).hook)).size).toBe(10);
      for (const row of rows) {
        const asset = (await t.run((ctx) => ctx.db.get(row.assetId!)))!;
        expect(asset.companyId).toBe(company.companyId);
        expect(asset.adApproval?.state).not.toBe("approved");
        const bytes = await bytesOf(row.assetId!);
        const read = row.slot.startsWith("video") ? readMp4(new Uint8Array(bytes)) : readPng(new Uint8Array(bytes));
        if (row.slot.startsWith("video")) expect(read).toMatchObject({ width: 1080, height: 1920, frames: 144, seconds: 6 });
        else expect(read).toMatchObject({ width: 1080, height: 1350 });
        kept.add(Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex"));
      }
    }
    // Twenty files, no two the same: neither within a company nor between them.
    expect(kept.size).toBe(20);
    expect(JSON.stringify(rowsB.map((row) => row.concept))).not.toMatch(/Harbor|Baltimore/);
    expect(JSON.stringify([...rowsA, ...rowsB].map((row) => row.concept))).not.toMatch(/\$|% off|guarantee|best in|5-star|certified/i);
    // Nothing was charged, posted or started.
    expect(await t.run(async (ctx) => ({ jobs: (await ctx.db.query("mediaJobs").collect()).length, campaigns: (await ctx.db.query("marketingCampaigns").collect()).length }))).toEqual({ jobs: 0, campaigns: 0 });
    const seen = await b.as.query(api.launchCreative.drafts, { companyId: b.companyId });
    expect(seen).toHaveLength(10);
    expect(await refusal(b.as.query(api.launchCreative.drafts, { companyId: a.companyId }))).toBe("Not found.");
  }, 120_000);

  it("draws again after new words or a failure, keeps the old file until then, and refuses a claim or words that don't fit", async () => {
    const owner = await ready(t, { subject: "owner-a", categories: ["residential"] });
    await quick();
    const first = await drafted(owner, "#1f6f78", (slot) => slot.startsWith("image"));
    const one = first.find((row) => row.slot === "image-1")!;
    const edit = (hook: string, as = owner.as) => as.mutation(api.launchCreative.edit, { companyId: owner.companyId, slot: "image-1", hook, support: "Home cleaning in Baltimore, on a day that suits you.", cta: "See times" });
    expect(await refusal(edit("50% off your first clean"))).toContain("approved offer");
    const crew = await addMember(t, owner.as, owner.companyId, "office", "office");
    expect(await refusal(edit("A calmer Monday", crew))).toBeTruthy();
    await edit("A calmer Monday");
    let row = (await rowsOf(owner.companyId)).find((item) => item.slot === "image-1")!;
    expect(row.assetId).toBe(one.assetId);
    const until = Date.now() + 20_000;
    while (row.status !== "ready" && Date.now() < until) { await new Promise((done) => setTimeout(done, 100)); row = (await rowsOf(owner.companyId)).find((item) => item.slot === "image-1")!; }
    expect(row).toMatchObject({ status: "ready", edited: true });
    expect(row.assetId).not.toBe(one.assetId);
    expect((await t.run((ctx) => ctx.db.get(one.assetId!)))!.archivedAt).toBeDefined();

    // A result that comes back late, from a job that was replaced, is thrown away.
    const late = await t.run((ctx) => ctx.storage.store(new Blob(["late"])));
    expect(await t.mutation(internal.launchCreative.done, { creativeId: row._id, ticket: one.ticket, storageId: late, contentType: "image/png", file: { width: 1080, height: 1350, bytes: 4 } })).toBe(false);
    expect(await t.run((ctx) => ctx.storage.get(late))).toBeNull();

    // One that keeps failing says so, holds nothing else up, and works when tried again.
    const two = first.find((item) => item.slot === "image-2")!;
    await t.run((ctx) => ctx.db.patch(two._id, { status: "drawing", attempts: 3, ticket: "lost", heartbeatAt: 0 }));
    await t.mutation(internal.launchCreative.sweep, {});
    expect((await t.run((ctx) => ctx.db.get(two._id)))!).toMatchObject({ status: "failed" });
    await new Promise((done) => setTimeout(done, 300));
    expect((await items(t, owner.companyId)).get("creative:image-2")!.state).toBe("failed");
    await owner.as.mutation(api.launch.retry, { companyId: owner.companyId, key: "creative:image-2" });
    const again = Date.now() + 20_000;
    while ((await t.run((ctx) => ctx.db.get(two._id)))!.status !== "ready" && Date.now() < again) await new Promise((done) => setTimeout(done, 100));
    expect((await t.run((ctx) => ctx.db.get(two._id)))!.status).toBe("ready");
  }, 120_000);
});
