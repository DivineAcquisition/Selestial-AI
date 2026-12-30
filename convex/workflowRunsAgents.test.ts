/**
 * @vitest-environment edge-runtime
 *
 * The other agents' parts of a company's own workflows, through the real functions: Care, Quality, Retention and
 * Marketing steps, and what a run does when something it relies on changes or fails on the way: a permission switched
 * off, credits used up, and a message nobody knows the fate of. Email, texting and AI are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, CUSTOMER_PHONE, HOUR, TUESDAY_10, WEDNESDAY_10 } from "../tests/careHarness";
import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import type { T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { studio } from "../tests/workflowHarness";
import { api, internal } from "./_generated/api";
import { mockOutbox } from "./lib/messaging/provider";
import { raiseSignal } from "./lib/retention/signals";
import { templateOf } from "./lib/workflows/custom/templates";
import type { Definition } from "./lib/workflows/custom/types";
import { mockWriter } from "./lib/workflows/messageWriter";

const MINUTE = 60_000;

const template = (key: string): Definition => {
  const row = templateOf(key);
  if (row?.status !== "ready") throw new Error(`${key} isn't ready`);
  return row.definition;
};

/** Moves to a moment, letting everything due on the way run in order. */
const until = async (t: T, at: number) => {
  while (Date.now() < at) {
    vi.advanceTimersByTime(Math.min(HOUR, at - Date.now()));
    await flush(t);
  }
  await flush(t);
};

async function setup() {
  const s = await careSetup();
  const w = studio(s);
  await w.enable();
  const tasks = () => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.companyId === s.companyId && row.status !== "done"));
  const texts = () => mockOutbox.filter((row) => row.to.endsWith(CUSTOMER_PHONE.replace(/\D/g, ""))).map((row) => row.body);
  /** Every step's last word, for a readable failure. */
  const told = async () => {
    const [run] = await w.runs();
    return run ? (await w.story(run.id)).join("\n") : "no run";
  };
  return { ...s, w, tasks, texts, told };
}

describe("Own workflows: Care, Quality, Retention and Marketing", { timeout: 30_000 }, () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => {
    undo();
    delete process.env.CARE_MODEL;
    mockWriter.answer = null as never;
  });

  it("a complaint goes to Quality once, Care stays the only one writing to the client, and a person hears after a day", async () => {
    const s = await setup();
    await s.w.live("Recover a negative experience", template("recover_experience"));
    await s.completed({ scope: "A full clean." });
    await s.text("The kitchen counters weren't wiped at all", undefined, "evt-same");
    await s.text("The kitchen counters weren't wiped at all", undefined, "evt-same");
    const runs = await s.w.runs();
    expect(runs).toHaveLength(1);
    const handed = async () => (await s.tasks()).filter((row) => row.title.includes("from your workflow"));
    expect(await handed()).toHaveLength(1);
    // The workflow itself wrote nothing to the client: what they got is Care's own acknowledgment.
    expect(await s.w.messages()).toHaveLength(0);
    await until(s.t, Date.now() + 24 * HOUR + MINUTE);
    expect((await s.tasks()).filter((row) => row.title === "This complaint is still open")).toHaveLength(1);
    expect(await handed()).toHaveLength(1);
    expect((await s.w.runs())[0].status, await s.told()).toBe("completed");
  });

  it("a request that isn't a complaint starts nothing", async () => {
    const s = await setup();
    await s.w.live("Recover a negative experience", template("recover_experience"));
    await s.visit(WEDNESDAY_10, { accepted: true });
    await s.text("What time is my cleaning tomorrow?");
    expect(await s.w.runs()).toHaveLength(0);
  });

  it("reminds a client the day before, once, with the visit's own time", async () => {
    const s = await setup();
    await s.allow("care.send_update");
    await s.w.live("Remind a customer of a visit", template("remind_visit"));
    await s.visit(WEDNESDAY_10);
    await until(s.t, WEDNESDAY_10 - 26 * HOUR);
    expect(await s.w.messages()).toHaveLength(0);
    await until(s.t, WEDNESDAY_10);
    const sent = await s.w.messages();
    expect(sent, await s.told()).toHaveLength(1);
    expect(sent[0].body).toBe("Hi Dana, it's Alpha Cleaning. Still good for your standard visit Wed, Mar 3, arriving at 10:00 AM? Will someone be home, or is there another way for us to get in? Reply STOP to opt out.");
    expect(s.texts().filter((body) => body.includes("Still good for"))).toHaveLength(1);
  });

  it("asks how the crew gets in the way that fits: a plan's client, or a building's contact", async () => {
    const s = await setup();
    await s.allow("care.send_update");
    await s.w.live("Remind a customer of a visit", template("remind_visit"));
    const home = await s.visit(WEDNESDAY_10);
    await s.t.run((ctx) => ctx.db.patch(home, { arrivalWindowMinutes: 60 }));
    const { jobs } = await s.weeklyPlan([WEDNESDAY_10 + 24 * HOUR]);
    await until(s.t, WEDNESDAY_10 + 23 * HOUR);
    const said = new Map((await s.w.messages()).map((row) => [row.jobId, row.body]));
    expect(said.get(home)).toContain("arriving between 10:00 AM and 11:00 AM? Will someone be home");
    expect(said.get(jobs[0])).toMatch(/Same plan for getting in as last time\?$/);
  });

  it.each([true, false])("with reminders at each step, gives a heads-up, checks the day before, and asks once more only without an answer (answered: %s)", async (answers) => {
    const s = await setup();
    await s.allow("care.send_update");
    await s.w.live("Remind a customer at each step", template("visit_reminders"));
    const at = WEDNESDAY_10 + 5 * 24 * HOUR;
    await s.visit(at);
    await until(s.t, at - 16 * HOUR);
    const bodies = async () => (await s.w.messages()).map((row) => row.body);
    expect(await bodies(), await s.told()).toEqual([expect.stringMatching(/A heads up that your .+ visit is Mon, Mar 8, arriving at 10:00 AM/), expect.stringMatching(/Still good for your/)]);
    if (answers) await s.text("Yes, someone will be home");
    await until(s.t, at);
    expect(await bodies()).toHaveLength(answers ? 2 : 3);
    if (!answers) expect((await bodies())[2]).toMatch(/^Morning Dana! It's Alpha Cleaning, making sure today still works/);
  }, 60_000);

  it("a visit that moves is reminded at its new time, and a cancelled one never", async () => {
    const s = await setup();
    await s.allow("care.send_update");
    await s.w.live("Remind a customer of a visit", template("remind_visit"));
    const moved = await s.visit(WEDNESDAY_10);
    const cancelled = await s.visit(WEDNESDAY_10 + 3 * HOUR);
    await s.t.run((ctx) => ctx.db.patch(moved, { startsAt: WEDNESDAY_10 + 24 * HOUR, endsAt: WEDNESDAY_10 + 26 * HOUR }));
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: cancelled, reason: "The client asked." } as never);
    await until(s.t, WEDNESDAY_10 - HOUR);
    const early = (await s.w.messages()).filter((row) => row.jobId === moved);
    await until(s.t, WEDNESDAY_10 + 22 * HOUR);
    const sent = await s.w.messages();
    expect(early).toHaveLength(0);
    expect(sent.map((row) => row.jobId)).toEqual([moved]);
    expect(sent[0].body).toMatch(/Thu, Mar 4, arriving at 10:00 AM/);
    expect((await s.w.runs()).map((row) => row.status).sort()).toEqual(["completed", "stopped"]);
    expect((await s.w.runs({ status: "stopped" }))[0].words).toBe("The visit was cancelled");
  });

  it("tells a person when nobody has checked in 20 minutes after the start", async () => {
    const s = await setup();
    await s.w.live("Check cleaner arrival", template("check_arrival"));
    await s.visit(TUESDAY_10, { accepted: true });
    await until(s.t, TUESDAY_10 + 15 * MINUTE);
    expect((await s.tasks()).filter((row) => row.title === "Nobody has checked in")).toHaveLength(0);
    await until(s.t, TUESDAY_10 + 25 * MINUTE);
    expect((await s.tasks()).filter((row) => row.title === "Nobody has checked in"), await s.told()).toHaveLength(1);
  });

  it("asks Marketing for a campaign to review: an agent that can't take work leaves it with a person, and nothing is spent", async () => {
    const s = await setup();
    const quiet: Definition = {
      ...template("reengage"),
      steps: [
        { id: "ask", kind: "action", action: "team.ask_agent", title: "Ask Marketing", inputs: { agent: "marketing", note: "Prepare one campaign for quiet clients in this area, for me to review. Don't start it." }, control: "automatic", onFailure: "person", next: "done" },
        template("reengage").steps.find((step) => step.id === "done")!,
      ],
      start: "ask",
    };
    await s.w.live("Fill quiet weeks", quiet);
    await signal(s);
    const [run] = await s.w.runs();
    expect(run, "a run").toBeTruthy();
    expect(run.status, await s.told()).toBe("completed");
    expect((await s.tasks()).filter((row) => row.title.startsWith("Marketing can't take this now"))).toHaveLength(1);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => /ad_|spend|launched/.test(row.type)))).toEqual([]);
  });

  it("checks in with a client who may leave, once, and stops the moment they answer", async () => {
    const s = await setup();
    await s.allow("retention.request_feedback");
    await s.w.live("Re-engage inactive customers", template("reengage"));
    vi.setSystemTime(TUESDAY_10);
    await signal(s);
    await signal(s);
    const sent = await s.w.messages();
    expect(sent, await s.told()).toHaveLength(1);
    expect(sent[0].body).toMatch(/wanted to check in/);
    expect(sent[0].body).not.toMatch(/\$|%|discount|credit|free/i);
    await until(s.t, Date.now() + 10 * MINUTE);
    await s.text("Thanks! We were just travelling.");
    const [run] = await s.w.runs();
    expect(run, await s.told()).toMatchObject({ status: "stopped", words: "They replied" });
    await until(s.t, Date.now() + 8 * 24 * HOUR);
    expect(await s.w.messages()).toHaveLength(1);
    expect((await s.tasks()).filter((row) => row.title === "Call this client")).toHaveLength(0);
  });

  // ── What changes or fails on the way ──

  /** Retention notices something about this client, as its own reading of the records records it. */
  async function signal(s: Awaited<ReturnType<typeof setup>>) {
    await s.t.run(async (ctx) => {
      await raiseSignal(ctx as never, { companyId: s.companyId, kind: "plan_missing_visit", key: "test:quiet", basis: "fact", customerId: s.place.customerId, segment: "residential_recurring", what: "Their weekly plan has no visit booked.", source: { table: "customers", id: s.place.customerId, label: "Dana" }, occurredAt: Date.now(), suggestedAction: "Check in." });
    });
    await flush(s.t);
  }

  it("a permission switched off after it started stops the message, says who can fix it, and goes on when it is back", async () => {
    const s = await setup();
    await s.allow("care.send_update");
    await s.w.live("Remind a customer of a visit", template("remind_visit"));
    await s.visit(WEDNESDAY_10);
    await until(s.t, WEDNESDAY_10 - 30 * HOUR);
    await s.allow("care.send_update", "off");
    await until(s.t, WEDNESDAY_10 - 14 * HOUR);
    expect(await s.w.messages()).toHaveLength(0);
    const [run] = await s.w.runs();
    expect(run.status, await s.told()).toBe("needs_person");
    expect(await s.told()).toMatch(/Care isn't allowed to do this\. Agent Controls has it off/);
    expect((await s.w.attention()).map((row) => row.kind)).toContain("decision");
    await s.allow("care.send_update");
    await s.as.mutation(api.workflowStudio.decide, { companyId: s.companyId, runId: run.id, choice: "retry" });
    await flush(s.t);
    expect(await s.w.messages()).toHaveLength(1);
  });

  it("made stricter after it started, it asks a person instead of sending", async () => {
    const s = await setup();
    await s.allow("care.send_update");
    await s.w.live("Remind a customer of a visit", template("remind_visit"));
    await s.visit(WEDNESDAY_10);
    await until(s.t, WEDNESDAY_10 - 30 * HOUR);
    await s.allow("care.send_update", "propose");
    await until(s.t, WEDNESDAY_10 - 14 * HOUR);
    expect(await s.w.messages()).toHaveLength(0);
    expect((await s.w.runs())[0].words).toMatch(/Waiting for your approval/);
  });

  it("never sends again when nobody knows whether the first one went", async () => {
    const s = await setup();
    await s.allow("care.send_update");
    // This number's carrier takes the text and never answers.
    await s.as.mutation(api.customers.update, { companyId: s.companyId, customerId: s.place.customerId, phone: "+15550100003" });
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
    await s.w.live("Remind a customer of a visit", template("remind_visit"));
    await s.visit(WEDNESDAY_10);
    await until(s.t, WEDNESDAY_10 - 17 * HOUR);
    // The sweep that finds a send nobody heard back from.
    vi.setSystemTime(Date.now() + 30 * MINUTE);
    await s.t.mutation(internal.messaging.sweepStuck, {});
    await flush(s.t);
    await until(s.t, WEDNESDAY_10);
    expect(mockOutbox.filter((row) => row.to.endsWith("5550100003"))).toHaveLength(1);
    const [run] = await s.w.runs();
    expect(run.status, await s.told()).toBe("needs_person");
    expect(await s.told()).toMatch(/It isn't known whether this message went\. It was not sent again/);
  });

  it("with no credits left, the message goes in the owner's own words and says AI's line is missing", async () => {
    const s = await setup();
    await s.allow("care.send_update");
    process.env.CARE_MODEL = "mock";
    mockWriter.answer = () => "We look forward to seeing you.";
    const personal = { mode: "personalize" as const, subject: "Your visit", body: "Hi {first_name}, {company} is coming {visit_day} at {visit_time}. {personal_line}", instructions: "One friendly sentence." };
    const base = template("remind_visit");
    await s.w.live("Remind a customer of a visit", { ...base, steps: base.steps.map((step) => (step.id === "remind" ? { ...step, message: personal } : step)) } as Definition);
    billing.seed(s.companyId, { plan: "expand", grant: 0 });
    await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
    await s.visit(WEDNESDAY_10);
    await until(s.t, WEDNESDAY_10);
    const sent = await s.w.messages();
    expect(sent, await s.told()).toHaveLength(1);
    expect(sent[0].body).not.toContain("We look forward");
    expect(await s.told()).toMatch(/It goes without the personal line/);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.state === "completed"))).toHaveLength(0);
  });
});
