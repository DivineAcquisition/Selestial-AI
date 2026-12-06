/** Test what Selestial knows: answers from approved knowledge only, charged once, never a back door. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { teach } from "../tests/knowledgeHarness";
import { api, internal } from "./_generated/api";
import { setKnowledgeModelForTests, type PreviewInput } from "./lib/knowledge/model";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const MODEL = { provider: "anthropic" as const, model: "test-model", rates: { inputPerMTok: 3, outputPerMTok: 15 } };

let seen: PreviewInput[] = [];
let fail = false;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  seen = [];
  fail = false;
  setKnowledgeModelForTests({
    preview: async (input) => {
      seen.push(input);
      if (fail) return { ok: false, state: "failed", note: "The AI provider had a problem. Nothing was charged." };
      return { ok: true, preview: { answer: "We arrive within a two-hour window [K1].", cited: ["K1", "K9"], unsure: false }, usage: { inputTokens: 900, outputTokens: 80 }, model: MODEL };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  setKnowledgeModelForTests(null);
});

async function setup() {
  const t = start();
  const owner = await company(t, "owner-p", "Preview Cleaning");
  const managerAs = await addMember(t, owner.as, owner.companyId, "manager-p", "manager");
  const officeAs = await addMember(t, owner.as, owner.companyId, "office-p", "office");
  return { t, as: owner.as, companyId: owner.companyId, managerAs, officeAs };
}
type S = Awaited<ReturnType<typeof setup>>;

const executions = (s: S) => s.t.run(async (ctx) => ctx.db.query("aiExecutions").collect());
const ARRIVAL = { collection: "policies" as const, title: "Arrival window", body: "We arrive within a two-hour window and text when the crew is on the way." };

describe("Test what Selestial knows", () => {
  it("answers as the chosen reader from approved knowledge, for one credit, with the entries it rests on", async () => {
    const s = await setup();
    const entryId = await teach(s.as, s.companyId, { ...ARRIVAL, agents: ["chat", "customer-care"], external: true });
    await teach(s.as, s.companyId, { collection: "policies", title: "Arrival notes for managers", body: "Managers decide arrival window exceptions.", access: "managers" });

    const asked = await s.as.mutation(api.knowledgePreview.ask, { companyId: s.companyId, question: "When do you arrive?", reader: "customer-care" });
    expect(asked).toMatchObject({ ok: true, charged: 1 });
    await settle(s.t);

    // Care writes to clients: it is given only everyone-level knowledge, and told not to mention sources.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ reader: "Care", external: true, refs: ["K1"] });
    expect(seen[0].knowledge).toContain("two-hour window");
    expect(seen[0].knowledge).not.toContain("Managers decide");

    const { items } = await s.as.query(api.knowledgePreview.list, { companyId: s.companyId });
    // An unknown ref the model gave (K9) is dropped.
    expect(items[0]).toMatchObject({ status: "answered", answer: expect.stringContaining("two-hour"), cited: [{ entryId, title: "Arrival window", version: 1 }], charged: 1, withheld: false });
    expect(await executions(s)).toMatchObject([{ task: "knowledge_preview_answer", state: "completed", charged: 1 }]);

    // The test is on Agent usage as a preview, and opens no gap.
    const uses = await s.t.run(async (ctx) => ctx.db.query("knowledgeUses").collect());
    expect(uses.filter((u) => u.purpose === "preview")).toMatchObject([{ reader: "customer-care", outcome: "supported" }]);
  });

  it("says nothing approved answers, without a model call or a charge, and opens no gap", async () => {
    const s = await setup();
    const asked = await s.as.mutation(api.knowledgePreview.ask, { companyId: s.companyId, question: "Do you clean chandeliers?", reader: "chat" });
    expect(asked).toMatchObject({ ok: true, charged: 0 });
    await settle(s.t);
    expect(seen).toHaveLength(0);
    expect(await executions(s)).toHaveLength(0);
    const { items } = await s.as.query(api.knowledgePreview.list, { companyId: s.companyId });
    expect(items[0]).toMatchObject({ status: "nothing", answer: null, charged: 0 });
    const gaps = await s.t.run(async (ctx) => (await ctx.db.query("knowledgeReviews").collect()).filter((r) => r.kind === "gap"));
    expect(gaps).toHaveLength(0);
  });

  it("charges nothing when the answer fails", async () => {
    const s = await setup();
    await teach(s.as, s.companyId, ARRIVAL);
    fail = true;
    await s.as.mutation(api.knowledgePreview.ask, { companyId: s.companyId, question: "When do you arrive?", reader: "chat" });
    await settle(s.t);
    const { items } = await s.as.query(api.knowledgePreview.list, { companyId: s.companyId });
    expect(items[0]).toMatchObject({ status: "failed", charged: 0, note: expect.stringMatching(/Nothing was charged/) });
    expect((await executions(s)).map((e) => [e.state, e.charged ?? 0])).toEqual([["failed", 0]]);
  });

  it("lets Office test Company Chat only, with Office's own permissions", async () => {
    const s = await setup();
    await teach(s.as, s.companyId, { collection: "policies", title: "Manager arrival exceptions", body: "Managers may widen the arrival window to four hours.", access: "managers" });
    expect(await refusal(s.officeAs.mutation(api.knowledgePreview.ask, { companyId: s.companyId, question: "arrival window", reader: "sales" }))).toMatch(/Only Owners and Managers can test the agents/);
    const asked = await s.officeAs.mutation(api.knowledgePreview.ask, { companyId: s.companyId, question: "Can the arrival window be widened?", reader: "chat" });
    expect(asked).toMatchObject({ charged: 0 });
    const view = await s.officeAs.query(api.knowledgePreview.list, { companyId: s.companyId });
    expect(view.readers.map((r) => r.value)).toEqual(["chat"]);
    expect(view.items[0].status).toBe("nothing");
    // Each person sees only their own tests.
    expect((await s.as.query(api.knowledgePreview.list, { companyId: s.companyId })).items).toHaveLength(0);
  });

  it("withholds a stored answer once its knowledge is archived, changed or restricted, and deletes it after 30 days", async () => {
    const s = await setup();
    const entryId = await teach(s.as, s.companyId, ARRIVAL);
    await s.managerAs.mutation(api.knowledgePreview.ask, { companyId: s.companyId, question: "When do you arrive?", reader: "chat" });
    await settle(s.t);
    expect((await s.managerAs.query(api.knowledgePreview.list, { companyId: s.companyId })).items[0]).toMatchObject({ withheld: false });

    // Made Owner-only: the Manager no longer sees the words that came from it.
    await s.as.mutation(api.knowledgeBase.settings, { companyId: s.companyId, entryId, access: "owner" });
    let item = (await s.managerAs.query(api.knowledgePreview.list, { companyId: s.companyId })).items[0];
    expect(item).toMatchObject({ withheld: true, answer: null, cited: [] });

    // Back to everyone, then archived: withheld again.
    await s.as.mutation(api.knowledgeBase.settings, { companyId: s.companyId, entryId, access: "everyone" });
    expect((await s.managerAs.query(api.knowledgePreview.list, { companyId: s.companyId })).items[0].withheld).toBe(false);
    await s.as.mutation(api.knowledgeBase.archive, { companyId: s.companyId, entryId });
    item = (await s.managerAs.query(api.knowledgePreview.list, { companyId: s.companyId })).items[0];
    expect(item).toMatchObject({ withheld: true, answer: null });

    vi.setSystemTime(NOW + 31 * 24 * 60 * 60 * 1000);
    await s.t.mutation(internal.knowledgePreview.purgeOld, {});
    expect(await s.t.run(async (ctx) => ctx.db.query("knowledgePreviews").collect())).toHaveLength(0);
  });

  it("keeps a question and re-checks it for free when knowledge changes", async () => {
    const s = await setup();
    const entryId = await teach(s.as, s.companyId, ARRIVAL);
    await s.as.mutation(api.knowledgePreview.ask, { companyId: s.companyId, question: "When do you arrive?", reader: "chat" });
    await settle(s.t);
    const { items } = await s.as.query(api.knowledgePreview.list, { companyId: s.companyId });
    await s.as.mutation(api.knowledgePreview.keep, { companyId: s.companyId, previewId: items[0].id });
    expect((await s.as.query(api.knowledgePreview.list, { companyId: s.companyId })).items[0].kept).toBe(true);
    expect(await s.as.query(api.knowledgePreview.questions, { companyId: s.companyId })).toMatchObject([{ question: "When do you arrive?", ok: true, expected: [{ entryId, live: true }] }]);
    expect(await refusal(s.officeAs.mutation(api.knowledgePreview.keep, { companyId: s.companyId, previewId: items[0].id }))).toBeTruthy();

    // Archiving the entry re-checks the kept question by itself: the knowledge it needs is no longer found.
    await s.as.mutation(api.knowledgeBase.archive, { companyId: s.companyId, entryId });
    await settle(s.t);
    expect(await s.as.query(api.knowledgePreview.questions, { companyId: s.companyId })).toMatchObject([{ ok: false, expected: [{ live: false }] }]);

    // Restored and re-checked on demand: passing again. No model call and no charge for either check.
    await s.as.mutation(api.knowledgeBase.restore, { companyId: s.companyId, entryId });
    await s.as.mutation(api.knowledgePreview.check, { companyId: s.companyId });
    expect(await s.as.query(api.knowledgePreview.questions, { companyId: s.companyId })).toMatchObject([{ ok: true }]);
    expect(seen).toHaveLength(1);
    expect((await executions(s)).filter((e) => e.state === "completed")).toHaveLength(1);
  });
});

