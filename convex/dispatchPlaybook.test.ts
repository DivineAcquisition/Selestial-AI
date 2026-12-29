/**
 * @vitest-environment edge-runtime
 *
 * The Residential playbook: nothing changes until an Owner applies it, only visits at homes follow it, and each step
 * asks a cleaner once, about their own visit, only while it is still worth asking. The visit is 10:00 AM to noon.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { company, dispatchJob, HOUR, JOB_END, JOB_START, NOW, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { visitState } from "./lib/clientCare/context";
import { issueLink } from "./lib/dispatch/links";
import { RESIDENTIAL_PRESET } from "./lib/dispatch/residential";
import { mockOutbox, resetMockProvider } from "./lib/messaging/provider";

// The first test loads the whole backend, which can take longer than the default five seconds on a cold machine.
vi.setConfig({ testTimeout: 30_000 });

const MINUTE = 60_000;
type S = Awaited<ReturnType<typeof setup>>;
const at = (clock: string) => {
  const [hours, minutes] = clock.split(":").map(Number);
  return JOB_START + ((hours! - 10) * 60 + minutes!) * MINUTE;
};
const PRESET = { settings: RESIDENTIAL_PRESET.settings, policy: RESIDENTIAL_PRESET.policy };
const apply = (s: S, change: Partial<typeof PRESET.policy> = {}, expectedRevision: number | null = null) => s.as.mutation(api.dispatchPlaybook.apply, { companyId: s.companyId, settings: PRESET.settings, policy: { ...PRESET.policy, ...change }, expectedRevision });
const heard = (phone: string) => mockOutbox.filter((row) => row.to === phone && row.result === "accepted").map((row) => row.body);
const kinds = (bodies: string[]) =>
  bodies.map((body) => (/still good for/.test(body) ? "reconfirm" : / reminder: /.test(body) ? "reminder" : /on your way to/.test(body) ? "departure" : /check-in for your/.test(body) ? "missing" : /you're confirmed/.test(body) ? "confirmed" : /job offer|cover needed/.test(body) ? "offer" : /checklist/.test(body) ? "checklist" : "other"));
const watch = async (s: S, jobId: Id<"jobs">, when: number) => {
  vi.setSystemTime(when);
  await s.t.mutation(internal.dispatchOps.watch, { jobId });
  await flush(s.t);
};
const row = (s: S, id: Id<"assignments">) => s.t.run(async (ctx) => (await ctx.db.get(id))!);
const texts = (s: S, purpose: string) => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.purpose === purpose));

/** Lena and Rosa on one visit at a home, both accepted two hours after it was booked. */
async function crew(s: S, change: Partial<typeof PRESET.policy> = {}) {
  await s.autonomous();
  await apply(s, change);
  const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "Two bedrooms", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000, requiredCrew: 2 });
  await flush(s.t);
  const jobs = {} as Record<"Lena" | "Rosa", { token: string; id: Id<"assignments"> }>;
  for (const name of ["Lena", "Rosa"] as const) {
    const answer = await s.t.mutation(api.links.acceptOffer, { token: linkFor(s.phone[name], "offer") });
    await flush(s.t);
    jobs[name] = { token: answer.jobToken!, id: (await s.job(jobId)).assignments.find((one) => one.cleanerId === s.cleaners[name] && one.status === "accepted")!._id };
  }
  return { jobId, ...jobs };
}

describe("The Residential playbook", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetMockProvider();
  });
  afterEach(() => undo());

  it("leaves a company alone until an Owner applies it, and another company alone after", async () => {
    const s = await setup();
    const a = await accepted(s);
    for (const clock of ["-14:00", "8:00", "9:30", "9:45"]) await watch(s, a.jobId, at(clock));
    expect(kinds(heard(PHONES.Lena))).toEqual(["offer", "confirmed", "reminder"]);
    expect((await row(s, a.assignmentId)).departureFlaggedAt).toBeUndefined();
    const seen = await s.as.query(api.dispatchPlaybook.view, { companyId: s.companyId });
    expect(seen).toMatchObject({ applied: null, saved: null, rules: { settings: { offerWindowMinutes: 120, travelBufferMinutes: 30 }, policy: { reconfirmLeadMinutes: 0, departureLeadMinutes: 0, ranking: "familiar", driveTime: false } } });

    const other = await company(s.t, "owner-b", "Beta Cleaning");
    await apply(s);
    expect((await other.as.query(api.dispatchPlaybook.view, { companyId: other.companyId })).applied).toBeNull();
    expect(await refusal(other.as.query(api.dispatchPlaybook.view, { companyId: s.companyId }))).toBeTruthy();
    expect(await refusal(other.as.mutation(api.dispatchPlaybook.apply, { companyId: s.companyId, ...PRESET, expectedRevision: 1 }))).toBeTruthy();
  });

  it("asks each cleaner the day before, reminds them, asks if they left, and tells the office, each once", async () => {
    const s = await setup();
    const c = await crew(s);
    const day = JOB_START - 24 * HOUR;
    await watch(s, c.jobId, day - 5 * MINUTE);
    expect(await texts(s, "reconfirm")).toHaveLength(0);
    await watch(s, c.jobId, day + MINUTE);
    await watch(s, c.jobId, day + 6 * MINUTE);
    expect((await texts(s, "reconfirm")).map((m) => m.status)).toEqual(["delivered", "delivered"]);

    // Lena answers on her page; Rosa doesn't, and a person is told four hours later. Both keep the visit.
    vi.setSystemTime(day + 20 * MINUTE);
    expect((await s.t.query(api.links.job, { token: c.Lena.token })).detail!.before).toMatchObject({ canReconfirm: true, canSayOnTheWay: false });
    expect(await s.t.mutation(api.links.confirmAttendanceJob, { token: c.Lena.token })).toMatchObject({ status: "confirmed" });
    expect(await s.t.mutation(api.links.confirmAttendanceJob, { token: c.Lena.token })).toMatchObject({ status: "already_confirmed" });
    await watch(s, c.jobId, day + 5 * HOUR);
    const open = await s.tasks("needs_decision");
    expect(open.map((task) => task.title)).toEqual(["Not reconfirmed: Rosa"]);
    expect((await row(s, c.Rosa.id)).status).toBe("accepted");
    expect((await row(s, c.Lena.id)).reconfirmed).toMatchObject({ via: "link" });
    expect((await row(s, c.Lena.id)).respondedAt).toBeLessThan((await row(s, c.Lena.id)).reconfirmed!.at);

    await watch(s, c.jobId, at("8:00"));
    await watch(s, c.jobId, at("9:20"));
    // Lena leaves before she is asked, so only Rosa is.
    await s.t.mutation(api.links.onMyWayJob, { token: c.Lena.token, etaMinutes: 20 });
    await watch(s, c.jobId, at("9:30"));
    await watch(s, c.jobId, at("9:35"));
    expect((await texts(s, "departure_check")).map((m) => m.cleanerId)).toEqual([s.cleaners.Rosa]);
    await watch(s, c.jobId, at("9:45"));
    await watch(s, c.jobId, at("9:50"));
    expect((await row(s, c.Lena.id)).departureFlaggedAt).toBeUndefined();
    expect((await row(s, c.Rosa.id)).departureFlaggedAt).toBe(at("9:45"));
    expect(await texts(s, "departure_check")).toHaveLength(1);
    expect((await row(s, c.Rosa.id)).contact).toBeUndefined();
    const live = (await s.as.query(api.fieldOps.day, { companyId: s.companyId, from: JOB_START - HOUR, to: JOB_END })).visits.find((one) => one.jobId === c.jobId)!;
    expect(live.field.attention.map((entry) => entry.code)).toEqual(["departure"]);
    expect(live.crew.map((one) => [one.name, one.departed !== null, one.departureFlaggedAt !== null])).toEqual([["Lena", true, false], ["Rosa", false, true]]);

    expect(kinds(heard(PHONES.Lena))).toEqual(["offer", "confirmed", "reconfirm", "reminder"]);
    expect(kinds(heard(PHONES.Rosa))).toEqual(["offer", "confirmed", "reconfirm", "reminder", "departure"]);

    // Lena arrives. Hers stop; Rosa's go on, on the preset's 10, 15 and 30 minutes, and nothing says Rosa is a no-show.
    vi.setSystemTime(at("9:58"));
    await s.t.mutation(api.links.checkInJob, { token: c.Lena.token });
    await watch(s, c.jobId, at("10:10"));
    expect(kinds(heard(PHONES.Rosa)).at(-1)).toBe("missing");
    expect(kinds(heard(PHONES.Lena))).not.toContain("missing");
    await watch(s, c.jobId, at("10:15"));
    const contact = (await row(s, c.Rosa.id)).contact!;
    expect([contact.stage, Math.floor(contact.contactedAt! / MINUTE), Math.floor(contact.alertedAt! / MINUTE)]).toEqual(["operator_alerted", at("10:10") / MINUTE, at("10:15") / MINUTE]);
    await watch(s, c.jobId, at("10:30"));
    expect((await row(s, c.Rosa.id)).contact?.stage).toBe("no_show_suspected");
    expect((await row(s, c.Rosa.id)).status).toBe("accepted");
  });

  it("gives someone who takes the visit late its confirmation, never the reminders they missed", async () => {
    const s = await setup(["Lena"]);
    await s.autonomous();
    await apply(s);
    vi.setSystemTime(at("8:40"));
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await s.t.run(async (ctx) => {
      await ctx.db.insert("checklistItems", { companyId: s.companyId, jobId, order: 0, label: "Kitchen", requiresPhoto: false, state: "pending" });
    });
    await flush(s.t);
    const answer = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush(s.t);
    for (const clock of ["8:45", "9:00", "9:20"]) await watch(s, jobId, at(clock));
    expect(kinds(heard(PHONES.Lena))).toEqual(["offer", "confirmed"]);
    // What is still ahead is still asked.
    await watch(s, jobId, at("9:30"));
    expect(kinds(heard(PHONES.Lena))).toEqual(["offer", "confirmed", "departure"]);
    expect(answer.jobToken).toBeTruthy();
  });

  it("asks nothing that was already due when the Owner turned it on, and sends the usual reminder once", async () => {
    const s = await setup();
    const a = await accepted(s);
    vi.setSystemTime(at("9:40"));
    await watch(s, a.jobId, at("9:40"));
    await apply(s);
    await watch(s, a.jobId, at("9:41"));
    await watch(s, a.jobId, at("9:50"));
    expect(kinds(heard(PHONES.Lena))).toEqual(["offer", "confirmed", "reminder"]);
    expect((await row(s, a.assignmentId)).departureFlaggedAt).toBeUndefined();
  });

  it("waits for approval when texts are on Ask me first, and withdraws the question once it is answered", async () => {
    const s = await setup();
    const c = await crew(s);
    await s.allow("dispatch.send_reminder", "propose");
    await watch(s, c.jobId, JOB_START - 24 * HOUR + MINUTE);
    const asked = async () => (await s.t.run(async (ctx) => ctx.db.query("approvals").collect())).filter((one) => one.proposal?.kind === "ask_cleaner");
    expect((await asked()).map((one) => one.status)).toEqual(["pending", "pending"]);
    expect((await asked())[0].authorizes).toContain("[their job link]");
    expect(await texts(s, "reconfirm")).toHaveLength(0);
    await s.t.mutation(api.links.confirmAttendanceJob, { token: c.Lena.token });
    expect((await asked()).map((one) => one.status).sort()).toEqual(["expired", "pending"]);
    // Approved after the visit started, nothing goes.
    vi.setSystemTime(JOB_START + MINUTE);
    const late = (await asked()).find((one) => one.status === "pending")!;
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: late._id, decision: "approved" } as never).catch(() => null);
    await flush(s.t);
    expect(await texts(s, "reconfirm")).toHaveLength(0);
  });

  it("keeps the Owner's words, with the company first and the link last, and refuses what a text can't carry", async () => {
    const s = await setup();
    await s.autonomous();
    expect(await refusal(apply(s, { texts: { reminder: "See you at {when}, details at www.example.com" } }))).toContain("Leave web addresses out");
    expect(await refusal(apply(s, { texts: { reminder: "Hi {customer_phone}, see you soon" } }))).toContain("isn't something a text can fill in");
    expect(await refusal(apply(s, { reconfirmLeadMinutes: 60 }))).toContain("goes out earlier than the reminder");
    expect(await refusal(apply(s, { weights: { proximity: 50, rating: 25, workload: 25, reliability: 20 } }))).toContain("add up to 100");
    const c = await crew(s, { texts: { reminder: "Hi {first_name}, {service} at {time} today." } });
    await watch(s, c.jobId, at("8:00"));
    const body = heard(PHONES.Lena).at(-1)!;
    expect(body).toMatch(/^Alpha Cleaning reminder: Hi Lena, standard at 10:00 AM today\. https:\/\//);
  });

  it("previews without sending, says who else messages, and never applies a stale screen", async () => {
    const s = await setup();
    const a = await accepted(s);
    const before = await s.t.run(async (ctx) => ({ messages: (await ctx.db.query("messages").collect()).length, events: (await ctx.db.query("events").collect()).length, company: await ctx.db.get(s.companyId) }));
    const shown = await s.as.query(api.dispatchPlaybook.preview, { companyId: s.companyId, ...PRESET, asOf: Date.now() });
    if (!shown.ok) throw new Error(shown.problem);
    expect(shown.counts).toEqual({ now: { usual: 4, most: 5 }, then: { usual: 6, most: 7 } });
    expect(shown.examples.map((one) => one.key)).toEqual(["plan", "eta", "replaced"]);
    expect(shown.texts.every((one) => one.body.startsWith("Alpha Cleaning") && one.body.endsWith("[their own link]"))).toBe(true);
    expect(JSON.stringify(shown)).not.toContain("/c/job/");
    expect(shown.travel).toMatchObject({ visitsAtHomes: 1, unmapped: 1 });
    const after = await s.t.run(async (ctx) => ({ messages: (await ctx.db.query("messages").collect()).length, events: (await ctx.db.query("events").collect()).length, company: await ctx.db.get(s.companyId) }));
    expect(after).toEqual(before);
    expect(a.jobId).toBeTruthy();
    expect(await s.as.query(api.dispatchPlaybook.preview, { companyId: s.companyId, settings: PRESET.settings, policy: { ...PRESET.policy, alertAfterMinutes: 5 }, asOf: Date.now() })).toMatchObject({ ok: false, problem: expect.stringContaining("The steps run in order") });

    expect(await apply(s)).toEqual({ revision: 1 });
    expect(await refusal(apply(s))).toContain("Someone else changed this playbook");
    expect(await apply(s, { reminderLeadMinutes: 90 }, 1)).toEqual({ revision: 2 });
    const own = (await s.t.run(async (ctx) => ctx.db.get(s.companyId)))!;
    expect(own.dispatchPolicy).toEqual(before.company!.dispatchPolicy);
    expect(own.dispatch).toEqual(before.company!.dispatch);

    // Off, homes are back on the company's own rules, and what was set is kept to turn on again.
    await s.as.mutation(api.dispatchPlaybook.turnOff, { companyId: s.companyId, expectedRevision: 2 });
    const off = await s.as.query(api.dispatchPlaybook.view, { companyId: s.companyId });
    expect(off).toMatchObject({ applied: { on: false, revision: 3 }, rules: { policy: { reconfirmLeadMinutes: 0, reminderLeadMinutes: 120 } }, saved: { policy: { reminderLeadMinutes: 90 } } });
    const history = await s.t.run(async (ctx) => ctx.db.query("playbookVersions").collect());
    expect(history.map((one) => one.agent)).toEqual(["dispatch", "dispatch", "dispatch"]);
  });

  it("follows homes only: an office visit keeps the company's own rules", async () => {
    const s = await setup();
    await s.autonomous();
    await apply(s);
    await s.t.run(async (ctx) => {
      for (const property of await ctx.db.query("properties").collect()) await ctx.db.patch(property._id, { kind: "office" });
    });
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    const offer = (await s.job(jobId)).assignments[0];
    expect(offer.respondBy - offer.offeredAt).toBe(120 * MINUTE);
    await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush(s.t);
    await watch(s, jobId, JOB_START - 24 * HOUR + MINUTE);
    await watch(s, jobId, at("9:45"));
    expect(kinds(heard(PHONES.Lena))).toEqual(["offer", "confirmed", "reminder"]);
  });

  it("gives an offer its fifteen minutes from when it went, and moves on the moment they are over", async () => {
    const s = await setup();
    await s.autonomous();
    await apply(s);
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    const first = (await s.job(jobId)).assignments[0];
    expect(first.respondBy - first.offeredAt).toBe(15 * MINUTE);
    vi.advanceTimersByTime(14 * MINUTE);
    await flush(s.t);
    expect((await s.job(jobId)).assignments.map((one) => one.status)).toEqual(["offered"]);
    vi.advanceTimersByTime(MINUTE + 1000);
    await flush(s.t);
    const after = (await s.job(jobId)).assignments;
    expect(after.map((one) => one.status)).toEqual(["expired", "offered"]);
  });

  it("asks each cleaner for their own photos only when the Owner chose that, and never by default", async () => {
    const s = await setup();
    const c = await crew(s);
    vi.setSystemTime(at("9:58"));
    await s.t.mutation(api.links.checkInJob, { token: c.Lena.token });
    expect((await s.t.query(api.links.job, { token: c.Lena.token })).detail!).toMatchObject({ required: { before: 0, after: 0, each: false }, beforeSubmit: [] });
    await apply(s, { afterPhotosRequired: 1, photosPerCleaner: true }, 1);
    await s.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"]));
      await ctx.db.insert("evidence", { companyId: s.companyId, jobId: c.jobId, assignmentId: c.Rosa.id, cleanerId: s.cleaners.Rosa, kind: "after", storageId, clientKey: "rosa-photo", uploadedAt: Date.now() });
    });
    // Rosa's photo counts for Rosa. Lena still adds hers.
    expect((await s.t.query(api.links.job, { token: c.Lena.token })).detail!).toMatchObject({ required: { after: 1, each: true }, beforeSubmit: ["1 more after photo needed."] });
    await apply(s, { afterPhotosRequired: 1, photosPerCleaner: false }, 2);
    expect((await s.t.query(api.links.job, { token: c.Lena.token })).detail!.beforeSubmit).toEqual([]);
  });

  it("closes everything about the visit for a cleaner who is taken off it, and tells them so", async () => {
    const s = await setup();
    const c = await crew(s);
    await watch(s, c.jobId, JOB_START - 24 * HOUR + MINUTE);
    await watch(s, c.jobId, JOB_START - 24 * HOUR + 5 * HOUR);
    expect(await s.tasks("needs_decision")).toHaveLength(2);
    await s.t.mutation(api.links.cannotAttendJob, { token: c.Rosa.token, reason: "Car broke down" });
    await flush(s.t);
    // Her place is open, which is its own decision; nothing about her answer is left.
    expect((await s.tasks("needs_decision")).map((task) => task.title)).not.toContain("Not reconfirmed: Rosa");
    expect(await refusal(s.t.mutation(api.links.onMyWayJob, { token: c.Rosa.token }))).toBeTruthy();
    const page = await s.t.query(api.links.job, { token: c.Rosa.token });
    expect(page).toMatchObject({ state: "ended", detail: null });
    const n = heard(PHONES.Rosa).length;
    for (const clock of ["8:00", "9:30", "10:10"]) await watch(s, c.jobId, at(clock));
    expect(heard(PHONES.Rosa)).toHaveLength(n);
  });

  it("keeps a waiting question from going once it is answered, and never to someone who said STOP", async () => {
    const s = await setup();
    const c = await crew(s);
    // Quiet hours hold work texts until 11 AM, so the day-before question at 10:01 waits.
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, quietHours: { start: "21:00", end: "11:00", appliesToOperational: true } });
    await watch(s, c.jobId, JOB_START - 24 * HOUR + MINUTE);
    const asked = await texts(s, "reconfirm");
    expect(asked.map((m) => m.status)).toEqual(["held", "held"]);
    await s.t.mutation(api.links.confirmAttendanceJob, { token: c.Lena.token });
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: PHONES.Rosa, body: "STOP", receivedAt: Date.now() });
    vi.setSystemTime(JOB_START - 23 * HOUR + 5 * MINUTE);
    for (const message of asked) await s.t.action(internal.messaging.deliver, { messageId: message._id });
    await flush(s.t);
    expect((await texts(s, "reconfirm")).map((m) => m.status)).toEqual(["not_sent", "not_sent"]);
    expect(kinds(heard(PHONES.Lena))).toEqual(["offer", "confirmed"]);
    expect(kinds(heard(PHONES.Rosa)).slice(0, 2)).toEqual(["offer", "confirmed"]);
    // Nobody reached Rosa, so four hours on nobody is told she didn't answer.
    await watch(s, c.jobId, JOB_START - 19 * HOUR);
    expect((await s.tasks("needs_decision")).map((task) => task.title)).not.toContain("Not reconfirmed: Rosa");
    expect((await row(s, c.Rosa.id)).status).toBe("accepted");
  });

  it("asks nothing while Dispatch is paused, and what is still worth asking once it is back", async () => {
    const s = await setup();
    const c = await crew(s);
    await s.as.mutation(api.companies.setPausedAgents, { companyId: s.companyId, agents: ["dispatch"] });
    await watch(s, c.jobId, JOB_START - 24 * HOUR + MINUTE);
    await watch(s, c.jobId, at("8:00"));
    expect(await texts(s, "reconfirm")).toHaveLength(0);
    expect((await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId: c.jobId })).hold).toBe("Dispatch is paused, so nothing goes until it's resumed.");
    await s.as.mutation(api.companies.setPausedAgents, { companyId: s.companyId, agents: [] });
    await watch(s, c.jobId, at("8:20"));
    // The reminder that was missed goes; asking about tomorrow would make no sense now.
    expect(kinds(heard(PHONES.Lena))).toEqual(["offer", "confirmed", "reminder"]);
  });

  it("keeps each occurrence of a series apart, at its own local time on both sides of the clock change", async () => {
    const s = await setup(["Lena"]);
    await s.autonomous();
    await apply(s);
    // 10:00 AM in Chicago on Saturday, March 13 and Sunday, March 14, 2027: the clocks go forward between them.
    const visits = [Date.UTC(2027, 2, 13, 16, 0), Date.UTC(2027, 2, 14, 15, 0)];
    const made: Id<"jobs">[] = [];
    for (const startsAt of visits) {
      made.push(
        await s.t.run(async (ctx) => {
          const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt, endsAt: startsAt + 2 * HOUR, requiredSkills: [], status: "scheduled", createdAt: NOW } as never);
          const assignmentId = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena, status: "accepted", scope: "x", payCents: 100, offeredAt: NOW, respondBy: NOW, respondedAt: NOW, jobStartsAt: startsAt, role: "lead" } as never);
          if (startsAt === visits[0]) await issueLink(ctx, { assignment: (await ctx.db.get(assignmentId))!, purpose: "job", expiresAt: startsAt + 48 * HOUR, actor: { kind: "system" } });
          return jobId;
        }),
      );
    }
    for (const [n, startsAt] of visits.entries()) {
      await watch(s, made[n]!, startsAt - 24 * HOUR + MINUTE);
      await watch(s, made[n]!, startsAt - 24 * HOUR + 6 * MINUTE);
    }
    const asked = await texts(s, "reconfirm");
    expect(asked.map((m) => m.body)).toEqual([expect.stringContaining("Sat, Mar 13 at 10:00 AM"), expect.stringContaining("Sun, Mar 14 at 10:00 AM")]);
    expect(new Set(asked.map((m) => m.dedupeKey)).size).toBe(2);
    // The second has no working link on record, so it can't go. That is recorded once, not on every sweep.
    expect(asked.map((m) => m.status)).toEqual(["delivered", "not_sent"]);
  });

  it("tells a customer only what each cleaner said, by name, and nothing for the rest of the crew", async () => {
    const s = await setup();
    const c = await crew(s);
    const said = () => s.t.run(async (ctx) => (await visitState(ctx, (await ctx.db.get(c.jobId))!, "America/Chicago")).words + ` ${(await visitState(ctx, (await ctx.db.get(c.jobId))!, "America/Chicago")).late ?? ""}`);
    await watch(s, c.jobId, at("9:30"));
    expect(await said()).not.toContain("on the way");
    vi.setSystemTime(at("9:40"));
    await s.t.mutation(api.links.onMyWayJob, { token: c.Lena.token });
    expect(await said()).toContain("Lena told us they're on the way. We haven't heard from the rest of the crew yet.");
    await s.t.mutation(api.links.reportDelayJob, { token: c.Rosa.token, etaMinutes: 45, reason: "Flat tire" });
    expect(await said()).toContain("Rosa reported running late; their own estimate is 10:25 AM.");
    vi.setSystemTime(at("9:57"));
    await s.t.mutation(api.links.checkInJob, { token: c.Lena.token });
    expect(await said()).toContain("Your visit is under way: Lena checked in. We don't have a check-in from the rest of the crew yet.");
    const draft = (await s.as.query(api.tasks.list, { companyId: s.companyId, status: "needs_decision" })).find((task) => task.title.startsWith("Tell "))!;
    expect(draft.openQuestion).toContain("Rosa, one of your 2 cleaners, is running late. They should arrive around 10:25 AM.");
  });

  it("runs from the schedule itself, for a question as early as an Owner may set it", async () => {
    const s = await setup();
    await crew(s, { reconfirmLeadMinutes: 26 * 60 });
    const sweep = async (when: number) => {
      vi.setSystemTime(when);
      await s.t.mutation(internal.dispatchOps.monitor, {});
      await flush(s.t);
      await flush(s.t);
    };
    await sweep(JOB_START - 26 * HOUR - MINUTE);
    expect(await texts(s, "reconfirm")).toHaveLength(0);
    await sweep(JOB_START - 26 * HOUR + MINUTE);
    await sweep(JOB_START - 26 * HOUR + 6 * MINUTE);
    expect((await texts(s, "reconfirm")).map((m) => m.status)).toEqual(["delivered", "delivered"]);
  });
});
