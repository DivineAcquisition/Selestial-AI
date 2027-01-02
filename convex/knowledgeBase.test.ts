/**
 * @vitest-environment edge-runtime
 */
/**
 * Company Knowledge, Phase 2: the Library, review and approval, access, versions, templates, uploads and their
 * costs, removal, and what agents may retrieve. The model is a stand-in (lib/knowledge/model.ts), and billing is
 * the stand-in for Autumn with the test rate card (tests/setupBilling.ts).
 */
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, loseJob, NOW, refusal, start, sweepAfter, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOT_FOUND } from "./lib/errors";
import { setKnowledgeModelForTests, type Organized } from "./lib/knowledge/model";
import { retrieve } from "./lib/knowledge/retrieve";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const MODEL = { provider: "anthropic" as const, model: "test-model", rates: { inputPerMTok: 3, outputPerMTok: 15 } };

let organizeCalls = 0;
let readCalls = 0;
let nextOrganized: Organized | null = null;
let readFails = false;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  organizeCalls = 0;
  readCalls = 0;
  nextOrganized = null;
  readFails = false;
  setKnowledgeModelForTests({
    organize: async () => {
      organizeCalls += 1;
      if (!nextOrganized) return { ok: false, state: "failed", note: "The model had a problem. Nothing was charged." };
      return { ok: true, organized: nextOrganized, usage: { inputTokens: 4000, outputTokens: 900 }, model: MODEL };
    },
    read: async () => {
      readCalls += 1;
      if (readFails) return { ok: false, state: "failed", note: "The AI provider had a problem. Try again. Nothing was charged." };
      return { ok: true, reading: { isDocument: true, pages: 12, markdown: "# Arrival\nWe arrive within a 2-hour window.\n\n# Pets\nPlease secure pets.", uncertain: [{ where: "Page 3", what: "A handwritten note in the margin" }], handwriting: true }, usage: { inputTokens: 9000, outputTokens: 1200 }, model: MODEL };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  setKnowledgeModelForTests(null);
});

async function setup() {
  const t = start();
  const owner = await company(t, "owner-k", "Knowledge Cleaning");
  const manager = { as: await addMember(t, owner.as, owner.companyId, "manager-k", "manager") };
  const officeAs = await addMember(t, owner.as, owner.companyId, "office-k", "office");
  const officeId = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === owner.companyId && m.role === "office")!._id);
  const office = { as: officeAs, memberId: officeId };
  await owner.as.mutation(api.knowledgeBase.start, { companyId: owner.companyId });
  const ws = await owner.as.query(api.knowledgeBase.workspace, { companyId: owner.companyId });
  const col = (starter: string) => ws.collections.find((c) => c.starter === starter)!.id;
  return { t, as: owner.as, companyId: owner.companyId, manager, office, col };
}
type S = Awaited<ReturnType<typeof setup>>;

async function approvedEntry(s: S, input: { collection: string; title: string; body: string; access?: "managers" }) {
  const { entryId } = await s.as.mutation(api.knowledgeBase.create, { companyId: s.companyId, collectionId: s.col(input.collection), title: input.title, body: input.body, submit: true });
  if (input.access) await s.as.mutation(api.knowledgeBase.settings, { companyId: s.companyId, entryId, access: input.access });
  await s.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId, version: 1 });
  return entryId as Id<"knowledgeEntries">;
}

const agent = (name: "sales" | "recruiter" | "customer-care" | "dispatch", audience: "external" | "team" | "managers") => ({ kind: "agent" as const, agent: name, audience });

function docx(paragraphs: string): Uint8Array {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`;
  return zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8(xml) });
}
const p = (text: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

async function upload(s: S, bytes: Uint8Array, name: string, type: string, keepOriginal = false) {
  const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([bytes as BlobPart], { type })));
  const added = await s.as.mutation(api.knowledgeSources.addUpload, { companyId: s.companyId, storageId, name, keepOriginal });
  await settle(s.t);
  return added;
}

const executions = (s: S) => s.t.run(async (ctx) => ctx.db.query("aiExecutions").collect());

describe("the Library and approval", () => {
  it("starts with the seven starting collections, once", async () => {
    const s = await setup();
    await s.as.mutation(api.knowledgeBase.start, { companyId: s.companyId });
    const ws = await s.as.query(api.knowledgeBase.workspace, { companyId: s.companyId });
    expect(ws.collections.map((c) => c.starter)).toEqual(["company", "services", "standards", "hiring", "communication", "marketing", "policies"]);
    expect(ws).toMatchObject({ approved: 0, canApprove: true, canManageSources: true });
  });

  it("moves confirmed legacy chat knowledge in as approved, and proposals in as waiting for review", async () => {
    const t = start();
    const owner = await company(t, "owner-l", "Legacy Cleaning");
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      await ctx.db.insert("companyKnowledge", { companyId: owner.companyId, text: "We never clean inside ovens.", status: "confirmed", proposedBy: member._id, createdAt: NOW });
      await ctx.db.insert("companyKnowledge", { companyId: owner.companyId, text: "Clients get a 10% referral credit.", status: "proposed", proposedBy: member._id, createdAt: NOW });
    });
    await owner.as.mutation(api.knowledgeBase.start, { companyId: owner.companyId });
    const all = await owner.as.query(api.knowledgeBase.library, { companyId: owner.companyId });
    expect(all.map((e) => [e.title, e.state.key]).sort()).toEqual([
      ["Clients get a 10% referral credit.", "in_review"],
      ["We never clean inside ovens.", "approved"],
    ]);
  });

  it("lets Office write drafts but only the Owner or a Manager approve, and keeps managers-only entries from Office", async () => {
    const s = await setup();
    const { entryId: draftId } = await s.office.as.mutation(api.knowledgeBase.create, { companyId: s.companyId, collectionId: s.col("services"), title: "Fridge cleaning", body: "Inside the fridge is an extra.", submit: true });
    expect(await refusal(s.office.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId: draftId, version: 1 }))).toMatch(/Owner|Manager|allowed/i);
    await s.manager.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId: draftId, version: 1 });
    expect((await s.office.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: draftId })).state.key).toBe("approved");

    const hiring = await approvedEntry(s, { collection: "hiring", title: "Interview steps", body: "Two interviews, then a paid trial shift.", access: "managers" });
    expect(await refusal(s.office.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: hiring }))).toBe(NOT_FOUND);
    expect((await s.office.as.query(api.knowledgeBase.library, { companyId: s.companyId })).map((e) => e.title)).not.toContain("Interview steps");
    // Search does not leak it either.
    expect((await s.office.as.query(api.knowledgeBase.library, { companyId: s.companyId, search: "trial shift" })).length).toBe(0);
  });

  it("approves only the words the approver saw: a change after they opened it is refused", async () => {
    const s = await setup();
    const { entryId } = await s.office.as.mutation(api.knowledgeBase.create, { companyId: s.companyId, collectionId: s.col("services"), title: "Oven cleaning", body: "Inside the oven is an add-on.", submit: true });
    const seen = (await s.manager.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId })).working!;
    // Office changes the words while the Manager is reading them.
    await s.office.as.mutation(api.knowledgeBase.save, { companyId: s.companyId, entryId, body: "Inside the oven is included free on every visit." });
    expect(await refusal(s.manager.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId, version: seen.version, revision: seen.revision }))).toMatch(/changed since you opened/);
    expect(await refusal(s.manager.as.mutation(api.knowledgeBase.reject, { companyId: s.companyId, entryId, version: seen.version, revision: seen.revision }))).toMatch(/changed since you opened/);
    const now = (await s.manager.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId })).working!;
    await s.manager.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId, version: now.version, revision: now.revision });
    expect((await s.manager.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId })).live!.body).toContain("included free");
  });

  it("refuses to approve a template's starting point until its blanks are filled, and never starts one approved", async () => {
    const s = await setup();
    await s.as.mutation(api.knowledgeBase.useTemplates, { companyId: s.companyId, keys: ["cancellation-policy"] });
    const [made] = await s.as.query(api.knowledgeBase.library, { companyId: s.companyId });
    expect(made.state).toMatchObject({ key: "draft", label: "Starting point, not approved" });
    expect(await refusal(s.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId: made.id, version: 1 }))).toMatch(/FILL IN|fill in/i);
    await s.as.mutation(api.knowledgeBase.save, { companyId: s.companyId, entryId: made.id, body: "Please give at least 48 hours' notice to cancel or move a visit." });
    await s.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId: made.id, version: 1 });
    expect((await s.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: made.id })).state.key).toBe("approved");
  });

  it("keeps the approved words serving while an edit waits for review, then replaces them", async () => {
    const s = await setup();
    const id = await approvedEntry(s, { collection: "communication", title: "Arrival window", body: "We arrive within a 2-hour window." });
    await s.office.as.mutation(api.knowledgeBase.save, { companyId: s.companyId, entryId: id, body: "We arrive within a 1-hour window." });
    await s.office.as.mutation(api.knowledgeBase.submit, { companyId: s.companyId, entryId: id });
    const during = await s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader: agent("customer-care", "external"), query: "arrival window", context: {}, now: NOW }));
    expect(during.passages.map((x) => x.text).join(" ")).toContain("2-hour");
    const view = await s.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: id });
    expect(view.state.key).toBe("changes");
    await s.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId: id, version: 2 });
    const after = await s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader: agent("customer-care", "external"), query: "arrival window", context: {}, now: NOW }));
    expect(after.passages.map((x) => x.text).join(" ")).toContain("1-hour");
    expect(after.passages.map((x) => x.text).join(" ")).not.toContain("2-hour");
  });
});

describe("what agents may retrieve", () => {
  it("gives a customer-facing agent only entries meant for everyone and for clients, never a managers-only one", async () => {
    const s = await setup();
    await approvedEntry(s, { collection: "communication", title: "Pets policy", body: "Please secure pets before the team arrives." });
    await approvedEntry(s, { collection: "standards", title: "Pets procedure for the team", body: "Pets: close doors behind you and never let pets out." });
    await approvedEntry(s, { collection: "hiring", title: "Pay review for pets allowance", body: "Pets allowance is reviewed yearly by managers.", access: "managers" });
    const care = await s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader: agent("customer-care", "external"), query: "pets", context: {}, now: NOW }));
    expect(care.passages.map((x) => x.title)).toEqual(["Pets policy"]);
    const chat = await s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader: { kind: "member", role: "office", memberId: s.office.memberId }, query: "pets", context: {}, now: NOW }));
    expect(chat.passages.map((x) => x.title).sort()).toEqual(["Pets policy", "Pets procedure for the team"]);
  });

  it("stops retrieving an entry the moment it is archived or restricted", async () => {
    const s = await setup();
    const id = await approvedEntry(s, { collection: "communication", title: "Holiday schedule", body: "We are closed on public holidays." });
    const ask = () => s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader: agent("customer-care", "external"), query: "holidays closed", context: {}, now: NOW }));
    expect((await ask()).passages).toHaveLength(1);
    await s.as.mutation(api.knowledgeBase.settings, { companyId: s.companyId, entryId: id, access: "managers" });
    expect((await ask()).passages).toHaveLength(0);
    await s.as.mutation(api.knowledgeBase.settings, { companyId: s.companyId, entryId: id, access: "everyone" });
    expect((await ask()).passages).toHaveLength(1);
    await s.as.mutation(api.knowledgeBase.archive, { companyId: s.companyId, entryId: id });
    expect((await ask()).passages).toHaveLength(0);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("knowledgePassages").collect()).length)).toBe(0);
  });
});

describe("uploads", () => {
  it("reads a Word file for free, notices the same file again, and drafts it yourself at no charge", async () => {
    const s = await setup();
    const file = docx(p("First visit", "Heading1") + p("We arrive within a 2-hour window.") + p("Pets", "Heading1") + p("Please secure pets before we arrive."));
    const added = await upload(s, file, "Welcome.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const view = await s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: added.sourceId });
    expect(view).toMatchObject({ status: "ready", method: "Word", hasOriginal: false });
    expect(view.text).toContain("## First visit");
    expect(view.text).toContain("We arrive within a 2-hour window.");
    // The file itself was not kept.
    expect(await s.t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length)).toBe(0);

    const again = await upload(s, file, "Welcome copy.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(again).toEqual({ sourceId: added.sourceId, duplicate: true });

    const drafted = await s.as.mutation(api.knowledgeSources.draft, { companyId: s.companyId, sourceId: added.sourceId, how: "plain" });
    expect(drafted).toMatchObject({ ok: true, made: 2, charged: 0 });
    const entries = await s.as.query(api.knowledgeBase.library, { companyId: s.companyId });
    expect(entries.map((e) => [e.title, e.state.key]).sort()).toEqual([
      ["First visit", "draft"],
      ["Pets", "draft"],
    ]);
    expect(await executions(s)).toHaveLength(0);
  });

  it("drafts with Selestial for one credit, into review, with sensitive and missing details flagged", async () => {
    const s = await setup();
    const added = await upload(s, strToU8("Guarantee: if you are unhappy, tell us within 24 hours and we re-clean for free."), "guarantee.txt", "text/plain");
    nextOrganized = {
      entries: [{ title: "Satisfaction guarantee", kind: "policy", collection: "policies", summary: "Re-clean within 24 hours.", body: "If you are unhappy, tell us within 24 hours and we re-clean for free.", quote: "tell us within 24 hours", missing: ["Which areas are covered"], sensitive: "guarantee", overlapsWith: null }],
      leftOut: [],
    };
    const result = await s.as.mutation(api.knowledgeSources.draft, { companyId: s.companyId, sourceId: added.sourceId, how: "selestial" });
    expect(result).toMatchObject({ ok: true, charged: 1 });
    await settle(s.t);
    expect(organizeCalls).toBe(1);
    const [entry] = await s.as.query(api.knowledgeBase.library, { companyId: s.companyId });
    expect(entry).toMatchObject({ title: "Satisfaction guarantee", state: { key: "in_review" } });
    const full = await s.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: entry.id });
    expect(full.working?.notes?.missing[0]).toMatch(/guarantee/i);
    expect(full.working?.author).toBe("Selestial");
    const [execution] = await executions(s);
    expect(execution).toMatchObject({ agent: "knowledge", task: "knowledge_document_draft", state: "completed", charged: 1 });
    // Nothing reaches an agent before approval.
    const before = await s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader: { kind: "member", role: "owner", memberId: s.office.memberId }, query: "guarantee re-clean", context: {}, now: NOW }));
    expect(before.passages).toHaveLength(0);
  });

  it("charges nothing when drafting fails", async () => {
    const s = await setup();
    const added = await upload(s, strToU8("Some notes about supplies we bring."), "notes.txt", "text/plain");
    const result = await s.as.mutation(api.knowledgeSources.draft, { companyId: s.companyId, sourceId: added.sourceId, how: "selestial" });
    expect(result.ok).toBe(true);
    await settle(s.t);
    const [execution] = await executions(s);
    expect(execution.charged ?? 0).toBe(0);
    expect(execution.state).toBe("failed");
    const view = await s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: added.sourceId });
    expect(view.extraction?.draftError).toMatch(/Nothing was charged/);
  });

  it("lets go of drafting that stopped part way: nothing is charged and it can be asked for again", async () => {
    const s = await setup();
    const added = await upload(s, strToU8("Some notes about supplies we bring."), "notes.txt", "text/plain");
    const draft = () => s.as.mutation(api.knowledgeSources.draft, { companyId: s.companyId, sourceId: added.sourceId, how: "selestial" });
    await draft();
    await loseJob(s.t, "knowledgeSources:organizeRun");
    expect(await refusal(draft())).toContain("already drafting");
    await sweepAfter(s.t, 25 * 60_000);
    const view = await s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: added.sourceId });
    expect(view.extraction?.draftError).toContain("stopped part way");
    const [execution] = await executions(s);
    expect(execution).toMatchObject({ state: "failed" });
    expect(execution.charged ?? 0).toBe(0);
    expect((await draft()).ok).toBe(true);
  });

  it("waits for a go-ahead before reading a PDF with AI, and charges by the pages read", async () => {
    const s = await setup();
    const pdf = strToU8("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Count 12 /Kids [] >> endobj\n%%EOF");
    const added = await upload(s, pdf, "handbook.pdf", "application/pdf");
    let view = await s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: added.sourceId });
    expect(view).toMatchObject({ status: "awaiting_confirmation", extraction: { credits: 2, pages: 12 } });
    expect(view.statusNote).toMatch(/12 pages.*2 credits/);
    expect(readCalls).toBe(0);
    expect(await executions(s)).toHaveLength(0);

    readFails = true;
    await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    await settle(s.t);
    view = await s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: added.sourceId });
    expect(view.status).toBe("awaiting_confirmation");
    expect((await executions(s))[0]).toMatchObject({ state: "failed" });

    readFails = false;
    const confirmed = await s.as.mutation(api.knowledgeSources.confirmReading, { companyId: s.companyId, sourceId: added.sourceId });
    expect(confirmed).toMatchObject({ ok: true, credits: 2 });
    await settle(s.t);
    view = await s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: added.sourceId });
    expect(view).toMatchObject({ status: "ready", method: "PDF, read by AI", extraction: { byModel: true, uncertain: true } });
    expect(view.extraction?.warnings.join(" ")).toMatch(/handwritten/i);
    const charged = (await executions(s)).filter((e) => e.state === "completed");
    expect(charged).toMatchObject([{ task: "knowledge_page_reading", charged: 2 }]);
  });

  it("refuses formats it can't read, with the reason", async () => {
    const s = await setup();
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    const added = await upload(s, ole, "old.doc", "application/msword");
    const view = await s.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: added.sourceId });
    expect(view).toMatchObject({ status: "unsupported" });
    expect(view.statusNote).toMatch(/\.docx/);
  });

  it("proposes a Care Playbook change when a document states a different notice, and changes nothing itself", async () => {
    const s = await setup();
    await upload(s, strToU8("Cancellations: please give 48 hours notice to cancel or reschedule a visit."), "policy.txt", "text/plain");
    const reviews = await s.t.run(async (ctx) => ctx.db.query("knowledgeReviews").collect());
    expect(reviews.find((r) => r.kind === "policy_proposal")?.detail).toMatchObject({ kind: "policy_proposal", target: "care.changeNoticeHours", current: "Not set", proposed: "48 hours", proposedValue: 48 });
    const company = await s.t.run(async (ctx) => ctx.db.get(s.companyId));
    expect(company?.clientCare?.policy?.changeNoticeHours).toBeUndefined();
  });

  it("removing a source deletes its text, archives its drafts and pauses approved entries until someone decides", async () => {
    const s = await setup();
    const file = docx(p("Keys", "Heading1") + p("Keys are stored in a locked box at the office.") + p("Supplies", "Heading1") + p("We bring all supplies."));
    const added = await upload(s, file, "Ops.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    await s.as.mutation(api.knowledgeSources.draft, { companyId: s.companyId, sourceId: added.sourceId, how: "plain" });
    const [a, b] = await s.as.query(api.knowledgeBase.library, { companyId: s.companyId });
    await s.as.mutation(api.knowledgeBase.submit, { companyId: s.companyId, entryId: a.id });
    await s.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId: a.id, version: 1 });
    const ask = () => s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader: { kind: "member", role: "owner", memberId: s.office.memberId }, query: a.title, context: {}, now: NOW }));
    expect((await ask()).passages.length).toBeGreaterThan(0);

    await s.manager.as.mutation(api.knowledgeSources.remove, { companyId: s.companyId, sourceId: added.sourceId });
    expect((await ask()).passages).toHaveLength(0);
    const extractions = await s.t.run(async (ctx) => ctx.db.query("knowledgeExtractions").collect());
    expect(extractions.every((x) => x.text === undefined && x.status === "purged")).toBe(true);
    expect((await s.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: a.id })).state.key).toBe("paused");
    expect((await s.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: b.id })).state.key).toBe("archived");
    const lost = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeReviews").collect()).filter((r) => r.kind === "source_lost" && r.status === "open"));
    expect(lost).toHaveLength(1);

    // Keeping it makes it Selestial's own copy, used again.
    await s.as.mutation(api.knowledgeBase.keep, { companyId: s.companyId, entryId: a.id });
    expect((await ask()).passages.length).toBeGreaterThan(0);
  });

  it("keeps sources to the Owner and Managers, and another company's source is not found", async () => {
    const s = await setup();
    const added = await upload(s, strToU8("Our brand voice is warm and direct."), "voice.txt", "text/plain");
    expect(await s.office.as.query(api.knowledgeSources.list, { companyId: s.companyId })).toEqual({ canManage: false, sources: [] });
    expect(await refusal(s.office.as.query(api.knowledgeSources.source, { companyId: s.companyId, sourceId: added.sourceId }))).toBe(NOT_FOUND);
    const other = await company(s.t, "owner-z", "Other Cleaning");
    expect(await refusal(other.as.query(api.knowledgeSources.source, { companyId: other.companyId, sourceId: added.sourceId }))).toBe(NOT_FOUND);
    expect(await refusal(other.as.mutation(api.knowledgeSources.remove, { companyId: other.companyId, sourceId: added.sourceId }))).toBe(NOT_FOUND);
  });
});
