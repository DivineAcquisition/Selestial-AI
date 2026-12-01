/** @vitest-environment edge-runtime */
/**
 * Platform review, Dispatch (docs/platform-review/README.md, P2-020 to P2-026). Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { addMember, dispatchCleaner, HOUR, JOB_END, JOB_START, NOW, PRICE } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockOutbox } from "./lib/messaging/provider";

const MINUTE = 60_000;
const textsTo = (phone: string) => mockOutbox.filter((row) => row.to === phone && row.result === "accepted").map((row) => row.body);

describe("Dispatch (platform review)", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("tells the accepted cleaner, and a cleaner holding an open offer, when the visit is cancelled", async () => {
    const s = await setup(["Lena", "Rosa"]);
    const a = await accepted(s);
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: a.jobId, reason: "Customer cancelled" });
    await flush(s.t);
    // Lena accepted Tuesday 10:00 and was texted her confirmation. Her job link is now closed and her reminder will never
    // come, so unless she is told she drives to the house.
    expect(textsTo(PHONES.Lena).some((body) => body.includes("you're confirmed"))).toBe(true);
    expect.soft(textsTo(PHONES.Lena).filter((body) => body.includes("no longer"))).toHaveLength(1);

    // A cleaner who only holds an open offer is told it is gone too.
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: JOB_START + 3 * HOUR, endsAt: JOB_END + 3 * HOUR, priceCents: PRICE });
    await flush(s.t);
    const offered = (await s.job(jobId)).assignments.filter((row) => row.status === "offered");
    expect(offered).toHaveLength(1);
    const phone = offered[0].cleanerId === s.cleaners.Rosa ? PHONES.Rosa : PHONES.Lena;
    const before = textsTo(phone).length;
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId, reason: "Customer cancelled" });
    await flush(s.t);
    expect.soft(textsTo(phone).slice(before).filter((body) => body.includes("no longer"))).toHaveLength(1);
  });

  it("tells a confirmed cleaner when a person takes them off the visit", async () => {
    const s = await setup(["Lena", "Rosa"]);
    const a = await accepted(s);
    const before = textsTo(PHONES.Lena).length;
    await s.as.mutation(api.assignments.release, { companyId: s.companyId, assignmentId: a.assignmentId, reason: "Customer asked for someone else" });
    await flush(s.t);
    expect((await s.job(a.jobId)).assignments.find((row) => row._id === a.assignmentId)).toMatchObject({ status: "cancelled", endCause: "released" });
    // Rosa is now offered Lena's visit; Lena herself hears nothing and still believes she works Tuesday 10:00.
    expect(textsTo(PHONES.Lena).slice(before).filter((body) => body.includes("no longer assigned"))).toHaveLength(1);
  });

  it("lets a cleaner accept cover for a crew visit after the rest of the crew has checked in", async () => {
    const s = await setup(["Lena", "Mia", "Rosa"]);
    await s.autonomous();
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: JOB_START, endsAt: JOB_END, priceCents: PRICE, requiredCrew: 2 });
    await flush(s.t);
    const lena = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    const mia = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Mia, "offer") });
    await flush(s.t);
    expect((await s.job(jobId)).staffing).toMatchObject({ required: 2, accepted: 2 });

    // An hour before the start Mia drops out. Her place opens and Rosa is asked to cover it.
    vi.setSystemTime(JOB_START - HOUR);
    await s.t.mutation(api.links.cannotAttendJob, { token: mia.jobToken!, reason: "My car broke down" });
    await flush(s.t);
    const cover = (await s.job(jobId)).assignments.find((row) => row.cleanerId === s.cleaners.Rosa && row.status === "offered");
    expect(cover).toMatchObject({ offerKind: "backup" });

    // Lena arrives early and checks in; the visit is now underway, one cleaner short.
    vi.setSystemTime(JOB_START - 50 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: lena.jobToken! });
    await flush(s.t);

    // Rosa taps accept on the cover offer, well inside its deadline. The place she was asked to cover is still open.
    vi.setSystemTime(JOB_START - 45 * MINUTE);
    const answer = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Rosa, "offer") });
    expect({ status: answer.status, message: answer.message }).toEqual({ status: "accepted", message: null });
  });

  it("does not rule out every cleaner overnight as unreachable when the company's quiet hours hold work texts", async () => {
    const s = await setup(["Lena", "Rosa"]);
    await s.autonomous();
    // The Owner applies quiet hours (9 PM to 8 AM) to work texts too, a setting on the Compliance screen.
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, quietHours: { start: "21:00", end: "08:00", appliesToOperational: true } });
    // Monday 9:00 PM in Chicago, the evening before Tuesday's 10:00 visit.
    vi.setSystemTime(Date.UTC(2027, 2, 2, 3, 0));
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: JOB_START, endsAt: JOB_END, priceCents: PRICE });
    await flush(s.t);
    // Each offer's text waits for 8 AM, but its two-hour answer window runs through the night.
    for (let i = 0; i < 2; i += 1) {
      const open = (await s.job(jobId)).assignments.find((row) => row.status === "offered");
      if (!open) break;
      vi.setSystemTime(open.respondBy + MINUTE);
      await s.t.mutation(internal.assignments.expireDue, {});
      await flush(s.t);
    }
    // Nobody was texted at all, yet both cleaners are now recorded as unreachable for this visit and a person is told to check
    // their phone numbers. At 8 AM there is nobody left for Dispatch to ask.
    expect(textsTo(PHONES.Lena).concat(textsTo(PHONES.Rosa))).toEqual([]);
    const ended = (await s.job(jobId)).assignments.filter((row) => row.status === "cancelled" && row.endCause === "undelivered");
    expect.soft(ended.map((row) => row.cleanerId)).toEqual([]);
    const contactTasks = (await s.tasks("needs_decision")).filter((task) => task.title.startsWith("Check how to reach"));
    expect.soft(contactTasks.map((task) => task.title)).toEqual([]);
  });

  it("applies a cleaner's 'no' to the offer they meant, even if their offers change while the text is being read", async () => {
    const s = await setup(["Lena", "Rosa"]);
    await s.allow("dispatch.act_on_cleaner_reply", "execute_and_report");
    const held = async (startHour: number, endHour: number) => {
      const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: JOB_START + startHour * HOUR, endsAt: JOB_START + endHour * HOUR, priceCents: PRICE });
      await s.as.mutation(api.dispatch.takeOver, { companyId: s.companyId, jobId });
      return jobId;
    };
    const offer = (jobId: Awaited<ReturnType<typeof held>>) => s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena, respondBy: NOW + 4 * HOUR, payCents: 8000 });
    // Lena has two open offers: 10:00 AM and 1:00 PM on Tuesday.
    const ten = await offer(await held(0, 2));
    const one = await offer(await held(3, 5));
    await flush(s.t);

    // She texts that she can't do the 10 AM one. Dispatch shows the reader her visits as labels.
    const readingId = await s.t.run((ctx) => ctx.db.insert("replyReadings", { companyId: s.companyId, cleanerId: s.cleaners.Lena, excerpt: "No sorry, can't do the 10am", receivedAt: Date.now(), status: "reading" }));
    const shown = (await s.t.query(internal.dispatchReplies.context, { readingId }))!;
    expect(shown.options.map((row) => row.when).sort()).toEqual(["Tue, Mar 2 at 10:00 AM", "Tue, Mar 2 at 1:00 PM"]);
    const tenRef = shown.options.find((row) => row.when === "Tue, Mar 2 at 10:00 AM")!.ref;

    // While the reader works, the office withdraws the 10 AM offer and offers her a 3:30 PM visit instead.
    await s.as.mutation(api.assignments.release, { companyId: s.companyId, assignmentId: ten, reason: "Gave it to someone else" });
    const later = await offer(await held(5.5, 6.5));
    // The reader answers about the 10 AM visit, by the label it was shown.
    await s.t.mutation(internal.dispatchReplies.decide, { readingId, answer: { intent: "decline_offer", ref: tenRef, etaMinutes: null, clear: true, reason: "Says no to the 10 AM offer.", reader: "claude" }, options: shown.options.map((row) => row.ref), shown: shown.shown });

    // Neither of the offers she still holds was refused by her text, so both must still be open.
    const status = async (id: typeof one) => (await s.t.run((ctx) => ctx.db.get(id)))!.status;
    expect({ onePm: await status(one), threeThirtyPm: await status(later) }).toEqual({ onePm: "offered", threeThirtyPm: "offered" });
  });

  it("keeps a cleaner's pay to the Owner on the job record, as it does on the board", async () => {
    const s = await setup(["Lena", "Rosa"]);
    const a = await accepted(s);
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    const record = await office.query(api.dispatchViews.jobRecord, { companyId: s.companyId, jobId: a.jobId });
    // The crew row hides Lena's pay from an office member...
    expect(record.job.crew[0].payCents).toBeNull();
    // ...but the same response carries the texts word for word, and the offer text states her pay.
    expect(record.messages.map((row) => row.body).filter((body) => body.includes("$80.00"))).toEqual([]);
  });

  it("asks an hourly cleaner again at the pay for the new length when a visit is moved and made longer", async () => {
    const s = await setup([]);
    await s.autonomous();
    const noor = await dispatchCleaner(s.as, s.companyId, "Noor", { hourlyCents: 2500 });
    await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId: noor, phone: PHONES.Noor });
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: JOB_START, endsAt: JOB_END, priceCents: PRICE });
    await flush(s.t);
    await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Noor, "offer") });
    await flush(s.t);
    expect((await s.job(jobId)).assignments.find((row) => row.status === "accepted")).toMatchObject({ payCents: 5000 }); // 2 hours at $25

    // The customer wants a deeper clean: the visit moves to 9:00 AM and runs four hours.
    const to = { startsAt: JOB_START - HOUR, endsAt: JOB_START + 3 * HOUR };
    const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId, ...to });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId, ...to, version: preview.version });
    await flush(s.t);
    const asked = (await s.job(jobId)).assignments.find((row) => row.status === "offered");
    const text = textsTo(PHONES.Noor).at(-1)!;
    expect(text).toContain("about 4 hours");
    // Four hours at $25 an hour is $100. The offer and its text say $50.
    expect(asked).toMatchObject({ payCents: 10000 });
  });

  it("reads a cleaner's 'cannot work 9 to 12' at 9 to 12 on the day the clocks change", async () => {
    const s = await setup(["Lena"]);
    // Lena works Sundays 8:00 to 17:00, but said she cannot work 9:00 to 12:00 on Sunday March 7 and Sunday March 14, 2027.
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: s.cleaners.Lena, windows: [{ weekday: 0, startMinute: 8 * 60, endMinute: 17 * 60 }] });
    for (const date of ["2027-03-07", "2027-03-14"]) await s.as.mutation(api.availability.addException, { companyId: s.companyId, cleanerId: s.cleaners.Lena, exception: { date, kind: "unavailable", startMinute: 9 * 60, endMinute: 12 * 60 } });
    // On an ordinary Sunday a visit from 8:00 to 9:30 AM (CST, UTC-6) is correctly kept from her.
    const ordinary = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: Date.UTC(2027, 2, 7, 14, 0), endsAt: Date.UTC(2027, 2, 7, 15, 30), priceCents: PRICE });
    await s.as.mutation(api.dispatch.takeOver, { companyId: s.companyId, jobId: ordinary });
    expect((await s.as.query(api.dispatch.candidates, { companyId: s.companyId, jobId: ordinary })).excluded).toMatchObject([{ name: "Lena", code: "date_exception" }]);
    // March 14 is the day the clocks go forward.
    // A visit from 8:00 to 9:30 AM local (CDT, UTC-5) that day overlaps the time she cannot work.
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: Date.UTC(2027, 2, 14, 13, 0), endsAt: Date.UTC(2027, 2, 14, 14, 30), priceCents: PRICE });
    await s.as.mutation(api.dispatch.takeOver, { companyId: s.companyId, jobId });
    const found = await s.as.query(api.dispatch.candidates, { companyId: s.companyId, jobId });
    expect(found.candidates.map((row) => row.name)).toEqual([]);
    expect(found.excluded).toMatchObject([{ name: "Lena", code: "date_exception" }]);
  });
});
