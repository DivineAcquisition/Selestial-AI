/**
 * Who a message says is writing, end to end (lib/messaging/smsVoice.ts): the templates' route, an AI rewording, and the
 * agent runtime with a mocked model, for Sales, Care and Recruiter. Mock text, email and model providers only.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, DAY, TUESDAY_10, WEDNESDAY_10 } from "../tests/careHarness";
import { dispatchTestEnv } from "../tests/dispatchHarness";
import { AREA, type T } from "../tests/harness";
import { emailsTo, flush as flushRecruiter, indeedApplication, recruiterTestEnv, setup as recruiterSetup } from "../tests/recruiterHarness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { mockAgentLLM, resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { enqueueAgentRun } from "./agents/runtime/runs";
import { mockOutbox } from "./lib/messaging/provider";
import { agentSender } from "./lib/messaging/sender";
import { SYSTEM } from "./lib/recruiter/applications";
import { recordTextConsent } from "./lib/recruiter/consent";
import { mockSalesModel } from "./lib/sales/model";
import type { Agent } from "./lib/statuses";

vi.setConfig({ testTimeout: 30_000 });

/** A run of one agent on one record, with the model's turns scripted. Answers with its tool steps. */
async function runAgent(t: T, companyId: Id<"companies">, agent: Agent, entityKey: string, script: typeof mockAgentLLM.script, key: string) {
  process.env.AGENT_LLM_PROVIDER = "mock";
  await t.run(async (ctx) => {
    const rows = await ctx.db.query("agentRuntimeSettings").collect();
    if (!rows.some((row) => row.agent === agent)) await ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: Date.now() });
  });
  resetMockAgentLLM(script);
  const queued = await t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent, trigger: { kind: "event", name: "test.event" }, entityKey, dedupKey: key, goal: "Handle it." }));
  for (let i = 0; i < 10; i += 1) {
    await flush(t);
    const row = await t.run((ctx) => ctx.db.get(queued!.runId));
    if (row && row.status !== "queued" && row.status !== "running") break;
  }
  return t.run(async (ctx) => (await ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", queued!.runId)).collect()).filter((step) => step.kind === "tool"));
}

const sendAs = async (s: { t: T; companyId: Id<"companies"> }, senderName: string) =>
  s.t.run(async (ctx) => {
    const profile = (await ctx.db.query("complianceProfiles").collect()).find((row) => row.companyId === s.companyId)!;
    await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, senderName } });
  });

let undo = () => {};
afterEach(() => {
  undo();
  delete process.env.AGENT_LLM_PROVIDER;
  vi.unstubAllEnvs();
});

describe("Sales' templates", () => {
  beforeEach(() => {
    undo = agentTestEnv();
  });

  it("introduces the configured sender once, then says the room count back once and asks only for what is left", async () => {
    const s = await agentSetup({ autonomous: true });
    await sendAs(s, "Alpha Home Care");
    await s.text(PROSPECT.phone, `How much for a house cleaning? We're in ${AREA}.`);
    await flush(s.t);
    await s.text(PROSPECT.phone, "3 bedrooms");
    await flush(s.t);
    const [first, second, ...more] = s.textsTo(PROSPECT.phone);
    expect(more).toEqual([]);
    expect(first).toMatch(/^Hi there, this is Alpha Home Care's assistant\. /);
    expect(first).toMatch(/Reply STOP to opt out\.$/);
    expect(second).toBe("Got it, 3 bedrooms. How many bathrooms? Count a half bath as 0.5.");
    // The count is not said again with the next answer.
    await s.text(PROSPECT.phone, "2 bathrooms");
    await flush(s.t);
    const quote = s.textsTo(PROSPECT.phone).at(-1)!;
    expect(quote).toMatch(/^Got it, 2 bathrooms\. Your quote for Standard clean is ready: \$185\.00/);
    expect(quote).not.toMatch(/bedroom|assistant|Reply STOP/);
  });

  it("writes as the public name in the booking rules when no sender name is set, never the account's", async () => {
    const s = await agentSetup({ autonomous: true, name: "Alpha Holdings LLC" });
    await sendAs(s, "");
    await s.t.run((ctx) => ctx.db.insert("bookingSettings", { companyId: s.companyId, handle: "alpha", profile: { displayName: "Alpha Bright", brandColor: "#1f5fbf", accentColor: "#1f5fbf" }, scheduling: { mode: "capacity", noticeHours: 24, horizonDays: 45, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [], agreements: [], revision: 1, updatedAt: Date.now() }));
    const sender = () => s.t.run(async (ctx) => agentSender(ctx, (await ctx.db.get(s.companyId))!));
    expect(await sender()).toBe("Alpha Bright");
    // The company's own sender name wins over it.
    await sendAs(s, "Alpha Home Care");
    expect(await sender()).toBe("Alpha Home Care");
  });

  it("answers what they asked before asking for anything", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.get(s.companyId))!;
      await ctx.db.patch(s.companyId, { sales: { ...row.sales, answers: [{ id: "supplies", topic: "supplies", question: "Do you bring your own supplies?", answer: "We bring all our own supplies." }] } as never });
    });
    await s.text(PROSPECT.phone, `House cleaning in ${AREA} please`);
    await flush(s.t);
    await s.text(PROSPECT.phone, "3 bedrooms. Do you bring your own supplies?");
    await flush(s.t);
    expect(s.textsTo(PROSPECT.phone).at(-1)).toBe("We bring all our own supplies. Got it, 3 bedrooms. How many bathrooms? Count a half bath as 0.5.");
  });

  it("tells someone who asks that it is automated, and hands over someone who asks for a person", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `House cleaning in ${AREA} please`);
    await flush(s.t);
    await s.text(PROSPECT.phone, "wait is this a bot?");
    await flush(s.t);
    const honest = s.textsTo(PROSPECT.phone).at(-1)!;
    expect(honest).toMatch(/^Yes, this is Alpha Cleaning's automated assistant\. If you'd rather have a person, just say so\. .*How many bedrooms and bathrooms\?/);
    const sent = mockOutbox.length;
    await s.text(PROSPECT.phone, "can I talk to a real person please");
    await flush(s.t);
    expect(mockOutbox).toHaveLength(sent);
    const [opportunity] = await s.opportunities();
    expect((await s.opportunity(opportunity._id)).actions[0]).toMatchObject({ kind: "escalation", summary: expect.stringContaining("asked to talk to a person") });
  });

  it("waits until they stop typing, reads every piece together, and answers once", async () => {
    vi.stubEnv("REPLY_PAUSE_MS", "6000");
    const s = await agentSetup({ autonomous: true });
    for (const [index, piece] of ["hi", "need a quote for house cleaning", `3 bed 2 bath in ${AREA}`].entries()) {
      await s.text(PROSPECT.phone, piece, `evt-piece-${index}`);
      vi.advanceTimersByTime(2_000);
      await s.t.finishInProgressScheduledFunctions();
    }
    expect(s.textsTo(PROSPECT.phone)).toEqual([]);
    vi.advanceTimersByTime(10_000);
    await flush(s.t);
    const sent = s.textsTo(PROSPECT.phone);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/this is Alpha Cleaning's assistant\. .*\$185\.00/);
    const runs = await s.t.run((ctx) => ctx.db.query("salesRuns").collect());
    expect(runs.map((run) => [run.status, run.readWithNext ?? false])).toEqual([["skipped", true], ["skipped", true], ["done", false]]);
  });

  it("reads \"3 and 2\" as the bedrooms and bathrooms it asked for", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `House cleaning in ${AREA} please`);
    await flush(s.t);
    expect(s.textsTo(PROSPECT.phone).at(-1)).toContain("How many bedrooms and bathrooms?");
    await s.text(PROSPECT.phone, "3 and 2");
    await flush(s.t);
    expect(s.textsTo(PROSPECT.phone).at(-1)).toMatch(/^Got it, 3 bedrooms and 2 bathrooms\. Your quote for Standard clean is ready: \$185\.00/);
  });

  it("sends no more than three reminders, even where four were saved before", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.get(s.companyId))!;
      await ctx.db.patch(s.companyId, { sales: { ...row.sales, followUp: { missingInfoHours: [24], quoteHours: [24, 48, 72, 96], bookingHours: [24] } } });
    });
    await s.text(PROSPECT.phone, `3 bed 2 bath in ${AREA}, how much?`);
    await flush(s.t);
    expect((await s.followUps())[0]).toMatchObject({ purpose: "quote", attempt: 1, maxAttempts: 3 });
  });

  it("names the business again in a reminder after a quiet spell, and greets no placeholder", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `3 bed 2 bath in ${AREA}, how much?`);
    await flush(s.t);
    await s.t.run(async (ctx) => {
      const [customer] = await ctx.db.query("customers").collect();
      await ctx.db.patch(customer._id, { name: "Unknown Caller" });
    });
    const [due] = (await s.followUps()).filter((row) => row.status === "scheduled");
    vi.setSystemTime(due.dueAt + 1000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: due._id });
    await flush(s.t);
    expect(s.textsTo(PROSPECT.phone).at(-1)).toMatch(/^Hi there, it's Alpha Cleaning\. Checking in on your Standard clean quote \(\$185\.00\)\. It's open until \w+ \d+: http/);
  });

  it("keeps its own wording when a rewording adds a sender, repeats the introduction or drops the price", async () => {
    vi.stubEnv("SALES_MODEL", "mock");
    const s = await agentSetup({ autonomous: true });
    const tries = [
      (draft: string) => draft.replace(/^.*?assistant\./, "Hey, it's Jess with Alpha Cleaning."),
      (draft: string) => `Hi there, this is Alpha Cleaning's assistant. ${draft}`,
      (draft: string) => draft.replace("$185.00", "the price we discussed"),
    ];
    for (const [index, body] of [`House cleaning in ${AREA} please`, "3 bedrooms", "2 bathrooms"].entries()) {
      let draft = "";
      mockSalesModel.word = (input) => ((draft = input.draft), tries[index](input.draft));
      await s.text(PROSPECT.phone, body, `evt-${index}`);
      await flush(s.t);
      expect(draft).not.toBe("");
      expect(s.textsTo(PROSPECT.phone).at(-1)!.replace(/https?:\/\/\S+/, "{link}")).toBe(draft);
    }
    expect((await s.actions()).every((row) => row.writtenBy === "rules")).toBe(true);
  });
});

describe("Sales in the agent runtime", () => {
  beforeEach(() => {
    undo = agentTestEnv();
  });

  const inquiry = async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `House cleaning in ${AREA} please`);
    await flush(s.t);
    const [opportunity] = await s.opportunities();
    const send = (body: string) => ({ toolCalls: [{ name: "send_message", input: { opportunityId: opportunity._id, kind: "question", body } }] });
    const run = (key: string, ...bodies: string[]) => runAgent(s.t, s.companyId, "sales", `salesOpportunities:${opportunity._id}`, [...bodies.map(send), { text: "Done." }], key);
    return { ...s, opportunityId: opportunity._id, run };
  };

  it("refuses a draft introduced by a role, takes the corrected one, and delivers once", async () => {
    const s = await inquiry();
    const before = s.textsTo(PROSPECT.phone).length;
    const steps = await s.run("role", "Hi Maria, this is Alpha Cleaning's Sales agent. How many bathrooms?", "How many bathrooms do you have?");
    expect(steps.map((step) => step.decision)).toEqual(["refused", "executed"]);
    expect(steps[0].why).toMatch(/introduces the sender by a role/);
    expect(s.textsTo(PROSPECT.phone).slice(before)).toEqual(["How many bathrooms do you have?"]);
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.body.includes("Sales agent"))).toEqual([]);
  });

  it("doesn't introduce anyone twice in an active thread, invent a sender or claim to be a person", async () => {
    const s = await inquiry();
    const before = s.textsTo(PROSPECT.phone).length;
    const steps = await s.run("again", "This is Alpha Cleaning's assistant. How many bathrooms?", "Hi, it's Jess with Alpha Cleaning. How many bathrooms?", "I'm a real person. How many bathrooms?");
    expect(steps.map((step) => step.decision)).toEqual(["refused", "refused", "refused"]);
    expect(steps.map((step) => step.why!.split(".")[0])).toEqual(["They are already in this conversation, so don't introduce the sender again", "The message is written as a person named Jess", "The message claims to be a person"]);
    expect(s.textsTo(PROSPECT.phone)).toHaveLength(before);
  });

  it("says what it is when the customer asks", async () => {
    const s = await inquiry();
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.get(s.opportunityId))!;
      await ctx.db.insert("salesMessages", { companyId: s.companyId, opportunityId: row._id, customerId: row.customerId, direction: "in", channel: "sms", author: { kind: "customer" }, body: "are you a robot?", at: Date.now() } as never);
    });
    const steps = await s.run("honest", "Yes, I'm Alpha Cleaning's automated assistant. Want a person to text you instead?");
    expect(steps.map((step) => [step.decision, step.why])).toEqual([["executed", undefined]]);
  });

  it("refuses stock phrases and a repeated code, and stops after three follow-ups without an answer", async () => {
    const s = await inquiry();
    const steps = await s.run("style", "Just checking in! How many bathrooms?", "Got it, the gate code is 4821. How many bathrooms?");
    expect(steps.map((step) => step.why)).toEqual([expect.stringContaining('Leave out "Just checking in"'), expect.stringContaining("repeats an access code")]);
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.get(s.opportunityId))!;
      const base = (await ctx.db.query("salesActions").first())!;
      const { _id, _creationTime, ...fields } = base;
      void _id;
      void _creationTime;
      for (let i = 1; i <= 3; i += 1) await ctx.db.insert("salesActions", { ...fields, kind: "follow_up", status: "sent", createdAt: (row.lastInboundAt ?? 0) + i });
    });
    const [step] = await runAgent(s.t, s.companyId, "sales", `salesOpportunities:${s.opportunityId}`, [{ toolCalls: [{ name: "send_follow_up", input: { opportunityId: s.opportunityId, body: "Still want that clean?" } }] }, { text: "Done." }], "fourth");
    expect(step).toMatchObject({ decision: "refused", why: expect.stringContaining("haven't answered 3 follow-ups") });
  });

  it("makes a first text say who is writing and how to stop", async () => {
    const s = await inquiry();
    await s.t.run((ctx) => ctx.db.patch(s.opportunityId, { firstResponseAt: undefined }));
    const before = s.textsTo(PROSPECT.phone).length;
    const good = "Hi Maria, this is Alpha Cleaning's assistant. How many bedrooms? Reply STOP to opt out.";
    const steps = await s.run("first", "Hi Maria, how many bedrooms?", "Hi Maria, this is Alpha Cleaning's assistant. How many bedrooms?", good);
    expect(steps.map((step) => step.decision)).toEqual(["refused", "refused", "executed"]);
    expect(steps[1].why).toMatch(/Reply STOP/);
    expect(s.textsTo(PROSPECT.phone).slice(before)).toEqual([good]);
  });

  it("still sends what a person approved word for word, after the conversation moved on", async () => {
    const s = await inquiry();
    await s.t.run((ctx) => ctx.db.patch(s.opportunityId, { firstResponseAt: undefined }));
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: "sales.reply_and_quote", level: "propose" });
    const body = "Hi Maria, this is Alpha Cleaning's assistant. How many bedrooms? Reply STOP to opt out.";
    const [step] = await s.run("approved", body);
    expect(step.decision).toBe("proposed");
    // Someone answered meanwhile: by now this reads as a second introduction, but the person has seen the words.
    await s.t.run((ctx) => ctx.db.patch(s.opportunityId, { firstResponseAt: Date.now(), lastOutboundAt: Date.now() }));
    const decided = await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: step.approvalId!, decision: "approved" });
    await flush(s.t);
    expect(decided.carriedOut).toMatchObject({ ok: true });
    expect(s.textsTo(PROSPECT.phone).at(-1)).toBe(body);
  });
});

describe("Care", () => {
  beforeEach(() => {
    undo = dispatchTestEnv();
  });

  it("introduces itself once, continues the thread, and says who it is again only after a quiet spell", async () => {
    const s = await careSetup();
    await sendAs(s, "Alpha Home Care");
    await s.visit(TUESDAY_10, { accepted: true });
    await s.visit(WEDNESDAY_10);
    await s.text("Who is assigned to my cleaning?");
    await s.text("1");
    expect(s.replies()).toEqual([expect.stringMatching(/^Hi \w+, this is Alpha Home Care's assistant\. Which visit/), expect.stringMatching(/^Lena is confirmed for Tue, Mar 2/)]);
    // A new request in the same conversation is not a new first contact; a week later it is.
    await s.text("What time is my cleaning on Wednesday?");
    expect(s.replies().at(-1)).not.toMatch(/assistant|^Hi/);
    vi.setSystemTime(Date.now() + 7 * DAY);
    await s.text("When is my next cleaning?");
    expect(s.replies().at(-1)).toMatch(/^Hi \w+, this is Alpha Home Care's assistant\./);
  });

  it("reads texts sent in pieces as one message, and offers two real times on different days", async () => {
    vi.stubEnv("REPLY_PAUSE_MS", "6000");
    const s = await careSetup();
    await s.policy(24);
    await s.visit(WEDNESDAY_10);
    for (const piece of ["hey", "can we move wednesday's cleaning? something came up"]) {
      await s.text(piece);
      vi.advanceTimersByTime(1_000);
    }
    expect(s.replies()).toEqual([]);
    vi.advanceTimersByTime(10_000);
    await flush(s.t);
    vi.advanceTimersByTime(2_000);
    await flush(s.t);
    // Too long for one text, so the question goes as a second.
    expect(s.replies()).toHaveLength(2);
    expect([s.replies().join(" ")]).toEqual([expect.stringMatching(/assistant\. No problem! For your Wed, Mar 3 at 10:00 AM visit I've got (\w+), .+ [AP]M or (?!\1)\w+, .+ [AP]M open\. Either work, or is another day better\?$/)]);
    expect(await s.requests()).toHaveLength(1);
  });

  it("writes under the name the Owner gave the assistant, and still answers honestly", async () => {
    const s = await careSetup();
    await expect(s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, assistantName: "Sales" })).rejects.toThrow(/one first name/);
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, assistantName: "Jess" });
    await s.visit(TUESDAY_10, { accepted: true });
    await s.text("Who is assigned to my cleaning?");
    expect(s.replies()[0]).toMatch(/^Hi \w+, this is Jess, Alpha Cleaning's assistant\./);
    await s.text("Is this a bot?");
    expect(s.replies().at(-1)).toMatch(/^Yes, this is Alpha Cleaning's automated assistant\./);
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, assistantName: "" });
    expect(await s.t.run(async (ctx) => (await ctx.db.query("complianceProfiles").first())?.messaging.assistantName ?? null)).toBeNull();
  });

  it("doesn't send the second half of a reply when the client writes again first, and tells nobody it failed", async () => {
    vi.stubEnv("REPLY_PAUSE_MS", "1000");
    const s = await careSetup();
    await s.policy(24);
    await s.visit(WEDNESDAY_10);
    await s.text("can we move wednesday's cleaning? something came up");
    for (let i = 0; i < 40 && s.replies().length === 0; i += 1) {
      vi.advanceTimersByTime(100);
      await s.t.finishInProgressScheduledFunctions();
    }
    expect(s.replies()).toEqual([expect.stringMatching(/open\.$/)]);
    vi.advanceTimersByTime(50);
    await s.text("Friday morning is best");
    vi.advanceTimersByTime(1_100);
    await s.t.finishInProgressScheduledFunctions();
    const halves = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.continues));
    expect(halves).toMatchObject([{ status: "not_sent", refusal: "overtaken" }]);
    expect((await s.t.run((ctx) => ctx.db.query("careSteps").collect())).filter((step) => step.status === "failed")).toEqual([]);
  });

  it("says sorry nobody came, not that a visit wasn't right, and doesn't take \"I forgot\" for a complaint", async () => {
    const s = await careSetup();
    await s.text("your cleaner never came. I was home the whole time");
    expect(s.replies().join(" ")).toMatch(/I'm so sorry, that's not ok\. I've asked the team what happened, and I'll update you by/);
    expect((await s.requests())[0]).toMatchObject({ category: "complaint" });
    const other = await careSetup();
    const before = other.replies().length;
    await other.text("omg I'm so sorry, I completely forgot and was at the dentist");
    expect((await other.requests())[0].category).not.toBe("complaint");
    expect(other.replies().slice(before).join(" ")).not.toMatch(/sorry it wasn't right|not ok/);
  });

  it("answers a question about automation plainly and passes it to a person", async () => {
    const s = await careSetup();
    await s.text("Is this a bot?");
    expect(s.replies()).toEqual(["Yes, this is Alpha Cleaning's automated assistant. I've passed your message to the team, and a person will get back to you."]);
    const [request] = await s.requests();
    expect(request.status).toBe("waiting_owner");
  });

  it("refuses a role introduction in the runtime, then sends the corrected reply once", async () => {
    const s = await careSetup();
    await s.visit(TUESDAY_10);
    await s.visit(WEDNESDAY_10);
    await s.text("Who is assigned to my cleaning?");
    const [request] = await s.requests();
    await s.allow("care.answer_question");
    const before = s.replies().length;
    const send = (body: string) => ({ toolCalls: [{ name: "answer_client", input: { requestId: request._id, body } }] });
    const steps = await runAgent(s.t, s.companyId, "customer-care", `careRequests:${request._id}`, [send("Hi, I'm your Customer Care representative. No cleaner has accepted yet."), send("No cleaner has accepted either visit yet."), { text: "Done." }], "care-role");
    expect(steps.map((step) => step.decision), JSON.stringify(steps.map((step) => step.why))).toEqual(["refused", "executed"]);
    expect(s.replies().slice(before)).toEqual(["No cleaner has accepted either visit yet."]);
  });
});

describe("Recruiter's invitation in the runtime", () => {
  beforeEach(() => {
    undo = recruiterTestEnv();
  });

  it("goes by email and text together, each with its own disclosure, once", async () => {
    const s = await recruiterSetup();
    await s.receive(indeedApplication());
    const [row] = await s.applications();
    const application = await s.t.run(async (ctx) => (await ctx.db.get(row.applicationId))!);
    await s.t.run(async (ctx) => {
      await ctx.db.patch(application.applicantId, { smsConsent: { at: Date.now(), wording: "I agree to receive texts.", phone: "15125550142" } });
      await recordTextConsent(ctx, (await ctx.db.get(application.applicantId))!, true, SYSTEM);
    });
    const invite = (body: string, text: string) => ({ toolCalls: [{ name: "send_application_invitation", input: { applicationId: row.applicationId, by: "email_and_text", subject: "Your House Cleaner application", body, text } }] });
    const email = "Hi Maria,\n\nThanks for applying. Please finish the application here:\n{link}";
    const text = "Alpha Cleaning: thanks for applying! Finish here: {link} Reply STOP to opt out.";
    const steps = await runAgent(s.t, s.companyId, "recruiter", `applications:${row.applicationId}`, [invite("Hi Maria, I'm the recruiter at Alpha Cleaning. Apply here: {link}", text), invite(email, "Hi Maria, apply here: {link}"), invite(email, text), { text: "Waiting." }], "invite");
    expect(steps.map((step) => step.decision), JSON.stringify(steps.map((step) => step.why))).toEqual(["refused", "refused", "proposed"]);
    const approval = (await s.approvals()).find((item) => item.action === "recruiter.send_invitation")!;
    await s.decide(approval._id);
    for (let i = 0; i < 5; i += 1) await flushRecruiter(s.t);
    const sent = emailsTo("maria.lopez@example.test");
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/^Hi Maria,\n\nThanks for applying/);
    expect(sent[0].text.match(/hiring assistant, an automated system/g)).toHaveLength(1);
    expect(mockOutbox.map((message) => message.body)).toEqual([expect.stringMatching(/^Alpha Cleaning: thanks for applying! Finish here: http\S+ Reply STOP to opt out\.$/)]);
  });
});

