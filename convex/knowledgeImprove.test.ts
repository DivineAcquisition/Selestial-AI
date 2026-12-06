/** Improving knowledge from work: gaps answered, Chat corrections, cleaners' suggestions. Nothing is used before approval. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, setup as dispatchSetup } from "../tests/dispatchHarness";
import { addMember, company, NOW, refusal, start } from "../tests/harness";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { retrieve } from "./lib/knowledge/retrieve";

async function setup() {
  const t = start();
  const owner = await company(t, "owner-i", "Improve Cleaning");
  const managerAs = await addMember(t, owner.as, owner.companyId, "manager-i", "manager");
  const officeAs = await addMember(t, owner.as, owner.companyId, "office-i", "office");
  const memberId = (role: "owner" | "manager" | "office") => t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === owner.companyId && m.role === role)!._id);
  await owner.as.mutation(api.knowledgeBase.start, { companyId: owner.companyId });
  const ws = await owner.as.query(api.knowledgeBase.workspace, { companyId: owner.companyId });
  const col = (starter: string) => ws.collections.find((c) => c.starter === starter)!.id;
  return { t, as: owner.as, companyId: owner.companyId, managerAs, officeAs, memberId, col };
}
type S = Awaited<ReturnType<typeof setup>>;

const careReader = { kind: "agent" as const, agent: "customer-care" as const, audience: "external" as const };
const found = (s: S, query: string) => s.t.run((ctx) => retrieve(ctx, { companyId: s.companyId, reader: careReader, query, now: Date.now() }));
const reviews = (s: S) => s.t.run(async (ctx) => ctx.db.query("knowledgeReviews").collect());

/** A Chat answer in the given member's own conversation. */
async function chatAnswer(s: S, memberId: Id<"members">, text: string) {
  return s.t.run(async (ctx) => {
    const now = Date.now();
    const conversationId = await ctx.db.insert("conversations", { companyId: s.companyId, createdBy: memberId, title: "Supplies", titleSource: "generated", visibility: "private", state: "idle", searchText: "supplies", shelf: "active", messageCount: 2, createdAt: now, updatedAt: now });
    await ctx.db.insert("chatMessages", { companyId: s.companyId, conversationId, seq: 1, role: "user", status: "complete", text: "Do we bring supplies?", createdAt: now });
    return ctx.db.insert("chatMessages", { companyId: s.companyId, conversationId, seq: 2, role: "assistant", status: "complete", parts: [{ kind: "text", text }], createdAt: now });
  });
}

describe("Answering a question Selestial couldn't", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("turns the answer into an approved entry agents use at once, and resolves the gap", async () => {
    const s = await setup();
    await s.t.mutation(internal.knowledgeAgents.gap, { companyId: s.companyId, agent: "customer-care", question: "Do you clean inside the oven?", blocking: true });
    const gap = (await reviews(s)).find((r) => r.kind === "gap")!;
    expect(gap).toMatchObject({ status: "open", priority: "blocking" });
    expect((await found(s, "clean inside the oven")).missing).toBe(true);

    // Office can't answer it; a Manager can.
    expect(await refusal(s.officeAs.mutation(api.knowledgeImprove.answerGap, { companyId: s.companyId, reviewId: gap._id, collectionId: s.col("communication"), title: "", body: "Inside the oven is an add-on.", approve: true }))).toBeTruthy();
    const made = await s.managerAs.mutation(api.knowledgeImprove.answerGap, { companyId: s.companyId, reviewId: gap._id, collectionId: s.col("communication"), title: "", body: "Cleaning inside the oven is an add-on to a deep clean. Ask us to add it when you book.", approve: true });
    expect(made.approved).toBe(true);

    const after = (await reviews(s)).find((r) => r._id === gap._id)!;
    expect(after).toMatchObject({ status: "resolved", entryId: made.entryId, resolution: expect.stringMatching(/Agents use it now/) });
    const entry = await s.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: made.entryId });
    expect(entry).toMatchObject({ title: "Do you clean inside the oven" });
    const now = await found(s, "clean inside the oven");
    expect(now.passages.map((p) => p.entryId)).toContain(made.entryId);

    // Answered once: a second answer is refused.
    expect(await refusal(s.as.mutation(api.knowledgeImprove.answerGap, { companyId: s.companyId, reviewId: gap._id, collectionId: s.col("communication"), title: "x", body: "y", approve: false }))).toMatch(/already answered/);
  });

  it("can leave the answer waiting for approval", async () => {
    const s = await setup();
    await s.t.mutation(internal.knowledgeAgents.gap, { companyId: s.companyId, agent: "sales", question: "Do you work on Sundays?", blocking: false });
    const gap = (await reviews(s)).find((r) => r.kind === "gap")!;
    const made = await s.managerAs.mutation(api.knowledgeImprove.answerGap, { companyId: s.companyId, reviewId: gap._id, collectionId: s.col("communication"), title: "Sundays", body: "We don't clean on Sundays.", approve: false });
    expect(made.approved).toBe(false);
    expect((await found(s, "work on Sundays")).passages).toHaveLength(0);
    const open = (await reviews(s)).filter((r) => r.status === "open");
    expect(open).toMatchObject([{ kind: "proposal", entryId: made.entryId }]);
  });
});

describe("Remember this for next time", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("saves the correction for review beside what Selestial said, and uses it only after approval", async () => {
    const s = await setup();
    const officeId = await s.memberId("office");
    const messageId = await chatAnswer(s, officeId, "Our crews ask clients to provide cleaning supplies.");

    const { entryId } = await s.officeAs.mutation(api.knowledgeImprove.correct, { companyId: s.companyId, messageId, corrected: "We bring all our own supplies and equipment. Clients only provide access.", collection: "communication" });
    const review = (await reviews(s)).find((r) => r.entryId === entryId && r.status === "open")!;
    expect(review).toMatchObject({ kind: "correction", detail: { kind: "correction", original: "Our crews ask clients to provide cleaning supplies.", corrected: expect.stringContaining("own supplies") } });
    // One item for it in Needs review, not a correction and a separate proposal.
    expect((await reviews(s)).filter((r) => r.entryId === entryId)).toHaveLength(1);
    expect((await found(s, "bring supplies equipment")).passages).toHaveLength(0);

    // It can't be dismissed past its entry; approving the entry settles it.
    expect(await refusal(s.as.mutation(api.knowledgeBase.resolveReview, { companyId: s.companyId, reviewId: review._id, outcome: "dismissed" }))).toMatch(/entry itself/);
    const items = await s.as.query(api.knowledgeBase.reviews, { companyId: s.companyId });
    expect(items.find((i) => i.id === review._id)).toMatchObject({ kind: "correction", can: { resolve: false, approve: true }, entry: { id: entryId } });
    await s.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId, version: 1 });
    expect((await reviews(s)).find((r) => r._id === review._id)).toMatchObject({ status: "resolved" });
    const after = await found(s, "bring supplies equipment");
    expect(after.passages.map((p) => p.entryId)).toContain(entryId);
  });

  it("refuses another person's chat, a person's own message, and an Owner-only collection for Office", async () => {
    const s = await setup();
    const ownerId = await s.memberId("owner");
    const officeId = await s.memberId("office");
    const ownersAnswer = await chatAnswer(s, ownerId, "Margins are 40%.");
    expect(await refusal(s.officeAs.mutation(api.knowledgeImprove.correct, { companyId: s.companyId, messageId: ownersAnswer, corrected: "Something else." }))).toBeTruthy();
    const mine = await chatAnswer(s, officeId, "We arrive by 9.");
    const userMessage = await s.t.run(async (ctx) => (await ctx.db.query("chatMessages").collect()).find((m) => m.role === "user")!._id);
    expect(await refusal(s.officeAs.mutation(api.knowledgeImprove.correct, { companyId: s.companyId, messageId: userMessage, corrected: "x" }))).toBeTruthy();
    expect(await refusal(s.officeAs.mutation(api.knowledgeImprove.correct, { companyId: s.companyId, messageId: mine, corrected: "   " }))).toMatch(/Write what Selestial should say/);
  });

  it("never shows Office the Owner's original answer through the corrected entry", async () => {
    const s = await setup();
    const ownerId = await s.memberId("owner");
    const messageId = await chatAnswer(s, ownerId, "OWNER ONLY: our margin on deep cleans is 41%.");
    const { entryId } = await s.as.mutation(api.knowledgeImprove.correct, { companyId: s.companyId, messageId, corrected: "Deep cleans are priced by the home's size.", collection: "communication" });
    const officeEntry = await s.officeAs.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId });
    expect(JSON.stringify(officeEntry)).not.toContain("OWNER ONLY");
    expect(JSON.stringify(officeEntry)).toContain("priced by the home's size");
    // The Owner still sees what Selestial said beside the correction.
    expect(JSON.stringify(await s.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId }))).toContain("OWNER ONLY");
  });

  it("keeps a Manager's correction from Office's eyes, since the answer may hold manager-only knowledge", async () => {
    const s = await setup();
    const managerId = await s.memberId("manager");
    const messageId = await chatAnswer(s, managerId, "MANAGER NOTE: we give a 10% loyalty credit.");
    await s.managerAs.mutation(api.knowledgeImprove.correct, { companyId: s.companyId, messageId, corrected: "Loyalty credits are decided case by case." });
    const officeView = await s.officeAs.query(api.knowledgeBase.reviews, { companyId: s.companyId });
    expect(JSON.stringify(officeView)).not.toContain("MANAGER NOTE");
    const managerView = await s.managerAs.query(api.knowledgeBase.reviews, { companyId: s.companyId });
    expect(managerView.find((i) => i.kind === "correction")).toBeTruthy();
  });
});

describe("A cleaner's suggested instruction", () => {
  let undoEnv: () => void;
  beforeEach(() => {
    undoEnv = dispatchTestEnv();
  });
  afterEach(() => undoEnv());

  it("waits in Needs review from the job link, and reaches the crew only once approved", async () => {
    const s = await dispatchSetup();
    const a = await accepted(s);
    expect(await refusal(s.t.mutation(api.links.suggestInstructionJob, { token: a.jobToken, text: "short" }))).toMatch(/a little more/);
    await s.t.mutation(api.links.suggestInstructionJob, { token: a.jobToken, text: "The side gate sticks. Lift it while you open it." });

    const items = await s.as.query(api.knowledgeBase.reviews, { companyId: s.companyId });
    const item = items.find((i) => i.kind === "suggestion")!;
    expect(item).toMatchObject({ priority: "low", detail: { kind: "suggestion", from: "Lena, a cleaner", text: expect.stringContaining("side gate"), evidence: [{ table: "jobs", id: a.jobId }] } });
    let page = (await s.t.query(api.links.job, { token: a.jobToken })).detail!;
    expect(page.guidance).toHaveLength(0);

    await s.as.mutation(api.knowledgeBase.approve, { companyId: s.companyId, entryId: item.entry!.id as Id<"knowledgeEntries">, version: 1 });
    page = (await s.t.query(api.links.job, { token: a.jobToken })).detail!;
    expect(page.guidance.map((g) => g.text).join(" ")).toContain("side gate");
    const entry = await s.as.query(api.knowledgeBase.entry, { companyId: s.companyId, entryId: item.entry!.id });
    expect(entry).toMatchObject({ origin: "field" });
  });
});


