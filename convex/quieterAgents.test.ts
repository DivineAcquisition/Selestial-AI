/**
 * @vitest-environment edge-runtime
 *
 * Fewer emails about agents' work, for every agent (convex/lib/notify/paced.ts), and the offer to stop asking once the
 * Owner keeps approving the same thing (convex/lib/controls/earned.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, refusal, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { requestApproval } from "./lib/approvalQueue";
import { recordEvent } from "./lib/events";
import { mockNotices as mail } from "./lib/messaging/email";

// Wednesday Nov 18 2026, 11:00 AM in Chicago.
const DAYTIME = Date.UTC(2026, 10, 18, 17, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DAYTIME);
  process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
  process.env.EMAIL_PROVIDER = "mock";
  process.env.APP_ORIGIN = "https://app.selestial.test";
  mail.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  for (const name of ["ACTION_LINK_SECRET", "EMAIL_PROVIDER", "APP_ORIGIN"]) delete process.env[name];
});

async function setup() {
  const t = start();
  const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  /** Runs what is due by `ms` from now, and nothing later. */
  const pass = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  };
  await pass(MINUTE);
  mail.length = 0;
  const ask = (action: string, summary: string, hours = 24) => t.run((ctx) => requestApproval(ctx, { companyId, action, summary, reason: "The owner asked to approve this first.", decideBy: Date.now() + hours * HOUR }));
  return { t, owner, companyId, ask, pass };
}

describe("emails about proposals", () => {
  it("sends the first at once and everything after it together, across agents", async () => {
    const s = await setup();
    await s.ask("sales.reply_and_quote", "Send Ana: hello");
    await s.pass(MINUTE);
    expect(mail.map((m) => m.subject)).toEqual(["Sales needs your decision: Send Ana: hello"]);
    for (const [action, summary] of [["sales.reply_and_quote", "Send Ben: hello"], ["recruiter.answer_questions", "Answer Cam"], ["care.answer_question", "Answer Dee"]]) {
      await s.ask(action, summary);
      await s.pass(10 * MINUTE);
    }
    expect(mail).toHaveLength(1);
    await s.pass(4 * HOUR);
    expect(mail).toHaveLength(2);
    expect(mail[1].subject).toMatch(/^4 decisions waiting for you: /);
    for (const words of ["Send Ana", "Send Ben", "Answer Cam", "Answer Dee"]) expect(mail[1].text).toContain(words);
  });

  it("sends nothing when what waited was decided, though an older one is still open", async () => {
    const s = await setup();
    await s.ask("sales.reply_and_quote", "Send Ana: hello");
    await s.pass(MINUTE);
    const second = await s.ask("sales.reply_and_quote", "Send Ben: hello");
    await s.pass(MINUTE);
    await s.owner.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: second, decision: "skipped" });
    await s.pass(5 * HOUR);
    expect(mail).toHaveLength(1);
  });

  it("never holds back a pressing one", async () => {
    const s = await setup();
    await s.ask("sales.reply_and_quote", "Send Ana: hello");
    await s.pass(MINUTE);
    await s.ask("dispatch.broadcast_offer", "Cover this afternoon", 2);
    await s.pass(MINUTE);
    expect(mail.map((m) => m.subject)).toContain("Dispatch needs your decision: Cover this afternoon");
  });

  it("names every agent, Prospector included", async () => {
    const s = await setup();
    await s.ask("prospector.send_outreach", "Write to Oak Clinic");
    await s.pass(MINUTE);
    await s.ask("prospector.send_follow_up", "Follow up with Elm Clinic");
    await s.ask("marketing.publish_post", "Publish Friday's post");
    await s.pass(5 * HOUR);
    expect(mail[0].subject).toBe("Prospector needs your decision: Write to Oak Clinic");
    expect(mail[1].text).toContain("Prospector: Follow up with Elm Clinic");
    expect(mail[1].text).toContain("Marketing: Publish Friday's post");
  });

  it("reminds once for everything due soon", async () => {
    const s = await setup();
    await s.ask("sales.reply_and_quote", "Send Ana: hello", 6);
    await s.ask("sales.follow_up", "Follow up with Ben", 6.5);
    await s.pass(4 * HOUR + 40 * MINUTE);
    mail.length = 0;
    for (let i = 0; i < 2; i++) {
      await s.t.mutation(internal.notifications.hourly, {});
      await s.pass(MINUTE);
    }
    expect(mail.map((m) => m.subject)).toEqual(["Still waiting: 2 decisions for Sales"]);
  });
});

it("counts what agents did on their own in one email", async () => {
  const s = await setup();
  const did = (agent: "sales" | "dispatch", action: string, ref: string) => s.t.run((ctx) => recordEvent(ctx, { companyId: s.companyId, type: `${agent}.reported`, actor: { kind: "agent", agent }, subject: { table: "companies", id: s.companyId }, data: { action, ref } }));
  await did("dispatch", "dispatch.run_backup_coverage", "one");
  await s.pass(MINUTE);
  expect(mail).toHaveLength(1);
  for (const ref of ["two", "three", "three"]) await did("sales", "sales.follow_up", ref);
  await did("dispatch", "dispatch.run_backup_coverage", "four");
  await s.pass(MINUTE);
  expect(mail).toHaveLength(1);
  await s.pass(4 * HOUR);
  expect(mail).toHaveLength(2);
  expect(mail[1].subject).toMatch(/did 3 things for you$/);
  expect(mail[1].text).toContain("2 times");
});

describe("the offer to stop asking", () => {
  const decided = async (s: Awaited<ReturnType<typeof setup>>, action: string, statuses: ("approved" | "changed" | "skipped" | "expired")[]) => {
    for (const status of statuses) {
      vi.setSystemTime(Date.now() + MINUTE);
      await s.t.run((ctx) => ctx.db.insert("approvals", { companyId: s.companyId, agent: "sales", action, summary: "Reply", reason: "Ask first", status, decideBy: Date.now() + HOUR, createdAt: Date.now() }));
    }
  };
  const offers = async (s: Awaited<ReturnType<typeof setup>>) => (await s.owner.query(api.approvalRules.earned, { companyId: s.companyId })).map((o) => o.action);
  const FIVE = Array<"approved">(5).fill("approved");

  it("comes after five clean approvals in a row, and a correction starts the count again", async () => {
    const s = await setup();
    await decided(s, "sales.reply_and_quote", ["approved", "approved", "approved", "expired", "approved"]);
    expect(await offers(s)).toEqual([]);
    await decided(s, "sales.reply_and_quote", ["approved"]);
    expect(await offers(s)).toEqual(["sales.reply_and_quote"]);
    await decided(s, "sales.reply_and_quote", ["changed", "approved"]);
    expect(await offers(s)).toEqual([]);
  });

  it("covers every agent's routine work, and never money, declining an applicant, or what a person always decides", async () => {
    const s = await setup();
    for (const action of ["care.send_update", "recruiter.answer_questions", "dispatch.send_reminder", "sales.discount_out_of_band", "retention.refund_above_limit", "recruiter.send_offer", "recruiter.decline_fixed_requirement", "marketing.activate_paid_campaign"]) await decided(s, action, FIVE);
    expect((await offers(s)).sort()).toEqual(["care.send_update", "dispatch.send_reminder", "recruiter.answer_questions"]);
  });

  it("changes the level only on the Owner's yes, and a no is respected for much longer", async () => {
    const s = await setup();
    const manager = await addMember(s.t, s.owner, s.companyId, "manny", "manager");
    await decided(s, "sales.reply_and_quote", FIVE);
    await decided(s, "sales.follow_up", FIVE);
    expect(await refusal(manager.mutation(api.approvalRules.letAct, { companyId: s.companyId, action: "sales.reply_and_quote" }))).toBeTruthy();
    const level = async (action: string) => (await s.t.run(async (ctx) => (await ctx.db.query("permissions").withIndex("by_company_action", (q) => q.eq("companyId", s.companyId).eq("action", action)).unique())?.level)) ?? null;
    expect(await level("sales.reply_and_quote")).not.toBe("execute");
    await s.owner.mutation(api.approvalRules.letAct, { companyId: s.companyId, action: "sales.reply_and_quote" });
    expect(await level("sales.reply_and_quote")).toBe("execute");
    await s.owner.mutation(api.approvalRules.keepAsking, { companyId: s.companyId, action: "sales.follow_up" });
    await decided(s, "sales.follow_up", FIVE);
    expect(await offers(s)).toEqual([]);
    await decided(s, "sales.follow_up", Array<"approved">(15).fill("approved"));
    expect(await offers(s)).toEqual(["sales.follow_up"]);
    expect(await refusal(s.owner.mutation(api.approvalRules.letAct, { companyId: s.companyId, action: "sales.discount_out_of_band" }))).toBeTruthy();
  });
});
