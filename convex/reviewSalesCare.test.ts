/** @vitest-environment edge-runtime */
/**
 * Platform review, Sales and Client Care (docs/platform-review/README.md, P2-027 to P2-032). Each test failed before
 * its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, CUSTOMER_PHONE, HOUR, TUESDAY_10, WEDNESDAY_10, WEEK } from "../tests/careHarness";
import { dispatchTestEnv } from "../tests/dispatchHarness";
import { AREA, company } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT, quoteLink } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import { fileInquiry } from "./lib/sales/intake";

describe("Care", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("does not cancel the earliest of several one-time visits when the client names no visit", async () => {
    const s = await careSetup();
    await s.policy(24);
    // The catalog's standard level once the company trusts Care with it: act and notify.
    await s.allow("care.skip_visit", "execute_and_report");
    const tuesday = await s.visit(TUESDAY_10);
    const wednesday = await s.visit(WEDNESDAY_10);
    await s.text("Please cancel my cleaning.");
    const [request] = await s.requests();
    // Two upcoming visits and no day named: Care must ask which one, and change nothing yet.
    expect((await s.job(tuesday)).status).toBe("scheduled");
    expect((await s.job(wednesday)).status).toBe("scheduled");
    expect(request.pending?.kind).toBe("which_visit");
  });

  it("tells the client their visit was skipped when a Sales inquiry for them is also open", async () => {
    const s = await careSetup();
    await s.policy(24);
    const { jobs } = await s.weeklyPlan([TUESDAY_10, TUESDAY_10 + WEEK]);
    await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId))!;
      const { opportunity } = await fileInquiry(ctx, company, { contact: { name: "Dana", phone: CUSTOMER_PHONE }, customerId: s.place.customerId, kind: "residential", source: { kind: "manual" }, inquiry: "Garage cleaning quote", receivedAt: Date.now(), channel: "sms", dedupeKey: "audit-open-inquiry", actor: { kind: "system" } });
      await ctx.db.patch(opportunity._id, { lastOutboundAt: Date.now() - HOUR });
    });
    await s.allow("care.skip_visit", "execute_and_report");
    await s.text("Please skip Tuesday's cleaning");
    expect((await s.job(jobs[0])).status).toBe("cancelled");
    // The visit is gone from the schedule: the client must be told so.
    expect(s.replies().join(" ")).toContain("I've skipped your visit");
  });
});

describe("Care across companies", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("keeps following up another company's client requests while one company has Care paused", async () => {
    const s = await careSetup();
    // Company A: a client asked about a visit that isn't booked; Care promised an update and handed it to the office.
    await s.text("When are you coming?");
    const [template] = await s.requests();
    expect(template.nextCheckAt).toBeDefined();
    const { _id: _drop, _creationTime: _time, ...fields } = template;
    void _drop;
    void _time;
    // A has 50 such open requests overdue for a check, then pauses Care.
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 50; i += 1) await ctx.db.insert("careRequests", { ...fields, nextCheckAt: Date.now() - 2 * HOUR });
      const row = (await ctx.db.get(s.companyId))!;
      await ctx.db.patch(s.companyId, { pausedAgents: [...row.pausedAgents, "customer-care"] });
    });
    // Company B, unrelated, has one request of its own due for its promised update now.
    const b = await company(s.t, "owner-b", "Beta Cleaning");
    await s.t.run(async (ctx) => {
      const customerId = await ctx.db.insert("customers", { companyId: b.companyId, name: "Lee Park", kind: "home", status: "active", createdAt: Date.now() } as never);
      return ctx.db.insert("careRequests", { ...fields, companyId: b.companyId, customerId, taskId: undefined, nextCheckAt: Date.now() - 60_000 });
    });
    // The five-minute sweep runs a few times. B's due request must be checked: A's pause must not hold up anyone else's clients.
    let checked = 0;
    for (let i = 0; i < 3; i += 1) {
      checked += (await s.t.mutation(internal.clientCareWork.sweep, {})).checked;
      await flush(s.t);
    }
    expect(checked).toBeGreaterThanOrEqual(1);
  });
});

describe("Sales", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => {
    delete process.env.SALES_REPLY_DOMAIN;
    undo();
  });

  it("lets a prospect who said 'maybe later' still accept the open quote they were sent", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `3 bed 2 bath house cleaning please, ${AREA}`);
    await flush(s.t);
    const token = quoteLink(PROSPECT.phone);
    await s.text(PROSPECT.phone, "Maybe later, I'll get back to you");
    await flush(s.t);
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    // The page still offers the quote as open...
    expect(page.state).toBe("open");
    // ...so accepting it must work, not fail with an error.
    const accepted = await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez" }).catch((error: unknown) => ({ status: "threw", message: String((error as { data?: { message?: string } }).data?.message ?? error) }));
    expect(accepted).toMatchObject({ status: "accepted" });
  });

  it("sends the planned reminder about booking details when the customer accepted but has not given them", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `3 bed 2 bath house cleaning please, ${AREA}`);
    await flush(s.t);
    const token = quoteLink(PROSPECT.phone);
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    // Accepted, with no address and no time yet.
    expect(await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez" })).toMatchObject({ status: "accepted" });
    await flush(s.t);
    const sentBefore = s.textsTo(PROSPECT.phone).length;
    const planned = (await s.followUps()).filter((row) => row.status === "scheduled");
    expect(planned).toHaveLength(1);
    // The reminder comes due.
    vi.setSystemTime(planned[0].dueAt + 60_000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: planned[0]._id });
    await flush(s.t);
    const reminder = (await s.followUps()).find((row) => row._id === planned[0]._id)!;
    expect(reminder.stopReason ?? null).toBeNull();
    expect(reminder.status).toBe("sent");
    expect(s.textsTo(PROSPECT.phone).length).toBe(sentBefore + 1);
  });

  it("leaves an existing client's emailed request to cancel a visit to Care, and does not close the Sales inquiry as lost", async () => {
    process.env.SALES_REPLY_DOMAIN = "reply.example.com";
    vi.useRealTimers();
    undo();
    undo = dispatchTestEnv();
    const s = await careSetup();
    await s.policy(24);
    await s.weeklyPlan([TUESDAY_10, TUESDAY_10 + WEEK]);
    const EMAIL = "dana@example.com";
    await s.t.run(async (ctx) => ctx.db.patch(s.place.customerId, { email: EMAIL }));
    const opportunityId = await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId))!;
      const { opportunity } = await fileInquiry(ctx, company, { contact: { name: "Dana Whitfield", email: EMAIL }, customerId: s.place.customerId, kind: "residential", source: { kind: "manual" }, inquiry: "Garage cleaning quote", receivedAt: Date.now(), channel: "email", dedupeKey: "audit-email-inquiry", actor: { kind: "system" } });
      await ctx.db.patch(opportunity._id, { replyKey: "0123456789abcdef0123456789abcdef", lastOutboundAt: Date.now() - HOUR });
      return opportunity._id;
    });
    const stageBefore = await s.t.run(async (ctx) => (await ctx.db.get(opportunityId))!.stage);
    await s.t.mutation(internal.salesInbound.receive, { providerId: "resend-in:audit-1", from: `Dana Whitfield <${EMAIL}>`, recipients: ["r-0123456789abcdef0123456789abcdef@reply.example.com"], subject: "Re: Your request", text: "Please cancel my cleaning on Tuesday.", automatic: false, failedAuthentication: false, receivedAt: Date.now() });
    await flush(s.t);
    await flush(s.t);
    const after = await s.t.run(async (ctx) => (await ctx.db.get(opportunityId))!);
    // The client asked about the service they already have: that is Care's, and the quote is not a "no".
    expect(after.stage).toBe(stageBefore);
    expect((await s.requests()).map((r) => r.category)).toContain("cancellation");
  });
});
