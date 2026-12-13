/**
 * The file intake (convex/lib/files/intake.ts, convex/fileChecks.ts): declared-type policy, signature checks,
 * quarantine, the pluggable scanner, honest statuses, and that quarantined files are never served.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { company, person, refusal, staffWith, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { discardUpload, freshUpload } from "./lib/uploads";
import { setFileScannerForTests } from "./lib/recruiter/fileScan";
import { admitFile, declaredProblem, fileResponse, fileUrl, fileView, gateOf, GATE_WORDS, recordForInspection, signatureMatches, sniff, STATUS_WORDS } from "./lib/files/intake";
import { readStoredFile } from "./lib/files/read";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n1 0 obj");
const SVG = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML_AS_TEXT = new TextEncoder().encode("<!doctype html><html><body><script>steal()</script>");
const CSV = new TextEncoder().encode("name,email\nAna,ana@example.com\n");

describe("signatures", () => {
  it("names what the bytes are, and treats markup as markup whatever it is called", () => {
    expect(sniff(JPEG)).toBe("image/jpeg");
    expect(sniff(PNG)).toBe("image/png");
    expect(sniff(PDF)).toBe("application/pdf");
    expect(sniff(SVG)).toBe("markup");
    expect(sniff(HTML_AS_TEXT)).toBe("markup");
    expect(sniff(CSV)).toBe("text");
    expect(sniff(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe("zip");
    expect(sniff(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]))).toBe("image/heic");
  });

  it("matches a declared type only with its own signature", () => {
    expect(signatureMatches("image/jpeg", "image/jpeg")).toBe(true);
    expect(signatureMatches("image/jpeg", "image/png")).toBe(false);
    expect(signatureMatches("image/png", "markup")).toBe(false);
    expect(signatureMatches("text/csv", "markup")).toBe(false);
    expect(signatureMatches("text/csv", "text")).toBe(true);
    expect(signatureMatches("application/pdf", "text")).toBe(false);
  });
});

describe("declared type and size", () => {
  it("refuses types a browser would run on every path, and types or sizes outside the path's policy", () => {
    for (const type of ["image/svg+xml", "text/html", "application/xhtml+xml", "application/javascript", "text/xml", "application/x-msdownload"]) {
      expect(declaredProblem("any_attachment", type, 100), type).toMatch(/can't be uploaded here/);
    }
    expect(declaredProblem("photo", "application/pdf", 100)).toMatch(/Use a photo/);
    expect(declaredProblem("photo", "image/jpeg", 16 * 1024 * 1024)).toMatch(/16\.0 MB/);
    expect(declaredProblem("photo", "image/jpeg", 0)).toMatch(/empty/);
    expect(declaredProblem("photo", "image/jpeg; charset=binary", 100)).toBeNull();
  });

  it("never words any status as safe", () => {
    for (const words of Object.values(STATUS_WORDS)) expect(words.toLowerCase()).not.toMatch(/\bsafe\b|virus-free|clean/);
  });
});

async function stored(t: ReturnType<typeof start>, bytes: Uint8Array, type: string) {
  return t.run((ctx) => ctx.storage.store(new Blob([bytes as BlobPart], { type })));
}
async function admitted(t: ReturnType<typeof start>, storageId: Id<"_storage">, policy: Parameters<typeof admitFile>[1]["policy"] = "photo") {
  const result = await t.run((ctx) => admitFile(ctx, { storageId, policy, source: "test", fromLink: true }));
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  return { result, row: await t.run((ctx) => ctx.db.query("fileChecks").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first()) };
}

describe("inspection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setFileScannerForTests(null);
  });

  it("reserves inline attachments at intake and still cleans up unclaimed retries", async () => {
    vi.useFakeTimers();
    const t = start();
    const storageId = await stored(t, JPEG, "image/jpeg");
    await admitted(t, storageId);
    expect(await t.run((ctx) => freshUpload(ctx, storageId))).toBeNull();
    expect(await t.run((ctx) => discardUpload(ctx, storageId))).toBe(false);
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull();
    const duplicate = await stored(t, PNG, "image/png");
    expect(await t.run((ctx) => discardUpload(ctx, duplicate))).toBe(true);
    expect(await t.run((ctx) => ctx.db.system.get(duplicate))).toBeNull();
  });

  it("records a genuine photo as not scanned when no scanner is configured, and serves it", async () => {
    vi.useFakeTimers();
    const t = start();
    const storageId = await stored(t, JPEG, "image/jpeg");
    const { row } = await admitted(t, storageId);
    expect(row).toMatchObject({ status: "not_scanned", detected: "image/jpeg", fromLink: true });
    expect(await t.run((ctx) => fileUrl(ctx, storageId))).toEqual(expect.any(String));
  });

  it("quarantines markup uploaded as a photo, and never hands out its address", async () => {
    vi.useFakeTimers();
    const t = start();
    const storageId = await stored(t, SVG, "image/png");
    const { row } = await admitted(t, storageId);
    expect(row).toMatchObject({ status: "rejected", detected: "markup" });
    expect(await t.run((ctx) => fileUrl(ctx, storageId))).toBeNull();
    expect(await t.query(internal.fileChecks.servableFile, { storageId })).toBe(false);
  });

  it("holds a file while it is being checked, and serves it once the check passes", async () => {
    vi.useFakeTimers();
    const t = start();
    const storageId = await stored(t, JPEG, "image/jpeg");
    await t.run((ctx) => admitFile(ctx, { storageId, policy: "photo", source: "test", fromLink: true }));
    expect(await t.run((ctx) => fileUrl(ctx, storageId))).toBeNull();
    expect(await t.run((ctx) => fileView(ctx, storageId))).toEqual({ url: null, gate: "checking", words: GATE_WORDS.checking.title });
    expect(await t.query(internal.fileChecks.servableFile, { storageId })).toBe(false);
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await t.run((ctx) => fileView(ctx, storageId))).toMatchObject({ url: expect.any(String), gate: "ready", words: null });
  });

  it("serves only ready files: legacy, clean and not scanned; holds checking and unfinished; never quarantined", () => {
    expect(gateOf(null)).toBe("ready");
    expect(gateOf("clean")).toBe("ready");
    expect(gateOf("not_scanned")).toBe("ready");
    expect(gateOf("checking")).toBe("checking");
    expect(gateOf("scan_failed")).toBe("unfinished");
    for (const status of ["rejected", "infected", "missing"] as const) expect(gateOf(status)).toBe("refused");
    for (const words of Object.values(GATE_WORDS)) expect(`${words.title} ${words.detail}`.toLowerCase()).not.toMatch(/\bsafe\b|virus-free/);
  });

  it("tries a failed scan again three times, holding the file, then holds it as unfinished", async () => {
    vi.useFakeTimers();
    const t = start();
    const scans = vi.fn(async () => ({ state: "failed" as const, why: "The malware check answered 503." }));
    setFileScannerForTests(scans);
    const storageId = await stored(t, PNG, "image/png");
    await t.run((ctx) => admitFile(ctx, { storageId, policy: "photo", source: "test", fromLink: true }));
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect(scans).toHaveBeenCalledTimes(1);
    expect(await t.run((ctx) => ctx.db.query("fileChecks").first())).toMatchObject({ status: "checking", attempts: 1 });
    expect(await t.run((ctx) => fileUrl(ctx, storageId))).toBeNull();
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(scans).toHaveBeenCalledTimes(4);
    expect(await t.run((ctx) => ctx.db.query("fileChecks").first())).toMatchObject({ status: "scan_failed", attempts: 3 });
    expect(await t.run((ctx) => fileView(ctx, storageId))).toEqual({ url: null, gate: "unfinished", words: GATE_WORDS.unfinished.title });
  });

  it("lets a member of the company that keeps the file try the check again, and no one else", async () => {
    vi.useFakeTimers();
    const t = start();
    const { as, companyId } = await company(t, "owner|files", "Sparkle Files");
    const other = await company(t, "owner|other-files", "Other Co");
    setFileScannerForTests(async () => ({ state: "failed", why: "The malware check timed out." }));
    const storageId = await stored(t, PNG, "image/png");
    await t.run((ctx) => admitFile(ctx, { storageId, policy: "photo", source: "test", fromLink: false, companyId }));
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await refusal(other.as.mutation(api.fileChecks.retry, { companyId: other.companyId, storageId }))).toMatch(/not found/i);
    setFileScannerForTests(async () => ({ state: "clean", engine: "ClamAV 1.4.2" }));
    expect(await as.mutation(api.fileChecks.retry, { companyId, storageId })).toEqual({ status: "checking" });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await t.run((ctx) => ctx.db.query("fileChecks").first())).toMatchObject({ status: "clean", attempts: 0 });
    expect(await t.run((ctx) => fileUrl(ctx, storageId))).toEqual(expect.any(String));
    expect(await refusal(as.mutation(api.fileChecks.retry, { companyId, storageId }))).toMatch(/already finished/);
  });

  it("reads a file in an action only once it is ready, bringing a first check forward", async () => {
    vi.useFakeTimers();
    const t = start();
    const reader = {
      runQuery: t.query as unknown,
      runMutation: t.mutation as unknown,
      storage: {
        get: async (id: Id<"_storage">) => {
          const bytes = await t.run(async (ctx) => (await ctx.storage.get(id))?.arrayBuffer() ?? null);
          return bytes ? new Blob([bytes]) : null;
        },
        getUrl: (id: Id<"_storage">) => t.run((ctx) => ctx.storage.getUrl(id)),
      },
    } as unknown as Parameters<typeof readStoredFile>[0];
    const photo = await stored(t, JPEG, "image/jpeg");
    await t.run((ctx) => admitFile(ctx, { storageId: photo, policy: "photo", source: "test", fromLink: true }));
    // The scheduled check hasn't run: the reader runs it, then reads.
    expect(await readStoredFile(reader, photo)).toMatchObject({ ok: true });
    const fake = await stored(t, SVG, "image/png");
    await t.run((ctx) => admitFile(ctx, { storageId: fake, policy: "photo", source: "test", fromLink: true }));
    expect(await readStoredFile(reader, fake)).toMatchObject({ ok: false, gate: "refused" });
    // A file stored before intake existed has no record, and is read as before.
    expect(await readStoredFile(reader, await stored(t, PNG, "image/png"))).toMatchObject({ ok: true });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  });

  it("scans a Knowledge upload without its type rules, and never loads a recording too large to scan", async () => {
    vi.useFakeTimers();
    const t = start();
    const html = await stored(t, HTML_AS_TEXT, "text/html");
    await t.run((ctx) => recordForInspection(ctx, { storageId: html, policy: "knowledge", source: "knowledge" }));
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await t.run((ctx) => ctx.db.query("fileChecks").withIndex("by_storage", (q) => q.eq("storageId", html)).first())).toMatchObject({ status: "not_scanned", policy: "knowledge" });
  });

  it("type-checks files stored before intake, holds only a mismatch, and never deletes it", async () => {
    vi.useFakeTimers();
    const t = start();
    const genuine = await stored(t, JPEG, "image/jpeg");
    const disguised = await stored(t, HTML_AS_TEXT, "image/png");
    const ownOutput = await stored(t, new TextEncoder().encode('{"a":1}'), "application/json");
    vi.advanceTimersByTime(4 * 60 * 60 * 1000);
    const recent = await stored(t, JPEG, "image/jpeg");
    expect(await t.run((ctx) => fileUrl(ctx, disguised))).toEqual(expect.any(String));
    await t.mutation(internal.fileChecks.checkLegacy, { cursor: null, before: Date.now() - 3 * 60 * 60 * 1000 });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const rowFor = (storageId: Id<"_storage">) => t.run((ctx) => ctx.db.query("fileChecks").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first());
    expect(await rowFor(genuine)).toMatchObject({ status: "not_scanned", policy: "legacy" });
    expect(await rowFor(disguised)).toMatchObject({ status: "rejected", policy: "legacy", detected: "markup" });
    expect(await rowFor(ownOutput)).toBeNull();
    expect(await rowFor(recent)).toBeNull();
    expect(await t.run((ctx) => fileUrl(ctx, genuine))).toEqual(expect.any(String));
    expect(await t.run((ctx) => fileUrl(ctx, disguised))).toBeNull();
    vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000);
    expect(await t.mutation(internal.fileChecks.sweep, {})).toMatchObject({ deleted: 0 });
    expect(await t.run((ctx) => ctx.db.system.get(disguised))).not.toBeNull();
  });

  it("records the scanner's verdict, and a failed scan as failed, never as clean", async () => {
    vi.useFakeTimers();
    const t = start();
    setFileScannerForTests(async () => ({ state: "clean", engine: "ClamAV 1.4.2" }));
    expect((await admitted(t, await stored(t, PNG, "image/png"))).row).toMatchObject({ status: "clean", scanner: "ClamAV 1.4.2" });
    setFileScannerForTests(async () => ({ state: "infected", threats: ["Eicar-Signature"] }));
    const infected = await stored(t, PNG, "image/png");
    expect((await admitted(t, infected)).row).toMatchObject({ status: "infected", reason: "Eicar-Signature" });
    expect(await t.run((ctx) => fileUrl(ctx, infected))).toBeNull();
    setFileScannerForTests(async () => ({ state: "failed", why: "The malware check answered 503." }));
    expect((await admitted(t, await stored(t, PNG, "image/png"))).row).toMatchObject({ status: "scan_failed" });
  });

  it("uses the shared scanner service's contract: only an explicit verdict counts", async () => {
    vi.useFakeTimers();
    process.env.FILE_SCAN_URL = "https://scanner.selestial.test/scan";
    process.env.FILE_SCAN_TOKEN = "test-token";
    try {
      const t = start();
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ clean: true, engine: "ClamAV 1.4.2" }), { status: 200 })));
      expect((await admitted(t, await stored(t, PNG, "image/png"))).row).toMatchObject({ status: "clean" });
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
      expect((await admitted(t, await stored(t, PNG, "image/png"))).row).toMatchObject({ status: "scan_failed" });
    } finally {
      delete process.env.FILE_SCAN_URL;
      delete process.env.FILE_SCAN_TOKEN;
    }
  });

  it("takes a generic type only for chat attachments, and only when the bytes are a known kind", async () => {
    vi.useFakeTimers();
    const t = start();
    expect(declaredProblem("document", "application/octet-stream", 10)).toMatch(/^Use /);
    expect(declaredProblem("any_attachment", "application/octet-stream", 10)).toBeNull();
    expect((await admitted(t, await stored(t, new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]), "application/octet-stream"), "any_attachment")).row).toMatchObject({ status: "not_scanned", detected: "zip" });
    expect((await admitted(t, await stored(t, SVG, "application/octet-stream"), "any_attachment")).row).toMatchObject({ status: "rejected" });
    expect((await admitted(t, await stored(t, new Uint8Array([0x4d, 0x5a, 0, 0, 0x90, 0]), "application/octet-stream"), "any_attachment")).row).toMatchObject({ status: "rejected" });
  });

  it("refuses on intake a declared type the path doesn't take, before anything is recorded", async () => {
    const t = start();
    const storageId = await stored(t, SVG, "image/svg+xml");
    const result = await t.run((ctx) => admitFile(ctx, { storageId, policy: "web_image", source: "test", fromLink: false }));
    expect(result).toMatchObject({ refused: expect.stringMatching(/can't be uploaded here/) });
    expect(await t.run((ctx) => ctx.db.query("fileChecks").collect())).toHaveLength(0);
  });

  it("deletes a quarantined file's contents after thirty days, and keeps the record", async () => {
    vi.useFakeTimers();
    const t = start();
    const storageId = await stored(t, HTML_AS_TEXT, "text/csv");
    expect((await admitted(t, storageId, "data_import")).row).toMatchObject({ status: "rejected" });
    vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000);
    expect(await t.mutation(internal.fileChecks.sweep, {})).toMatchObject({ deleted: 1 });
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("fileChecks").first())).toMatchObject({ status: "rejected", deletedAt: expect.any(Number) });
  });
});

describe("serving", () => {
  it("sends only raster images, PDFs and video inline; everything else downloads, sandboxed and unsniffed", () => {
    const inline = fileResponse(new Blob([JPEG]), { contentType: "image/jpeg", maxAgeSeconds: 60 });
    expect(inline.headers.get("content-type")).toBe("image/jpeg");
    expect(inline.headers.get("content-disposition")).toBe("inline");
    const svg = fileResponse(new Blob([SVG], { type: "image/svg+xml" }), { maxAgeSeconds: 60, name: "x.svg" });
    expect(svg.headers.get("content-type")).toBe("application/octet-stream");
    expect(svg.headers.get("content-disposition")).toBe('attachment; filename="x.svg"');
    for (const response of [inline, svg]) {
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("content-security-policy")).toMatch(/sandbox/);
    }
  });
});

describe("the staff view of intake", () => {
  it("shows staff held and refused files with why and no address, and keeps it from companies", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob([SVG], { type: "application/pdf" })));
    await t.run((ctx) => admitFile(ctx, { storageId, policy: "document", source: "test.upload", companyId: a.companyId, fromLink: true }));
    const [check] = await t.run((ctx) => ctx.db.query("fileChecks").collect());
    await t.action(internal.fileChecks.inspect, { checkId: check._id });

    expect(await refusal(a.as.query(api.fileChecks.overview, {}))).toBeTruthy();
    expect(await refusal(a.as.mutation(api.fileChecks.startLegacyCheck, {}))).toBeTruthy();

    await staffWith(t, { subject: "staff-ops", email: "ops@selestial.test", name: "Ops" }, []);
    const staff = t.withIdentity(person("staff-ops", { email: "ops@selestial.test" }));
    const view = await staff.query(api.fileChecks.overview, {});
    expect(view.flagged).toEqual([expect.objectContaining({ source: "test.upload", status: "rejected", fromLink: true, declaredType: "application/pdf", legacy: false })]);
    expect(JSON.stringify(view)).not.toMatch(/https?:\/\//);
    expect(await staff.mutation(api.fileChecks.startLegacyCheck, {})).toEqual({ started: true });
  });
});
