/**
 * @vitest-environment edge-runtime
 *
 * Sales, with someone whose words lean on something from before Selestial: the scenarios of
 * docs/intelligence/context-and-history.md that end in a price or a booking. Real backend (convex-test), fake HighLevel,
 * rule-based reader. Nothing is sent, charged or asked of an AI.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentReads, chatReads, done } from "../tests/agentReads";
import { HOUR } from "../tests/harness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed } from "../tests/highlevelHarness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api } from "./_generated/api";
import { monthOf } from "./lib/aiBudget/policy";
import type { ImportRow } from "./lib/clients/importing";
import type { HighLevelMessage } from "./lib/highlevel/client";

const DAY = 24 * HOUR;
const NUMBER = "+15125550199";
let undo: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;
beforeEach(async () => {
  undo = agentTestEnv();
  env = await highLevelEnv();
});
afterEach(() => {
  vi.unstubAllEnvs();
  env.undo();
  undo();
});

type S = Awaited<ReturnType<typeof agentSetup>>;
const past = (id: string, direction: "incoming" | "outgoing", body: string, daysAgo: number): HighLevelMessage => ({
  id, kind: "sms", direction, body, contactId: "CT1", conversationId: "CV1", locationId: "LOC1", occurredAt: Date.now() - daysAgo * DAY, ...(direction === "incoming" ? { from: PROSPECT.phone, to: NUMBER } : { from: NUMBER, to: PROSPECT.phone }),
});
const arrives = async (s: S, body: string, id: string) => {
  expect((await s.t.fetch("/webhooks/highlevel", await signed(env.pair, hlEvent({ messageId: id, body, from: PROSPECT.phone, to: NUMBER, webhookId: `wh-${id}` })))).status).toBe(200);
  for (let i = 0; i < 4; i += 1) await flush(s.t);
};
const count = async (s: S, table: "bookings" | "salesQuotes" | "jobs" | "payments") => (await s.t.run((ctx) => ctx.db.query(table).collect())).length;
const known = async (s: S, notes?: string) => {
  await s.as.mutation(api.clientImports.commit, { companyId: s.companyId, importKey: "c:0", source: "csv", label: "clients.csv", rows: [{ index: 0, row: { name: PROSPECT.name, phone: PROSPECT.phone, ...(notes ? { notes } : {}) } as ImportRow }], addAnyway: [], skip: [] });
  await flush(s.t);
  return s.t.run(async (ctx) => (await ctx.db.query("customers").collect()).find((row) => row.name === PROSPECT.name)!);
};
const escalations = async (s: S) => (await s.actions()).filter((row) => row.kind === "escalation");

describe("Sales and what came before", () => {
  it.each(["Let's do it.", "Yes.", "That works.", "How much was it again?"])("2. \"%s\" after a price given in HighLevel books nothing and repeats no old price: a person gets both", async (words) => {
    const s = await agentSetup({ autonomous: true });
    const hl = fakeHighLevel();
    await known(s);
    hl.messages.push(past("H1", "incoming", "How much for a deep clean?", 6), past("H2", "outgoing", "A deep clean would be $240. Would you like to go ahead?", 5));
    await connectAndActivate(s, { history: "30_days", agents: ["sales", "customer-care"] });
    await flush(s.t);
    await arrives(s, words, "L1");
    for (const table of ["bookings", "jobs", "payments", "salesQuotes"] as const) expect(await count(s, table), table).toBe(0);
    expect(hl.sent.every((text) => !text.body.includes("240"))).toBe(true);
    const shown = JSON.stringify(await s.t.run(async (ctx) => [await ctx.db.query("salesActions").collect(), await ctx.db.query("careRequests").collect()]));
    expect(shown).toContain("$240");
  });

  it("27. an old quote that ran out is said to have run out, and isn't honored on a yes", async () => {
    const s = await agentSetup({ autonomous: true });
    const { AREA } = await import("../tests/harness");
    await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, "evt-q");
    await flush(s.t);
    expect(await count(s, "salesQuotes")).toBe(1);
    vi.setSystemTime(Date.now() + 40 * DAY);
    await s.text(PROSPECT.phone, "Let's do it.", "evt-yes");
    for (let i = 0; i < 4; i += 1) await flush(s.t);
    expect(await count(s, "bookings")).toBe(0);
    expect(await count(s, "jobs")).toBe(0);
    const customer = await s.t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect())[0].customerId!);
    const view = JSON.stringify(done(await chatReads(s, "owner", "read_client_history", { customerId: customer })).before);
    expect(view).toContain("it ran out on");
    expect(view).toContain("price has to be worked out again");
  });

  it("23. with no AI budget left, notes are still read, history still shown and matched, and no AI is asked", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.t.run(async (ctx) => ctx.db.insert("aiBudgetPeriods", { owner: `company:${s.companyId}`, companyId: s.companyId, month: monthOf(Date.now()), state: "open", settledMicros: 45_000_000, openMicros: 0, unresolvedMicros: 0, adjustmentMicros: 0, broughtMicros: 45_000_000, mirroredMicros: 0, refundedMicros: 0, byProvider: {}, byAgent: {}, byDay: {}, calls: 0, stage: 0, openedAt: Date.now(), updatedAt: Date.now() }));
    const hl = fakeHighLevel();
    hl.messages.push(past("H1", "incoming", "Please use the side door", 6));
    await connectAndActivate(s, { history: "30_days", agents: ["sales"] });
    const customer = await known(s, "Weekly, prefers Maria.");
    const view = JSON.stringify(await agentReads(s, "sales", "get_client_history", { about: `customers:${customer._id}` }));
    for (const part of ["Maria", "side door"]) expect(view).toContain(part);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("aiSpendAttempts").collect()).length)).toBe(0);
  });

  it("an ordinary first message is not held up by any of this", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, "Do you clean houses in 78701? How much?", "evt-1");
    await flush(s.t);
    expect(s.textsTo(PROSPECT.phone)).toHaveLength(1);
    expect(await escalations(s)).toHaveLength(0);
  });

  it("18. Sales and Care read one past, each only what its work allows", async () => {
    const s = await agentSetup({ autonomous: true });
    const hl = fakeHighLevel();
    const customer = await known(s, "Prefers Maria. Pays $140.");
    hl.messages.push(past("H1", "incoming", "Please use the side door", 6));
    await connectAndActivate(s, { history: "30_days", agents: ["sales"] });
    await flush(s.t);
    const about = { about: `customers:${customer._id}` };
    const [sales, care, dispatch] = await Promise.all((["sales", "customer-care", "dispatch"] as const).map(async (agent) => JSON.stringify(await agentReads(s, agent, "get_client_history", about))));
    for (const view of [sales, care, dispatch]) expect(view).toContain("Maria");
    expect(sales).toContain("side door");
    // The Owner shared HighLevel with Sales alone: Care is told there is something it can't see, not what.
    expect(care).not.toContain("side door");
    expect(care).toContain("hasn't shared HighLevel with you");
    expect(dispatch).not.toContain("$140");
    await expect(agentReads(s, "recruiter", "get_client_history", about)).rejects.toThrow("doesn't read clients' history");
  });
});
