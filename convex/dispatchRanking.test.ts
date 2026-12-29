/**
 * @vitest-environment edge-runtime
 *
 * The weighted order and the drive between visits, on the record: who is asked first and why, what is never counted
 * against anyone, and the same hard rules before and after.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_START, NOW } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addressKey } from "./lib/field/geo";
import { RESIDENTIAL_PRESET } from "./lib/dispatch/residential";
import { mockOutbox } from "./lib/messaging/provider";

// The first test loads the whole backend, which can take longer than the default five seconds on a cold machine.
vi.setConfig({ testTimeout: 30_000 });

const DAY = 24 * HOUR;
type S = Awaited<ReturnType<typeof setup>>;
const applyPreset = (s: S, policy: Record<string, unknown> = {}, expectedRevision: number | null = null) => s.as.mutation(api.dispatchPlaybook.apply, { companyId: s.companyId, settings: RESIDENTIAL_PRESET.settings, policy: { ...RESIDENTIAL_PRESET.policy, ...policy }, expectedRevision });
const order = async (s: S, jobId: Id<"jobs">) => (await s.as.query(api.dispatch.candidates, { companyId: s.companyId, jobId })).candidates;

/** Another home for the same customer, on the map `north` miles up the road. */
async function home(s: S, north: number | null) {
  return s.t.run(async (ctx) => {
    const { _id, _creationTime, ...property } = (await ctx.db.get(s.place.propertyId))!;
    const address = { ...property.address, line1: `${100 + (north ?? 0)} Other St` };
    const propertyId = await ctx.db.insert("properties", { ...property, address, ...(north === null ? {} : { geo: { lat: 30 + north / 69, lng: -97, source: "census" as const, forAddress: addressKey(address), at: NOW } }) } as never);
    void _id;
    void _creationTime;
    return propertyId;
  });
}
const pin = (s: S) => s.t.run(async (ctx) => {
  const property = (await ctx.db.get(s.place.propertyId))!;
  await ctx.db.patch(property._id, { geo: { lat: 30, lng: -97, source: "census", forAddress: addressKey(property.address), at: NOW } as never });
});
/** A visit this cleaner already accepted. */
async function holds(s: S, name: keyof S["cleaners"], propertyId: Id<"properties">, startsAt: number, hours = 1, more: Record<string, unknown> = {}) {
  return s.t.run(async (ctx) => {
    const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, customerId: s.place.customerId, propertyId, serviceType: "standard", scope: "x", startsAt, endsAt: startsAt + hours * HOUR, requiredSkills: [], createdAt: NOW, status: startsAt < NOW ? "completed" : "scheduled" } as never);
    const assignmentId = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners[name], status: "accepted", scope: "x", payCents: 100, offeredAt: Math.min(NOW, startsAt) - DAY, respondBy: NOW, respondedAt: Math.min(NOW, startsAt) - DAY, jobStartsAt: startsAt, ...more } as never);
    return { jobId, assignmentId };
  });
}

describe("Dispatch: the weighted order", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("keeps the usual order until the playbook asks for weights, and then shows where each point came from", async () => {
    const s = await setup(["Lena", "Rosa", "Mia"]);
    await pin(s);
    const [near, far] = [await home(s, 4), await home(s, 20)];
    // Rosa is close by at 3 PM; Lena is 20 miles off then. Mia has nothing that day.
    await holds(s, "Lena", far, JOB_START + 5 * HOUR);
    await holds(s, "Rosa", near, JOB_START + 5 * HOUR);
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    // All three have worked for Dana, or none counts: only history separates them in the usual order.
    expect((await order(s, jobId)).map((row) => [row.name, row.weighed])).toEqual([["Lena", null], ["Rosa", null], ["Mia", null]]);

    await applyPreset(s);
    const weighed = await order(s, jobId);
    // Lena and Rosa worked for this customer before, so they stay ahead of Mia; between them the closer one goes first.
    expect(weighed.map((row) => row.name)).toEqual(["Rosa", "Lena", "Mia"]);
    expect(weighed[0].weighed!.parts.find((part) => part.key === "proximity")).toMatchObject({ words: "About 4 mi from their nearest other visit that day" });
    expect(weighed[2].weighed!.parts.find((part) => part.key === "proximity")!.words).toContain("isn't known");
    expect(JSON.stringify(weighed.map((row) => row.weighed))).not.toMatch(/"0 mi|About 0/);

    // The parts come from performance records, which the office role doesn't see. The order is the same for everyone.
    const role = (to: "owner" | "office") => s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId)!;
      await ctx.db.patch(member._id, { role: to });
    });
    await role("office");
    expect((await order(s, jobId)).map((row) => [row.name, row.weighed])).toEqual([["Rosa", null], ["Lena", null], ["Mia", null]]);
    await role("owner");

    // A preferred cleaner still comes first, whatever the weights say.
    await s.t.run(async (ctx) => ctx.db.patch(jobId, { preferredCleanerIds: [s.cleaners.Mia] }));
    expect((await order(s, jobId)).map((row) => row.name)).toEqual(["Mia", "Rosa", "Lena"]);
  });

  it("counts what a cleaner did, and nothing the company or the carrier did", async () => {
    const s = await setup(["Lena", "Rosa"]);
    const place = await home(s, null);
    for (let week = 1; week <= 6; week += 1) {
      const at = NOW - week * 7 * DAY;
      // Lena: on time each time, five stars. Rosa: late four times in six.
      const lena = await holds(s, "Lena", place, at, 1, { checkIn: { at } });
      await holds(s, "Rosa", place, at + 3 * HOUR, 1, { checkIn: { at: at + 3 * HOUR + (week <= 4 ? 30 * 60_000 : 0) } });
      await s.t.run(async (ctx) => ctx.db.insert("retentionFeedback", { companyId: s.companyId, customerId: s.place.customerId, propertyId: place, jobId: lena.jobId, source: "customer_link", rating: 5, clientKey: `k${week}`, submittedAt: at } as never));
      // Offers of Lena's that never arrived, or that the company ended.
      await s.t.run(async (ctx) => {
        for (const endCause of ["undelivered", "job_cancelled", "sending_blocked"] as const) {
          const { _id, _creationTime, ...row } = (await ctx.db.get(lena.assignmentId))!;
          void _id;
          void _creationTime;
          await ctx.db.insert("assignments", { ...row, status: "cancelled", endCause, respondedAt: undefined, checkIn: undefined });
        }
      });
    }
    await applyPreset(s);
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    const [first, second] = await order(s, jobId);
    expect([first.name, second.name]).toEqual(["Lena", "Rosa"]);
    const words = (row: typeof first, key: string) => row.weighed!.parts.find((part) => part.key === key)!.words;
    expect(words(first, "rating")).toBe("Rated 5.0 from 6 visits");
    expect(words(first, "reliability")).toBe("Accepted 6 of 6 offers, on time for 6 of 6 check-ins");
    expect(words(second, "reliability")).toBe("Accepted 6 of 6 offers, on time for 2 of 6 check-ins");
    expect(words(second, "rating")).toBe("No customer ratings yet, so the average of the others is used");
  });

  it("leaves out someone who couldn't drive there in time, says why, and asks nobody the rule leaves out", async () => {
    const s = await setup(["Lena", "Rosa"]);
    await s.autonomous();
    await pin(s);
    const far = await home(s, 15);
    // Free from noon to 1:30 PM: more than the 60 minutes kept, less than that and the drive.
    await holds(s, "Lena", far, JOB_START + 3.5 * HOUR);
    await holds(s, "Rosa", far, JOB_START + 3.5 * HOUR);
    const args = { companyId: s.companyId, asOf: NOW, settings: RESIDENTIAL_PRESET.settings };
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    // Offered under the company's own rules, and the preview says what the drive would have changed.
    expect((await s.job(jobId)).assignments).toHaveLength(1);
    const shown = await s.as.query(api.dispatchPlaybook.preview, { ...args, policy: RESIDENTIAL_PRESET.policy });
    if (!shown.ok) throw new Error(shown.problem);
    // Lena already has the offer, so only Rosa is someone who could still be asked.
    expect(shown.travel).toMatchObject({ visitsAtHomes: 3, cleanersAffected: 1, unmapped: 0 });
    expect(shown.travel.visits[0].cleaners.map((row) => row.name)).toEqual(["Rosa"]);
    expect(shown.travel.visits[0].cleaners[0].reason).toMatch(/has another job within 1\d\d minutes of this one: 60 kept between jobs and about \d+ to drive there/);
    const without = await s.as.query(api.dispatchPlaybook.preview, { ...args, policy: { ...RESIDENTIAL_PRESET.policy, driveTime: false } });
    if (!without.ok) throw new Error(without.problem);
    expect(without.travel.cleanersAffected).toBe(0);

    await applyPreset(s);
    // The visit already offered keeps its offer. Once she says no, a new visit at that time asks nobody, and says why.
    expect((await s.job(jobId)).assignments[0].status).toBe("offered");
    await s.t.mutation(api.links.declineOffer, { token: linkFor(PHONES.Lena, "offer") });
    const next = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    const found = await s.as.query(api.dispatch.candidates, { companyId: s.companyId, jobId: next });
    expect(found.candidates).toEqual([]);
    expect(found.excluded).toMatchObject(["Lena", "Rosa"].map((name) => ({ name, code: "too_close", reason: expect.stringContaining("to drive there") })));
    expect((await s.job(next)).assignments).toEqual([]);
    const task = (await s.tasks("needs_decision")).find((row) => row.about?.id === next)!;
    expect(task.openQuestion).toContain("Lena has another job within");
  });

  it("states a distance on an offer only when it is known", async () => {
    const s = await setup(["Lena"]);
    await s.autonomous();
    await applyPreset(s, { driveTime: true });
    await pin(s);
    await holds(s, "Lena", await home(s, 4), JOB_START + 6 * HOUR);
    await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    expect(mockOutbox.at(-1)!.body).toContain(", about 4 mi from your other visit that day. Solo job.");
    expect((await s.t.query(api.links.offer, { token: linkFor(PHONES.Lena, "offer") })).offer!.distance).toBe("about 4 mi from your other visit that day");
    await s.t.run(async (ctx) => ctx.db.patch(s.place.propertyId, { geo: undefined }));
    expect((await s.t.query(api.links.offer, { token: linkFor(PHONES.Lena, "offer") })).offer!.distance).toBeNull();
  });
});
