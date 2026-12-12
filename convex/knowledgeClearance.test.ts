/**
 * @vitest-environment edge-runtime
 *
 * Company Knowledge reads a file, or hands it to a model, only once the shared file intake has cleared it
 * (convex/lib/files/intake.ts). A recent, unclaimed upload proves nothing about what a file is: before this, an
 * uploaded file was read the moment it arrived, no intake check was ever recorded for it, and the original was handed
 * out as a lasting storage address. The scanner is a stand-in (setFileScannerForTests).
 */
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { clearanceOf } from "./lib/files/intake";
import { knowledgeFileRequestValid } from "./lib/knowledge/fileLinks";
import { setKnowledgeModelForTests } from "./lib/knowledge/model";
import { setFileScannerForTests } from "./lib/recruiter/fileScan";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
let modelReads = 0;

function docx(text: string): Uint8Array {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:body></w:document>`;
  return zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8(xml) });
}
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_BYTES = strToU8("%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n%%EOF");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  modelReads = 0;
  process.env.ACTION_LINK_SECRET = "k".repeat(40);
  process.env.CONVEX_SITE_URL = "https://site.selestial.test";
  setKnowledgeModelForTests({
    organize: async () => ({ ok: false, state: "failed", note: "Not used here." }),
    read: async () => {
      modelReads += 1;
      return { ok: true, reading: { isDocument: true, pages: 1, markdown: "# Hours\nWe clean 8 to 5.", uncertain: [], handwriting: false }, usage: { inputTokens: 100, outputTokens: 10 }, model: { provider: "anthropic" as const, model: "test-model", rates: { inputPerMTok: 3, outputPerMTok: 15 } } };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  setKnowledgeModelForTests(null);
  setFileScannerForTests(null);
  for (const name of ["ACTION_LINK_SECRET", "CONVEX_SITE_URL", "FILE_SCAN_REQUIRED"]) delete process.env[name];
});

async function setup() {
  const t = start();
  const owner = await company(t, "owner-kc", "Clearance Cleaning");
  await owner.as.mutation(api.knowledgeBase.start, { companyId: owner.companyId });
  return { t, ...owner };
}
type S = Awaited<ReturnType<typeof setup>>;

async function upload(s: S, bytes: Uint8Array, name: string, type: string, keepOriginal = false, run = true) {
  const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([bytes as BlobPart], { type })));
  const added = await s.as.mutation(api.knowledgeSources.addUpload, { companyId: s.companyId, storageId, name, keepOriginal });
  if (run) await settle(s.t);
  return { ...added, storageId };
}
const sourceOf = (s: S, id: Id<"knowledgeSources">) => s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: id });
const checks = (s: S) => s.t.run(async (ctx) => ctx.db.query("fileChecks").collect());

describe("Company Knowledge waits for file intake", () => {
  it("records an intake check for an upload and reads nothing until it has a verdict", async () => {
    const s = await setup();
    const { sourceId, storageId } = await upload(s, docx("We arrive within a two-hour window."), "Policies.docx", DOCX, false, false);
    const check = (await checks(s)).find((row) => row.storageId === storageId);
    expect(check).toMatchObject({ source: "knowledge.upload", policy: "knowledge", companyId: s.companyId, status: "checking" });
    // The intake inspection hasn't run: extract looks, sees no verdict, and leaves the file unread.
    await s.t.run(async (ctx) => {
      const pending = await ctx.db.system.query("_scheduled_functions").collect();
      expect(pending.map((job) => job.name).sort()).toEqual(expect.arrayContaining(["fileChecks:inspect", "knowledgeSources:extract"]));
    });
    await s.t.action(internal.knowledgeSources.extract, { sourceId });
    expect((await sourceOf(s, sourceId)).status).toBe("queued");
    await settle(s.t);
    const read = await sourceOf(s, sourceId);
    expect(read.status).toBe("ready");
    expect(read.text).toContain("two-hour window");
    expect((await checks(s)).find((row) => row.storageId === storageId)?.status).toBe("not_scanned");
  });

  it("never reads a file whose bytes aren't the type it says, and doesn't keep it", async () => {
    const s = await setup();
    const { sourceId, storageId } = await upload(s, strToU8("<html><script>alert(1)</script></html>"), "notes.txt", "text/plain", true);
    const source = await sourceOf(s, sourceId);
    expect(source.status).toBe("failed");
    expect(source.statusNote).toMatch(/isn't the type it says/);
    expect(source.text).toBeNull();
    expect((await checks(s)).find((row) => row.storageId === storageId)?.status).toBe("rejected");
  });

  it("refuses a web page at once, like every other upload path", async () => {
    const s = await setup();
    const { sourceId, storageId } = await upload(s, strToU8("<html><body>Hi</body></html>"), "page.html", "text/html");
    expect(await sourceOf(s, sourceId)).toMatchObject({ status: "unsupported", text: null });
    expect(await s.t.run(async (ctx) => ctx.db.system.get(storageId))).toBeNull();
  });

  it("never reads, charges or sends to a model a file the virus check flagged, or whose check didn't finish", async () => {
    const s = await setup();
    setFileScannerForTests(async () => ({ state: "infected", threats: ["Eicar-Signature"] }));
    const flagged = await upload(s, PDF_BYTES, "Handbook.pdf", "application/pdf");
    expect(await sourceOf(s, flagged.sourceId)).toMatchObject({ status: "failed", text: null });
    expect((await sourceOf(s, flagged.sourceId)).statusNote).toMatch(/virus check flagged it/);

    setFileScannerForTests(async () => ({ state: "failed", why: "The malware check answered 503." }));
    const unfinished = await upload(s, strToU8("%PDF-1.4\nanother\n%%EOF"), "Prices.pdf", "application/pdf");
    expect(await sourceOf(s, unfinished.sourceId)).toMatchObject({ status: "failed", text: null });
    expect((await sourceOf(s, unfinished.sourceId)).statusNote).toMatch(/virus check didn't finish/);
    expect(modelReads).toBe(0);
  });

  it("reads a PDF the scanner cleared, after the go-ahead, and rechecks at the go-ahead", async () => {
    const s = await setup();
    setFileScannerForTests(async () => ({ state: "clean", engine: "ClamAV 1.4.2" }));
    const { sourceId, storageId } = await upload(s, PDF_BYTES, "Hours.pdf", "application/pdf");
    expect((await sourceOf(s, sourceId)).status).toBe("awaiting_confirmation");
    // Quarantined after the go-ahead was offered (a later sweep, a staff action): the go-ahead is refused, nothing charged.
    const check = (await checks(s)).find((row) => row.storageId === storageId)!;
    await s.t.run(async (ctx) => ctx.db.patch(check._id, { status: "infected" }));
    expect(await refusal(s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId }))).toMatch(/virus check flagged it\. Nothing was charged/);
    expect(modelReads).toBe(0);
    await s.t.run(async (ctx) => ctx.db.patch(check._id, { status: "clean" }));
    expect(await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId })).toMatchObject({ ok: true });
    await settle(s.t);
    expect(modelReads).toBe(1);
  });

  it("with FILE_SCAN_REQUIRED=on and no scanner, reads no file but pasted text still works", async () => {
    const s = await setup();
    process.env.FILE_SCAN_REQUIRED = "on";
    const { sourceId } = await upload(s, docx("Pets must be secured."), "Pets.docx", DOCX);
    expect(await sourceOf(s, sourceId)).toMatchObject({ status: "failed", text: null });
    expect((await sourceOf(s, sourceId)).statusNote).toMatch(/until virus checking is set up/);
    const pasted = await s.as.mutation(api.knowledgeSources.addText, { companyId: s.companyId, label: "Pets", text: "Pets must be secured before the visit." });
    expect((await sourceOf(s, pasted.sourceId)).status).toBe("ready");
  });

  it("hands out the original only as a signed, expiring address, checked again on every request", async () => {
    const s = await setup();
    const { sourceId } = await upload(s, docx("Keep me."), "Keep.docx", DOCX, true);
    const url = (await s.as.query(api.knowledgeSources.originalUrl, { companyId: s.companyId, sourceId, asOf: NOW }))!;
    expect(url).toMatch(new RegExp(`^https://site\\.selestial\\.test/knowledge-files/${sourceId}\\?exp=\\d+&sig=`));
    const parsed = new URL(url);
    expect(await knowledgeFileRequestValid(sourceId, parsed.searchParams.get("exp"), parsed.searchParams.get("sig"), NOW)).toBe(true);
    // Expired, or for another source: refused.
    expect(await knowledgeFileRequestValid(sourceId, parsed.searchParams.get("exp"), parsed.searchParams.get("sig"), NOW + 61 * 60_000)).toBe(false);
    const other = await upload(s, docx("Another."), "Other.docx", DOCX, true);
    expect(await knowledgeFileRequestValid(other.sourceId, parsed.searchParams.get("exp"), parsed.searchParams.get("sig"), NOW)).toBe(false);
    expect(await s.t.query(internal.knowledgeSources.fileForLink, { sourceId })).not.toBeNull();
    // Removing the source revokes the address at once.
    await s.as.mutation(api.knowledgeSources.remove, { companyId: s.companyId, sourceId });
    await settle(s.t);
    expect(await s.t.query(internal.knowledgeSources.fileForLink, { sourceId })).toBeNull();
    // Another company can't mint or follow an address to it.
    const b = await company(s.t, "owner-kb", "Other Cleaning");
    expect(await refusal(b.as.query(api.knowledgeSources.originalUrl, { companyId: b.companyId, sourceId: other.sourceId, asOf: NOW }))).toBeTruthy();
  });

  it("calls a file cleared only on a settled verdict", () => {
    expect(clearanceOf("clean", true)).toEqual({ state: "cleared" });
    expect(clearanceOf("not_scanned", false)).toEqual({ state: "cleared" });
    expect(clearanceOf("not_scanned", true).state).toBe("blocked");
    expect(clearanceOf("checking", false)).toEqual({ state: "waiting" });
    for (const status of ["scan_failed", "rejected", "infected", "missing"] as const) expect(clearanceOf(status, false).state).toBe("blocked");
    expect(clearanceOf(null, false)).toEqual({ state: "unchecked" });
  });
});
