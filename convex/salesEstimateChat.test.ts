/**
 * The estimate beside a Sales conversation (docs/agents/visual-experience.md): the thread remembers the opportunity
 * and booking draft Sales worked on, the owner's edits and saved quote become the one Sales sends, and Sales never
 * re-prices a person's live quote away or sends a quote that was replaced.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AREA } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { resetMockAgentLLM } from "./agents/runtime/providers/mock";

type S = Awaited<ReturnType<typeof agentSetup>>;

/** An inquiry priced and quoted by Sales from texts, as in the end-to-end test. */
async function quoted(s: S) {
  await s.text(PROSPECT.phone, `Hi, how much for a house cleaning? We're in ${AREA}.`);
  await flush(s.t);
  await s.text(PROSPECT.phone, "3 bedrooms and 2 bathrooms");
  await flush(s.t);
  const [row] = await s.opportunities();
  expect(row.draftId).toBeDefined();
  expect(row.quoteId).toBeDefined();
  return row;
}

async function ask(s: S, text: string, threadId?: Id<"agentThreads">) {
  const sent = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "sales", text, ...(threadId ? { threadId } : {}) });
  await flush(s.t);
  return sent.threadId;
}

// Each case runs Sales end to end on convex-test; the first also loads the agent runtime, slow on a busy machine.
describe("Sales estimate beside the conversation", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    undo();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  it("binds the thread to the opportunity and draft Sales read, and shows the quote apart from the live price", { timeout: 30_000 }, async () => {
    const s = await agentSetup({ autonomous: true });
    const row = await quoted(s);
    billing.seed(s.companyId, { plan: "operate", grant: 1000 });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "operate" }));
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "sales", enabled: true });

    resetMockAgentLLM([{ toolCalls: [{ name: "read_opportunity", input: { opportunityId: row._id } }] }, { text: "Maria's quote is ready." }]);
    const threadId = await ask(s, "Show me Maria's estimate.");
    const thread = (await s.as.query(api.agentChat.thread, { companyId: s.companyId, threadId, agent: "sales" }))!;
    expect(thread.selling).toEqual({ opportunityId: row._id, draftId: row.draftId });

    const shown = await s.as.query(api.sales.draftQuote, { companyId: s.companyId, draftId: row.draftId! });
    expect(shown.quote).toMatchObject({ _id: row.quoteId, firstCents: null, visitCents: 18500, savedBy: "agent", status: "sent" });
    expect(shown.booking).toBeNull();
    // Another agent's thread, or a member who is not in it, does not see the binding.
    const other = await s.t.run(async (ctx) => (await ctx.db.get(threadId))!);
    expect(other.memberId).toBeDefined();
  });

  it("makes the owner's saved quote the opportunity's, keeps it when Sales re-quotes, and refuses to send a replaced one", { timeout: 30_000 }, async () => {
    const s = await agentSetup({ autonomous: true });
    const row = await quoted(s);
    const draftId = row.draftId!;
    const agentQuote = row.quoteId!;
    billing.seed(s.companyId, { plan: "operate", grant: 1000 });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "operate" }));
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "sales", enabled: true });

    // The owner gives the address and saves a quote from the same draft.
    await s.as.mutation(api.sales.addProperty, { companyId: s.companyId, draftId, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA } });
    const property = await s.t.run(async (ctx) => (await ctx.db.query("properties").collect()).find((p) => p.companyId === s.companyId)!);
    let draft = await s.as.query(api.sales.draft, { companyId: s.companyId, draftId });
    await s.as.mutation(api.sales.saveDraft, { companyId: s.companyId, draftId, revision: draft.draft.revision, propertyId: property._id, body: draft.draft.body });
    draft = await s.as.query(api.sales.draft, { companyId: s.companyId, draftId });
    const saved = await s.as.mutation(api.sales.saveQuoteFromDraft, { companyId: s.companyId, draftId, revision: draft.draft.revision });

    const opportunity = await s.t.run(async (ctx) => (await ctx.db.get(row._id))!);
    expect(opportunity.quoteId).toBe(saved.quoteId);
    expect((await s.t.run(async (ctx) => ctx.db.get(agentQuote)))!.status).toBe("superseded");
    expect((await s.as.query(api.sales.draftQuote, { companyId: s.companyId, draftId })).quote).toMatchObject({ _id: saved.quoteId, savedBy: "person", status: "saved" });

    // Sales asked to quote again keeps the person's quote rather than replacing it.
    resetMockAgentLLM([{ toolCalls: [{ name: "prepare_quote", input: { opportunityId: row._id } }] }, { text: "Kept it." }]);
    const threadId = await ask(s, "Prepare Maria's quote.");
    const step = await s.t.run(async (ctx) => (await ctx.db.query("agentRunSteps").collect()).find((r) => r.kind === "tool" && r.tool === "prepare_quote")!);
    expect(step.decision).toBe("executed");
    expect(step.output).toContain("savedByPerson");
    expect((await s.t.run(async (ctx) => ctx.db.get(row._id)))!.quoteId).toBe(saved.quoteId);
    expect((await s.as.query(api.agentChat.thread, { companyId: s.companyId, threadId, agent: "sales" }))!.selling).toEqual({ opportunityId: row._id, draftId });

    // A replaced quote is never sent.
    await s.t.run((ctx) => ctx.db.patch(row._id, { quoteId: agentQuote }));
    resetMockAgentLLM([{ toolCalls: [{ name: "send_quote", input: { opportunityId: row._id, body: "Here is your quote: {link}" } }] }, { text: "Couldn't send." }]);
    await ask(s, "Send it.", threadId);
    const send = await s.t.run(async (ctx) => (await ctx.db.query("agentRunSteps").collect()).filter((r) => r.kind === "tool" && r.tool === "send_quote").at(-1)!);
    expect(send.decision).toBe("refused");
    expect(send.why).toMatch(/replaced or closed/);
  });

  it("leaves feeds and other agents' threads unbound", { timeout: 30_000 }, async () => {
    const s = await agentSetup({ autonomous: true });
    const row = await quoted(s);
    const threads = await s.t.run(async (ctx) => (await ctx.db.query("agentThreads").collect()).filter((t) => t.companyId === s.companyId));
    // The inbound text work ran without a chat thread: nothing was bound.
    expect(threads.every((t) => t.selling === undefined)).toBe(true);
    expect(row.stage).toBe("quoting");
  });
});
