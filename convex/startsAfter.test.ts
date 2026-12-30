/**
 * @vitest-environment edge-runtime
 *
 * People who act at the same moment don't undo each other. An agent's run for what a customer or cleaner did starts right
 * after it (agents/triggers/events.ts STARTS_AFTER), because starting one writes the agent's usage for the day, a row every
 * other start and every model call writes too; and filing an inquiry doesn't read the client someone else is adding just
 * then (lib/sales/intake.ts matchCustomer). convex-test runs one change at a time, so these check what each change reads
 * and writes. The bursts themselves were run on a real backend.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { flush } from "../tests/dispatchHarness";
import { company, start } from "../tests/harness";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { EVENT_TRIGGERS, STARTS_AFTER } from "./agents/triggers/events";
import { recipientsAt } from "./lib/compliance/recipients";
import { recordEvent } from "./lib/events";
import { fileInquiry, matchCustomer } from "./lib/sales/intake";

const NOW = Date.UTC(2027, 2, 1, 15);
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("AGENT_LLM_PROVIDER", "mock");
  vi.stubEnv("AGENT_EVENTS_DEFAULT", "on");
  vi.stubEnv("MESSAGING_PROVIDER", "mock");
  resetMockAgentLLM();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function shop() {
  const t = start();
  const { companyId } = await company(t, "owner", "Bright Homes");
  await flush(t);
  const client = (more: { name?: string; email?: string; phone?: string; phoneKey?: string } = {}) =>
    t.run((ctx) => ctx.db.insert("customers", { companyId, name: "Ana Ruiz", kind: "home", status: "active", createdAt: Date.now(), ...more }));
  const agents = () => t.run(async (ctx) => ({ runs: (await ctx.db.query("agentRuns").collect()).filter((row) => row.trigger.kind === "event"), usage: (await ctx.db.query("agentDailyUsage").collect()).length }));
  const happened = (type: string, id: Id<"customers">) => t.run((ctx) => recordEvent(ctx, { companyId, type, actor: { kind: "system" }, subject: { table: "customers", id } }));
  const inquire = (key: string, contact: { name: string; email?: string; phone?: string }) =>
    t.run(async (ctx) => {
      const filed = await fileInquiry(ctx, (await ctx.db.get(companyId))!, { contact, kind: "residential", source: { kind: "api" }, inquiry: "How much for three bedrooms?", receivedAt: Date.now(), channel: "email", dedupeKey: key, actor: { kind: "system" } });
      return { customerId: filed.opportunity.customerId, match: filed.opportunity.agent.match };
    });
  return { t, companyId, client, agents, happened, inquire };
}

describe("an agent's run for what a customer or cleaner did", { timeout: 30_000 }, () => {
  it.each([...STARTS_AFTER])("%s: starts right after it, once, and the change itself writes no usage", async (type) => {
    const s = await shop();
    const eventId = await s.happened(type, await s.client());
    expect(await s.agents()).toEqual({ runs: [], usage: 0 });
    await flush(s.t);
    // The step that starts it, run again: the event's id is the run's key.
    await s.t.mutation(internal.agents.triggers.after.start, { eventId });
    await flush(s.t);
    const after = await s.agents();
    expect(after.runs.map((run) => [run.agent, run.trigger.name, run.dedupKey])).toEqual([[EVENT_TRIGGERS[type].agent, type, `event:${eventId}`]]);
    expect(after.usage).toBe(1);
  });

  it("starts with the event where another check in the same change stands aside for it: Dispatch's cover, Recruiter's reminders", async () => {
    const with_ = Object.keys(EVENT_TRIGGERS).filter((type) => !STARTS_AFTER.has(type));
    expect(with_.sort()).toEqual(["application.received", "application.reply_answered", "assignment.cancelled", "assignment.no_show_suspected", "job.created"]);
    for (const type of with_) expect(["dispatch", "recruiter"]).toContain(EVENT_TRIGGERS[type].agent);
    const s = await shop();
    await s.happened("application.reply_answered", await s.client());
    expect((await s.agents()).runs).toHaveLength(1);
  });
});

describe("who a new inquiry is from", { timeout: 30_000 }, () => {
  it("is the same client when they write again at once, however they type their email or phone", async () => {
    const s = await shop();
    const first = await s.inquire("1", { name: "Ana Ruiz", email: "Ana@Example.com", phone: "(512) 555-0142" });
    expect(await s.inquire("2", { name: "Ana", email: " ana@example.COM " })).toMatchObject({ customerId: first.customerId, match: "matched" });
    expect(await s.inquire("3", { name: "ana ruiz", phone: "+1 512 555 0142" })).toMatchObject({ customerId: first.customerId, match: "matched" });
    // The same number under another name is still a person's to decide.
    expect((await s.inquire("4", { name: "Leo Ruiz", phone: "5125550142" })).match).toBe("needs_review");
  });

  it("still finds a client kept without a phone key or with a capital in the email, and never reads one being added now", async () => {
    const s = await shop();
    const old = await s.client({ email: "Old@Example.com", phone: "512.555.0177" });
    const match = (contact: { name: string; email?: string; phone?: string }) => s.t.run(async (ctx) => { const found = await matchCustomer(ctx, s.companyId, contact); return found.state === "matched" ? found.customer._id : found.state; });
    // Made this minute: only the indexes are asked, so an inquiry doesn't wait on the client another one is adding.
    expect(await match({ name: "Ana Ruiz", email: "old@example.com" })).toBe("none");
    vi.setSystemTime(NOW + 2 * MINUTE);
    expect(await match({ name: "Ana Ruiz", email: "old@example.com" })).toBe(old);
    expect(await match({ name: "Ana Ruiz", phone: "+15125550177" })).toBe(old);
  });

  it("leaves who may be messaged, and a STOP, reading every client up to now", async () => {
    const s = await shop();
    const made = await s.client({ email: "New@Example.com", phone: "512.555.0188" });
    const at = (channel: "sms" | "email", address: string) => s.t.run(async (ctx) => (await recipientsAt(ctx, s.companyId, channel, address)).map((row) => row.id));
    expect(await at("sms", "+15125550188")).toEqual([made]);
    expect(await at("email", "new@example.com")).toEqual([made]);
  });
});
