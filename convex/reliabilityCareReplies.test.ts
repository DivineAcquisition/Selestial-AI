/**
 * @vitest-environment edge-runtime
 *
 * What Care does with a client's reply when it has asked them something: the exact time and visit they mean, or
 * nothing at all and one more question, and after that a person. Never a time they didn't choose.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, DAY, HOUR, TUESDAY_10, WEDNESDAY_10 } from "../tests/careHarness";
import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api } from "./_generated/api";

vi.setConfig({ testTimeout: 30_000 });

let undo: () => void;
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

type Setup = Awaited<ReturnType<typeof careSetup>>;
const OVEN = { id: "oven", label: "Inside the oven", priceCents: 4500, per: "visit" as const, laborMinutes: 30, maxQuantity: 1 };

/** Care may move, cancel and add on its own here, so what a reply does shows on the visit itself. */
async function acting() {
  const s = await careSetup();
  await s.policy(2);
  for (const action of ["care.reschedule_visit", "care.skip_visit", "care.add_extra"]) await s.allow(action, "execute_and_report");
  return s;
}

async function pricedVisit(s: Setup) {
  const key = await publish(s.as, s.companyId, homeSpec({ excluded: [], addOns: [OVEN] }));
  const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId: key, quoteInput: { bedrooms: 2, bathrooms: 1 }, startsAt: WEDNESDAY_10, endsAt: WEDNESDAY_10 + 2 * HOUR });
  await flush(s.t);
  return jobId;
}

describe("a reply to the times Care offered", () => {
  // Offered: Thursday at 10:00, then Thursday at 9:00.
  it.each([
    { reply: "Yes, the second one", hour: 9 },
    { reply: "Works for me, the second", hour: 9 },
    { reply: "Yes, 9 works", hour: 9 },
    { reply: "Yeah 9 is good", hour: 9 },
    { reply: "ok 9", hour: 9 },
    { reply: "Thursday 9 works", hour: 9 },
    { reply: "First thing in the morning", hour: 9 },
    { reply: "Yes please", hour: 10 },
    { reply: "Yes, the first one", hour: 10 },
  ])("offered Thursday at 10 or 9, moves the visit to $hour:00 for “$reply”", async ({ reply, hour }) => {
    const s = await acting();
    const jobId = await s.visit(WEDNESDAY_10);
    await s.text("Can you move Wednesday's cleaning to Thursday?");
    expect(s.replies().slice(-2).join(" ")).toContain("Thu, Mar 4 at 10:00 AM or Thu, Mar 4 at 9:00 AM open");
    await s.text(reply);
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10 + DAY + (hour - 10) * HOUR);
  });

  // Offered: Tuesday at 10:00, then Wednesday at 9:00. Neither is a day they named.
  it.each([
    { reply: "Friday or Saturday at 10", at: WEDNESDAY_10 + 2 * DAY },
    { reply: "1pm Thursday or Friday", at: WEDNESDAY_10 + DAY + 3 * HOUR },
  ])("takes the day and time they named, never one they didn't, for “$reply”", async ({ reply, at }) => {
    const s = await acting();
    const jobId = await s.visit(WEDNESDAY_10);
    await s.text("I need to move Wednesday's cleaning");
    expect(s.replies().slice(-2).join(" ")).toContain("Tue, Mar 2 at 10:00 AM or Wed, Mar 3 at 9:00 AM open");
    await s.text(reply);
    expect((await s.job(jobId)).startsAt).toBe(at);
  });

  // Each names Thursday, the day on offer, and none of them chooses it.
  it.each(["The bathroom was dirty last Thursday", "Can you send my invoice? I need it by Thursday", "Is Thursday confirmed?", "Can you add inside the oven on Thursday?", "Please use the side door on Thursday, the dog will be home", "Thanks, I'm out until 9 on Thursday"])("moves nothing for “%s”", async (message) => {
    const s = await acting();
    const jobId = await pricedVisit(s);
    await s.text("Can you move Wednesday's cleaning to Thursday?");
    await s.text(message);
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10);
    const move = (await s.requests()).find((row) => row.category === "reschedule")!;
    expect(move).toMatchObject({ status: "waiting_customer", pending: { kind: "choose_time" } });
    // The question still stands, and a plain answer to it is still taken.
    await s.text("Thursday at 9 works");
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10 + DAY - HOUR);
  });

  it("takes an answer said beside another request, and works that request too", async () => {
    const s = await acting();
    const jobId = await s.visit(WEDNESDAY_10);
    await s.text("Can you move Wednesday's cleaning to Thursday?");
    await s.text("Thursday at 9 works, and can you send my invoice?");
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10 + DAY - HOUR);
    expect((await s.requests()).map((row) => row.category).sort()).toEqual(["billing", "reschedule"]);
  });

  it("books nothing for a time they said they can't do", async () => {
    const s = await acting();
    const jobId = await s.visit(WEDNESDAY_10);
    await s.text("Can you move Wednesday's cleaning to Thursday?");
    await s.text("Neither works");
    expect(s.replies().at(-1)).toBe("No problem. What day and time would work better?");
    await s.text("I can't do Friday at 2");
    expect((await s.job(jobId)).startsAt).toBe(WEDNESDAY_10);
  });
});

describe("two questions open at once", () => {
  it("gives an answer to the question it answers, not to the one asked last", async () => {
    const s = await acting();
    const jobId = await pricedVisit(s);
    await s.text("Can you move Wednesday's cleaning to Thursday? Also can you add inside the oven?");
    expect((await s.requests()).map((row) => row.pending?.kind).sort()).toEqual(["choose_time", "confirm"]);
    await s.text("Thursday at 9 works");
    let job = await s.job(jobId);
    expect(job.startsAt).toBe(WEDNESDAY_10 + DAY - HOUR);
    // The price was not agreed to, and that question is still open.
    expect(job.scope).not.toContain("oven");
    await s.text("Yes");
    job = await s.job(jobId);
    expect(job.scope).toContain("Extra: Inside the oven");
  });

  it("adds nothing at a price for a yes that takes it back", async () => {
    const s = await acting();
    const jobId = await pricedVisit(s);
    await s.text("Can you add inside the oven on Wednesday?");
    expect(s.replies().at(-1)).toContain("Reply YES to add it");
    await s.text("Sure, but not this time");
    expect((await s.job(jobId)).scope).not.toContain("oven");
  });
});

describe("which visit they mean", () => {
  it.each([
    { reply: "Tuesday", cancelled: 0 },
    { reply: "The Wednesday one please", cancelled: 1 },
    { reply: "Mar 3", cancelled: 1 },
    { reply: "The later one", cancelled: 1 },
    { reply: "2", cancelled: 1 },
  ])("cancels only the visit they named with “$reply”", async ({ reply, cancelled }) => {
    const s = await acting();
    const visits = [await s.visit(TUESDAY_10), await s.visit(WEDNESDAY_10)];
    await s.text("I need to cancel");
    expect(s.replies().at(-1)).toContain("Which visit should I cancel? 1) Tue, Mar 2 at 10:00 AM 2) Wed, Mar 3 at 10:00 AM");
    await s.text(reply);
    expect((await s.job(visits[cancelled])).status).toBe("cancelled");
    expect((await s.job(visits[1 - cancelled])).status).toBe("scheduled");
  });

  it("asks once more when an answer can't be read, then gives it to a person instead of asking for ever", async () => {
    const s = await acting();
    const visits = [await s.visit(TUESDAY_10), await s.visit(WEDNESDAY_10)];
    await s.text("I need to cancel");
    await s.text("both I guess");
    expect((await s.requests())[0]).toMatchObject({ status: "waiting_customer", pending: { kind: "which_visit" } });
    await s.text("both I guess, whatever is easier");
    const [request] = await s.requests();
    expect(request).toMatchObject({ status: "waiting_owner" });
    expect(request.pending).toBeUndefined();
    expect(request.blocker).toContain("couldn't tell what Dana Whitfield meant");
    expect(s.replies().filter((body) => body.includes("Which visit should I cancel?"))).toHaveLength(2);
    for (const jobId of visits) expect((await s.job(jobId)).status).toBe("scheduled");
  });
});
