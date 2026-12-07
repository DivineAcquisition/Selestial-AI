/**
 * Platform review (P1-012, P2-106, P2-107, P3-099, P3-100): Company Knowledge corrections and erasure, and the
 * Applicant Brief's handling of files that file intake quarantined. Every provider is a fake and nothing leaves the
 * test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addMember, company, NOW, start } from "../tests/harness";
import { text } from "../tests/applicantFiles";
import { recruiterTestEnv, setup as recruiterSetup, type Setup } from "../tests/recruiterHarness";
import { billing } from "../tests/setupBilling";
import { eraseFromKnowledge } from "./lib/knowledge/erase";
import { setDocumentReaderForTests, type RawReading } from "./lib/recruiter/documentReading";
import { signedApplicantFileUrl } from "./lib/recruiter/fileLinks";

// ── Company Knowledge ─────────────────────────────────────────────────────────────────────────────

async function knowledgeSetup() {
  const t = start();
  const owner = await company(t, "owner-zk", "Review Cleaning");
  const managerAs = await addMember(t, owner.as, owner.companyId, "manager-zk", "manager");
  const officeAs = await addMember(t, owner.as, owner.companyId, "office-zk", "office");
  const memberId = (role: "owner" | "manager" | "office") => t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === owner.companyId && m.role === role)!._id);
  await owner.as.mutation(api.knowledgeBase.start, { companyId: owner.companyId });
  const ws = await owner.as.query(api.knowledgeBase.workspace, { companyId: owner.companyId });
  const col = (starter: string) => ws.collections.find((c) => c.starter === starter)!.id;
  return { t, as: owner.as, companyId: owner.companyId, managerAs, officeAs, memberId, col };
}
type K = Awaited<ReturnType<typeof knowledgeSetup>>;

/** A Chat answer in the given member's own conversation. */
async function chatAnswer(s: K, memberId: Id<"members">, answer: string) {
  return s.t.run(async (ctx) => {
    const now = Date.now();
    const conversationId = await ctx.db.insert("conversations", { companyId: s.companyId, createdBy: memberId, title: "Pricing", titleSource: "generated", visibility: "private", state: "idle", searchText: "pricing", shelf: "active", messageCount: 2, createdAt: now, updatedAt: now });
    await ctx.db.insert("chatMessages", { companyId: s.companyId, conversationId, seq: 1, role: "user", status: "complete", text: "How do we price deep cleans?", createdAt: now });
    return ctx.db.insert("chatMessages", { companyId: s.companyId, conversationId, seq: 2, role: "assistant", status: "complete", parts: [{ kind: "text", text: answer }], createdAt: now });
  });
}

const DANA = "Dana Whitfield";
const eraseDana = async (s: K, records: string[]) => {
  await s.t.run((ctx) => eraseFromKnowledge(ctx, { companyId: s.companyId, name: DANA, replacement: "(erased client)", records, ownWords: true }));
  await s.t.finishAllScheduledFunctions(vi.runAllTimers);
};

describe("A correction's original answer stays at its own level", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // P1-012. Before the repair: the entry hid the correction's quote only while the stricter correction review was
  // open, so once the Owner approved the corrected entry, Office read the Owner's original Chat answer in its
  // provenance.
  it("never shows Office the Owner's original answer, even after the corrected entry is approved", async () => {
    const s = await knowledgeSetup();
    const ownerId = await s.memberId("owner");
    const messageId = await chatAnswer(s, ownerId, "OWNER ONLY: our margin on deep cleans is 41%.");
    const { entryId } = await s.as.mutation(api.knowledgeImprove.correct, { companyId: s.companyId, messageId, corrected: "Deep cleans are priced by the home's size.", collection: "communication" });
    // While the correction waits, Office does not see it (already covered by the existing suite).
    expect(JSON.stringify(await s.officeAs.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId }))).not.toContain("OWNER ONLY");

    await s.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId, version: 1 });
    const officeEntry = await s.officeAs.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId });
    expect(officeEntry.live?.body).toContain("priced by the home's size");
    expect(JSON.stringify(officeEntry)).not.toContain("OWNER ONLY");
  });

  // P1-012. Before the repair: as above for a Manager's correction: after approval Office read the original answer,
  // which may hold managers-only knowledge.
  it("never shows Office a Manager's original answer after the corrected entry is approved", async () => {
    const s = await knowledgeSetup();
    const managerId = await s.memberId("manager");
    const messageId = await chatAnswer(s, managerId, "MANAGER NOTE: we give a 10% loyalty credit.");
    const { entryId } = await s.managerAs.mutation(api.knowledgeImprove.correct, { companyId: s.companyId, messageId, corrected: "Loyalty credits are decided case by case.", collection: "communication" });
    await s.managerAs.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId, version: 1 });
    const officeEntry = await s.officeAs.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId });
    expect(officeEntry.live?.body).toContain("case by case");
    expect(JSON.stringify(officeEntry)).not.toContain("MANAGER NOTE");
  });
});

describe("Erasing a client from Company Knowledge", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // P2-106. Before the repair: erasure had no step for kept test questions, so a question copied from a preview kept
  // the erased client's full name while the preview itself was fixed.
  it("replaces an erased client's full name in kept test questions", async () => {
    const s = await knowledgeSetup();
    const ownerId = await s.memberId("owner");
    const previewId = await s.t.run((ctx) =>
      ctx.db.insert("knowledgePreviews", { companyId: s.companyId, memberId: ownerId, reader: "customer-care", question: `Can ${DANA} move her Friday clean to Monday?`, status: "nothing", cited: [], found: [], playbook: [], conflicts: [], charged: 1, createdAt: Date.now() }),
    );
    await s.as.mutation(api.knowledgePreview.keep, { companyId: s.companyId, previewId });
    await eraseDana(s, ["customer-dana"]);

    const left = await s.t.run(async (ctx) => ({ previews: await ctx.db.query("knowledgePreviews").collect(), kept: await ctx.db.query("knowledgeEvalQuestions").collect() }));
    expect(left.previews[0].question).not.toContain(DANA);
    expect(left.kept).toHaveLength(1);
    expect(left.kept[0].question).not.toContain(DANA);
  });

  // P3-099. Before the repair: erasure blanked the gap's question but not its resolution ("Answered in <the client's
  // first words>") or its key, so the client's words and name stayed on the row.
  it("leaves no trace of an erased client's question on their answered gap", async () => {
    const s = await knowledgeSetup();
    await s.t.mutation(internal.knowledgeAgents.gap, { companyId: s.companyId, agent: "customer-care", question: `${DANA} asks: can you skip her Friday clean next week?`, record: { table: "customers", id: "customer-dana", label: DANA }, blocking: false });
    const gap = (await s.t.run(async (ctx) => ctx.db.query("knowledgeReviews").collect())).find((r) => r.kind === "gap")!;
    await s.as.mutation(api.knowledgeImprove.answerGap, { companyId: s.companyId, reviewId: gap._id, collectionId: s.col("communication"), title: "", body: "A visit can be skipped with 48 hours' notice.", approve: true });

    await eraseDana(s, ["customer-dana"]);
    const after = await s.t.run(async (ctx) => ctx.db.get(gap._id));
    expect(after?.detail).toMatchObject({ kind: "gap", question: "(erased)" });
    expect(JSON.stringify(after)).not.toContain(DANA);
  });
});

// ── Applicant Brief and applicant files ───────────────────────────────────────────────────────────

const MARIA = "maria.lopez@example.test";
const RESUME = "Maria Lopez\nmaria.lopez@example.test\nHousekeeper, Bright Homes Cleaning, 2021 to now\n";
const reading = (input: Partial<RawReading> & Pick<RawReading, "applicants">): RawReading => ({ documentType: "resume", sensitive: { isSensitive: false, kind: "none" }, legibility: "clear", pages: [], otherPeople: [], unclear: [], ...input });

async function readAll(s: Setup) {
  for (let i = 0; i < 30; i += 1) {
    vi.advanceTimersByTime(2000);
    await s.t.finishInProgressScheduledFunctions();
  }
}

describe("Applicant files that file intake quarantined", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = recruiterTestEnv();
    vi.stubEnv("CONVEX_SITE_URL", "https://deployment.convex.site.test");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    setDocumentReaderForTests(null);
    undo();
  });

  // P2-107. Before the repair: adding an applicant's attachment to a brief ignored file intake's verdict, and
  // /applicant-files/ served it, although quarantined files are never served.
  it("refuses to serve an applicant's file that intake quarantined as infected", async () => {
    const s = await recruiterSetup();
    const applicationId = await s.as.mutation(api.applications.addManually, { companyId: s.companyId, needId: s.needId, name: "Maria Lopez", email: MARIA });
    const bytes = text(RESUME);
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([bytes as BlobPart], { type: "text/plain" })));
    const attachmentId = await s.t.run(async (ctx) => {
      const now = Date.now();
      // What intake recorded when the applicant uploaded it: the configured scanner flagged it.
      await ctx.db.insert("fileChecks", { storageId, companyId: s.companyId, source: "applicant.file", policy: "document", fromLink: true, declaredType: "text/plain", size: bytes.length, sha256: "flagged", status: "infected", scanner: "clamav", reason: "Eicar-Test-Signature", checkedAt: now, createdAt: now, updatedAt: now });
      return ctx.db.insert("applicantAttachments", { companyId: s.companyId, applicationId, kind: "resume", storageId, fileName: "my-resume.txt", contentType: "text/plain", size: bytes.length, clientKey: "applicant-upload", uploadedAt: now });
    });
    await s.as.mutation(api.applicantBriefs.addApplicantAttachment, { companyId: s.companyId, applicationId, attachmentId, clientKey: "att-infected" });
    const documentId = await s.t.run(async (ctx) => (await ctx.db.query("applicantDocuments").collect())[0]._id);

    const signed = await signedApplicantFileUrl(documentId, Date.now());
    expect(signed).not.toBeNull();
    const url = new URL(signed!);
    const response = await s.t.fetch(`${url.pathname}${url.search}`, { method: "GET" });
    expect(response.status).toBe(404);
  });

  // P2-107. Before the repair: a file intake rejected as not the type it claimed was read into the brief and still
  // served from /applicant-files/ with a 200.
  it("refuses to serve an applicant's file that intake rejected, even after the brief has read it", async () => {
    const s = await recruiterSetup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    setDocumentReaderForTests(async () => ({ ok: true, reading: reading({ applicants: [{ facts: [] }] }), byModel: true }));
    const applicationId = await s.as.mutation(api.applications.addManually, { companyId: s.companyId, needId: s.needId, name: "Maria Lopez", email: MARIA });
    const bytes = text(`<html><body><script>document.title = "x"</script>${RESUME}</body></html>`);
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([bytes as BlobPart], { type: "text/plain" })));
    // The applicant form's own intake (applicantPages.uploadFile calls admitFile the same way), then its inspection.
    await s.t.run(async (ctx) => {
      const { admitFile } = await import("./lib/files/intake");
      await admitFile(ctx, { storageId, policy: "document", source: "applicant.file", companyId: s.companyId, fromLink: true });
    });
    vi.advanceTimersByTime(1);
    await s.t.finishInProgressScheduledFunctions();
    expect((await s.t.run(async (ctx) => ctx.db.query("fileChecks").collect()))[0]).toMatchObject({ status: "rejected" });
    const attachmentId = await s.t.run(async (ctx) => ctx.db.insert("applicantAttachments", { companyId: s.companyId, applicationId, kind: "resume", storageId, fileName: "resume.txt", contentType: "text/plain", size: bytes.length, clientKey: "applicant-upload", uploadedAt: Date.now() }));
    await s.as.mutation(api.applicantBriefs.addApplicantAttachment, { companyId: s.companyId, applicationId, attachmentId, clientKey: "att-rejected" });
    await readAll(s);
    const doc = (await s.t.run(async (ctx) => ctx.db.query("applicantDocuments").collect()))[0];
    expect(doc.status).not.toBe("queued");

    const url = new URL((await signedApplicantFileUrl(doc._id, Date.now()))!);
    const response = await s.t.fetch(`${url.pathname}${url.search}`, { method: "GET" });
    expect(response.status).toBe(404);
  });
});

describe("Applicant Brief reading re-checks the Recruiting area", () => {
  let undo: () => void;
  const seen: unknown[] = [];
  beforeEach(() => {
    undo = recruiterTestEnv();
    seen.length = 0;
    setDocumentReaderForTests(async (input) => {
      seen.push(input);
      return { ok: true, reading: reading({ applicants: [{ facts: [] }] }), byModel: true };
    });
  });
  afterEach(() => {
    setDocumentReaderForTests(null);
    undo();
  });

  // P3-100. Before the repair: the background read re-checked the adder's role but not the Recruiting area, so a file
  // was read and charged after the Owner took that area away.
  it("does not read a file once the Manager who added it no longer has the Recruiting area", async () => {
    const s = await recruiterSetup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const manager = await s.manager();
    const managerId = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "manager")!._id);
    const applicationId = await s.as.mutation(api.applications.addManually, { companyId: s.companyId, needId: s.needId, name: "Maria Lopez", email: MARIA });
    const importId = await manager.mutation(api.applicantBriefs.startImport, { companyId: s.companyId, origin: "profile", applicationId, clientKey: "review-import" });
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([text(RESUME) as BlobPart])));
    const { documentId } = await manager.mutation(api.applicantBriefs.registerUpload, { companyId: s.companyId, importId, storageId, fileName: "resume.txt", clientKey: "review-file" });
    await manager.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });

    // The Owner narrows the Manager to Operations before the background read starts.
    await s.t.run(async (ctx) => ctx.db.patch(managerId, { areas: ["operations"] }));
    await readAll(s);

    const doc = await s.t.run(async (ctx) => ctx.db.get(documentId));
    expect(seen).toHaveLength(0);
    expect(doc?.status).toBe("needs_attention");
  });
});
