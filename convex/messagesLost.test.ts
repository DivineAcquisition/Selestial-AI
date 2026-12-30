/**
 * @vitest-environment edge-runtime
 *
 * A message whose sending job was lost (messaging.ts sweepWaiting). Found on a real backend on December 29, 2026: the job of
 * an offer email lost a write race each time it asked, ended, and the email read "queued" for good while its offer read "sent".
 * It is given another try within the hour. Later than that it never goes, and what was waiting on it is told. The same for one
 * on hold (quiet hours, a pause), whose look was lost.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DAY, emailsTo, HOUR } from "../tests/recruiterHarness";
import { accept, hiring, onPath, routeState, screened, screeningTestEnv, selfServeOnboarding, type Hiring } from "../tests/screeningHarness";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { mockEmails } from "./lib/messaging/email";

const MINUTE = 60_000;
let undo: () => void;
beforeEach(() => { undo = screeningTestEnv(); });
afterEach(() => undo());

const messages = (s: Hiring) => s.t.run((ctx) => ctx.db.query("messages").collect());
const sweep = async (s: Hiring) => { const seen = await s.t.mutation(internal.messaging.sweepWaiting, {}); await s.settle(); return seen; };

/** Someone was offered work, and the job that was to send the email never did: it waits, and `minutes` go by. */
async function lost(minutes: number, more: (now: number) => Partial<Doc<"messages">> = () => ({})) {
  const s = await hiring();
  await selfServeOnboarding(s);
  await screened(s);
  await onPath(s, "skip_interview_auto", { seats: 2 });
  const { applicationId, email } = await s.apply("lost@example.test");
  await s.settle();
  const offer = (await messages(s)).find((row) => row.purpose === "hiring_offer")!;
  await s.t.run((ctx) => ctx.db.patch(offer._id, { status: "queued", queuedAt: Date.now(), attempts: 0, scheduledFor: undefined, attemptedAt: undefined, firstAttemptedAt: undefined, sentAt: undefined, deliveredAt: undefined, providerMessageId: undefined }));
  // Only this one: notices to the Owner wait for a time of their own.
  await s.t.run(async (ctx) => { for (const row of await ctx.db.query("messages").collect()) if (row.purpose === "member_notice") await ctx.db.delete(row._id); });
  // The clock alone: nothing that was planned for the time between runs.
  vi.setSystemTime(Date.now() + minutes * MINUTE);
  await s.t.run((ctx) => ctx.db.patch(offer._id, more(Date.now())));
  mockEmails.length = 0;
  return { s, applicationId, email, messageId: offer._id, read: () => s.t.run((ctx) => ctx.db.get(offer._id)) };
}

describe("a message nobody is sending", () => {
  it("goes within the hour, once, and the offer in it can be accepted", async () => {
    const { s, email, read } = await lost(15);
    expect(await sweep(s)).toBe(1);
    expect(emailsTo(email)).toHaveLength(1);
    expect(["sent", "delivered"]).toContain((await read())!.status);
    expect(await sweep(s)).toBe(0);
    expect(emailsTo(email)).toHaveLength(1);
    expect(await accept(s, email)).toBeTruthy();
  });

  it("is left alone while its time is still to come, or has only just come", async () => {
    for (const waiting of [{ minutes: 5 }, { minutes: 600, more: (now: number) => ({ scheduledFor: now + 3 * HOUR }) }, { minutes: 180, more: (now: number) => ({ nextTryAt: now - MINUTE }) }]) {
      const { s, email, read } = await lost(waiting.minutes, waiting.more);
      expect(await sweep(s), `${waiting.minutes} minutes`).toBe(0);
      expect(emailsTo(email)).toEqual([]);
      expect((await read())!.status).toBe("queued");
    }
  });

  it("never goes late: after an hour it reads not sent, its opening is given back, and a person is asked", async () => {
    const { s, applicationId, email, read } = await lost(26 * 60);
    // Planned before its next try was kept: looked at once more first, in case its turn in a busy queue is still coming.
    await sweep(s);
    expect((await read())!.status).toBe("queued");
    await sweep(s);
    expect(await read()).toMatchObject({ status: "not_sent", problem: expect.stringContaining("too late to send") });
    expect(emailsTo(email)).toEqual([]);
    expect(await routeState(s, applicationId)).toMatchObject({ state: "exception", code: "delivery" });
    expect(await sweep(s)).toBe(0);
  });

  it("is given up an hour after it was first picked up, however often its job is lost again", async () => {
    const { s, messageId, email, read } = await lost(80, (now) => ({ pickedUpAt: now - 61 * MINUTE, nextTryAt: now - 11 * MINUTE }));
    expect(await s.t.mutation(internal.messaging.settleWaiting, { messageId })).toBe("not_sent");
    await s.settle();
    expect((await read())!.status).toBe("not_sent");
    expect(emailsTo(email)).toEqual([]);
  });

  it("is never a code sent late, and one from last week only reads not sent, with nobody asked about it", async () => {
    const code = await lost(15, () => ({ purpose: "verification_code" }));
    await sweep(code.s);
    expect((await code.read())!.status).toBe("not_sent");
    expect(mockEmails).toEqual([]);

    const old = await lost((8 * DAY) / MINUTE, (now) => ({ nextTryAt: now - 8 * DAY }));
    const before = (await old.s.t.run((ctx) => ctx.db.query("tasks").collect())).length;
    await sweep(old.s);
    expect((await old.read())!.status).toBe("not_sent");
    expect((await old.s.t.run((ctx) => ctx.db.query("tasks").collect())).length).toBe(before);
    expect(mockEmails).toEqual([]);
  });

  it("still goes when it was let go from a hold a moment ago, however long it was held and however often it was tried before", async () => {
    const { s, messageId, email, read } = await lost(180, (now) => ({ status: "held", holdReason: "messaging_paused", heldAt: now - 3 * HOUR, nextTryAt: now - 3 * HOUR, pickedUpAt: now - 3 * HOUR }));
    await s.t.run(async (ctx) => { const owner = (await ctx.db.query("members").first())!; await ctx.db.patch(s.companyId, { messagingPause: { at: Date.now() - 3 * HOUR, by: owner._id } }); });
    expect(await s.as.mutation(api.companies.resumeMessaging, { companyId: s.companyId })).toMatchObject({ released: 1 });
    // The sweep comes by before the job that is to send it.
    expect(await s.t.mutation(internal.messaging.settleWaiting, { messageId })).toBe("left");
    expect(await s.t.mutation(internal.messaging.sweepWaiting, {})).toBe(0);
    expect((await read())!.status).toBe("queued");
    await s.settle();
    expect(emailsTo(email)).toHaveLength(1);
    expect(["sent", "delivered"]).toContain((await read())!.status);
  });

  it("is never called unsent while it was being checked with the provider: its first try may have gone", async () => {
    const { s, email, read } = await lost(3 * 60, (now) => ({ reconcile: { requestedAt: now - 3 * HOUR, deadline: now + 20 * HOUR, by: "system" }, nextTryAt: now - 3 * HOUR, attemptedAt: now - 4 * HOUR, firstAttemptedAt: now - 4 * HOUR, attempts: 1 }));
    const before = (await s.t.run((ctx) => ctx.db.query("tasks").collect())).length;
    await sweep(s);
    expect(await read()).toMatchObject({ status: "unconfirmed", problem: expect.stringContaining("still isn't known") });
    expect((await read())!.reconcile).toBeUndefined();
    expect(emailsTo(email)).toEqual([]);
    expect((await s.t.run((ctx) => ctx.db.query("tasks").collect())).length).toBe(before);
  });

  it("stays for a person after a restore: nothing goes or closes while one is being settled, nor what was due before it ended", async () => {
    const { s, messageId, email, read } = await lost(15);
    const lockdownId = await s.t.run((ctx) => ctx.db.insert("lockdowns", { reason: "Restored from the 03:00 backup", startedAt: Date.now() }));
    expect(await sweep(s)).toBe(0);
    await s.t.run((ctx) => ctx.db.patch(lockdownId, { releasedAt: Date.now() }));
    vi.setSystemTime(Date.now() + 26 * HOUR);
    expect(await sweep(s)).toBe(0);
    expect((await read())!.status).toBe("queued");
    expect(emailsTo(email)).toEqual([]);
    // One planned since is looked after again.
    await s.t.run((ctx) => ctx.db.patch(messageId, { queuedAt: Date.now() - 15 * MINUTE }));
    expect(await sweep(s)).toBe(1);
    expect(emailsTo(email)).toHaveLength(1);
  });

  it("is found behind any number of messages planned for later", async () => {
    const { s, messageId, read } = await lost(15);
    // More than it reads at once, all planned before the lost one.
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(messageId))!;
      for (let n = 0; n < 1_200; n += 1) await ctx.db.insert("messages", { ...row, dedupeKey: `later:${n}`, scheduledFor: Date.now() + DAY });
      await ctx.db.delete(_id);
      void _creationTime;
    });
    const last = await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.query("messages").order("desc").first())!;
      void [_id, _creationTime];
      return ctx.db.insert("messages", { ...row, dedupeKey: "lost", scheduledFor: undefined });
    });
    vi.setSystemTime(Date.now() + 15 * MINUTE);
    await sweep(s);
    expect((await s.t.run((ctx) => ctx.db.get(last)))!.status).not.toBe("queued");
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.dedupeKey.startsWith("later:") && row.status === "queued")).toHaveLength(1_200);
    expect(await read()).toBeNull();
  });
});

describe("a message on hold whose time has come, and no job to look at it", () => {
  /** An offer email put on hold for its company's pause, and the pause over before its look; `minutes` past that look. */
  const lostHold = async (minutes: number, more: (now: number) => Partial<Doc<"messages">> = () => ({})) =>
    lost(5 * 60, (now) => ({ status: "held", problem: "Waiting for Recruiter's sending hours.", heldAt: now - 5 * HOUR, nextTryAt: now - minutes * MINUTE, ...more(now) }));

  it("is looked at again, goes once, and its offer can be accepted", async () => {
    const { s, email, read } = await lostHold(15);
    expect(await sweep(s)).toBe(1);
    expect(emailsTo(email)).toHaveLength(1);
    expect(["sent", "delivered"]).toContain((await read())!.status);
    expect(await sweep(s)).toBe(0);
    expect(emailsTo(email)).toHaveLength(1);
    expect(await accept(s, email)).toBeTruthy();
  });

  it("is left alone before its time, just after it, and when something else ends the wait", async () => {
    for (const more of [(now: number) => ({ nextTryAt: now + HOUR }), (now: number) => ({ nextTryAt: now - 5 * MINUTE }), () => ({ nextTryAt: undefined, refusal: "inbox_disconnected" })]) {
      const { s, email, read } = await lostHold(15, more);
      expect(await sweep(s)).toBe(0);
      expect((await read())!.status).toBe("held");
      expect(emailsTo(email)).toEqual([]);
    }
  });

  it("closes days late instead of going, and its opening and a person hear of it", async () => {
    const { s, applicationId, email, read } = await lost((4 * DAY) / MINUTE, (now) => ({ status: "held", heldAt: now - 4 * DAY, nextTryAt: now - 3 * DAY }));
    await sweep(s);
    expect(await read()).toMatchObject({ status: "not_sent", refusal: "too_late" });
    expect(emailsTo(email)).toEqual([]);
    expect(await routeState(s, applicationId)).toMatchObject({ state: "exception", code: "delivery" });
  });

  it("stays for a person when it was due before a restore was settled", async () => {
    const { s, email, read } = await lostHold(30);
    const lockdownId = await s.t.run((ctx) => ctx.db.insert("lockdowns", { reason: "Restored from the 03:00 backup", startedAt: Date.now() }));
    expect(await sweep(s)).toBe(0);
    await s.t.run((ctx) => ctx.db.patch(lockdownId, { releasedAt: Date.now() }));
    vi.setSystemTime(Date.now() + HOUR);
    expect(await sweep(s)).toBe(0);
    expect((await read())!.status).toBe("held");
    expect(emailsTo(email)).toEqual([]);
  });

  it("keeps the time of its next look when it is held, wherever that happens", async () => {
    const { s, messageId, email, read } = await lost(1);
    await s.t.run(async (ctx) => { const owner = (await ctx.db.query("members").first())!; await ctx.db.patch(s.companyId, { messagingPause: { at: Date.now(), by: owner._id } }); });
    expect(await s.t.mutation(internal.messaging.claim, { messageId })).toBeNull();
    const held = (await read())!;
    expect(held).toMatchObject({ status: "held", holdReason: "messaging_paused" });
    expect(held.nextTryAt).toBeGreaterThan(Date.now());
    // Its look is lost. The pause is over by then, so it goes at the next sweep.
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { messagingPause: undefined }));
    await s.t.run(async (ctx) => { for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id); });
    vi.setSystemTime(held.nextTryAt! + 11 * MINUTE);
    expect(await sweep(s)).toBe(1);
    expect(emailsTo(email)).toHaveLength(1);

    // Every place that holds a message says when it is looked at next, or that something else ends the wait.
    for (const file of ["./messaging.ts", "./messagingBilling.ts"]) expect(readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8"), file).not.toMatch(/status: "held"/);
  });
});
