/**
 * @vitest-environment edge-runtime
 *
 * A message whose sending job was lost (messaging.ts sweepWaiting). Found on a real backend on December 29, 2026: the job of
 * an offer email lost a write race each time it asked, ended, and the email read "queued" for good while its offer read "sent".
 * It is given another try within the hour. Later than that it never goes, and what was waiting on it is told.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DAY, emailsTo, HOUR } from "../tests/recruiterHarness";
import { accept, hiring, onPath, routeState, screened, screeningTestEnv, selfServeOnboarding, type Hiring } from "../tests/screeningHarness";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { mockEmails } from "./lib/messaging/email";

const MINUTE = 60_000;
let undo: () => void;
beforeEach(() => { undo = screeningTestEnv(); });
afterEach(() => undo());

const messages = (s: Hiring) => s.t.run((ctx) => ctx.db.query("messages").collect());
const sweep = async (s: Hiring) => { const seen = await s.t.mutation(internal.messaging.sweepWaiting, {}); await s.settle(); return seen; };

/** Someone was offered work, and the job that was to send the email never did: it waits, `minutes` past its time. */
async function lost(minutes: number, more: Partial<Doc<"messages">> = {}) {
  const s = await hiring();
  await selfServeOnboarding(s);
  await screened(s);
  await onPath(s, "skip_interview_auto", { seats: 2 });
  const { applicationId, email } = await s.apply("lost@example.test");
  await s.settle();
  const offer = (await messages(s)).find((row) => row.purpose === "hiring_offer")!;
  const at = Date.now() - minutes * MINUTE;
  await s.t.run((ctx) => ctx.db.patch(offer._id, { status: "queued", queuedAt: at, attempts: 0, scheduledFor: undefined, attemptedAt: undefined, firstAttemptedAt: undefined, sentAt: undefined, deliveredAt: undefined, providerMessageId: undefined, ...more }));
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
    for (const waiting of [{ minutes: 5 }, { minutes: 600, more: { scheduledFor: Date.now() + 3 * HOUR } }, { minutes: 180, more: { nextTryAt: Date.now() - MINUTE } }]) {
      const { s, email, read } = await lost(waiting.minutes, waiting.more);
      expect(await sweep(s), JSON.stringify(waiting)).toBe(0);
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
    const { s, messageId, email, read } = await lost(15, { pickedUpAt: Date.now() - 61 * MINUTE, nextTryAt: Date.now() - 11 * MINUTE });
    expect(await s.t.mutation(internal.messaging.settleWaiting, { messageId })).toBe("not_sent");
    await s.settle();
    expect((await read())!.status).toBe("not_sent");
    expect(emailsTo(email)).toEqual([]);
  });

  it("is never a code sent late, and one from last week only reads not sent, with nobody asked about it", async () => {
    const code = await lost(15, { purpose: "verification_code" });
    await sweep(code.s);
    expect((await code.read())!.status).toBe("not_sent");
    expect(mockEmails).toEqual([]);

    const old = await lost((8 * DAY) / MINUTE, { nextTryAt: Date.now() - 8 * DAY });
    const before = (await old.s.t.run((ctx) => ctx.db.query("tasks").collect())).length;
    await sweep(old.s);
    expect((await old.read())!.status).toBe("not_sent");
    expect((await old.s.t.run((ctx) => ctx.db.query("tasks").collect())).length).toBe(before);
    expect(mockEmails).toEqual([]);
  });
});
