/**
 * @vitest-environment edge-runtime
 *
 * Growth send safety: switching a journey or Growth automation to a dry run holds back contacts already enrolled
 * live; the legacy paid welcome stands aside only for a journey that really sends; and a send in the provider's
 * hands is never marked unconfirmed just because the message itself is old. Mock providers and reserved test
 * numbers only: nothing reaches a real prospect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, refusal, start, type T, readyForGrowthEmail } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { triggerJourneys } from "./lib/growth/records";

// Thursday 3 December 2026, 11:00 in Chicago: inside the default sending window.
const NOW = Date.UTC(2026, 11, 3, 17);
const MINUTE = 60_000;
const ADMIN = { subject: "growth-admin", email: "admin@selestial.test", name: "Ada Admin" };

async function admin(t: T) {
  await t.run((ctx) => ctx.db.insert("staff", { userId: ADMIN.subject, email: ADMIN.email, name: ADMIN.name, role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
  await readyForGrowthEmail(t);
  return t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
}
type As = Awaited<ReturnType<typeof admin>>;

async function textingContact(as: As) {
  const made = await as.mutation(api.growth.create, {
    name: "Lena Ortiz",
    phone: "+15125550141",
    source: "direct_outreach",
    consent: { sms: true, email: false, source: "verbal" as const, evidence: "Agreed to texts on the founder call." },
  });
  return made.prospectId;
}

async function liveTextJourney(as: As) {
  const journeyId = await as.mutation(api.growthJourneys.create, { name: "Nurture", trigger: { kind: "captured" } });
  const detail = (await as.query(api.growthJourneys.detail, { journeyId }))!;
  await as.mutation(api.growthJourneys.saveDraft, { journeyId, name: detail.name, description: "", onPublish: "finish_on_old", steps: [{ id: "hello", kind: "message", title: "Hello", channel: "sms", body: "Hi {{first_name}}, it's Malik at Selestial.", delayMinutes: 0, stages: [], conditions: [] }] });
  await as.mutation(api.growthJourneys.publish, { journeyId });
  await as.mutation(api.growthJourneys.setMode, { journeyId, mode: "live" });
  await as.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" });
  return journeyId;
}

async function liveEnrollment(t: T, prospectId: Id<"prospects">) {
  await t.run((ctx) => triggerJourneys(ctx, prospectId, "captured", "captured:test"));
  const [enrollment] = await t.run((ctx) => ctx.db.query("growthEnrollments").collect());
  expect(enrollment).toMatchObject({ mode: "live", state: "active" });
  return enrollment._id;
}

async function messagesOf(t: T, prospectId: Id<"prospects">) {
  return t.run((ctx) =>
    ctx.db
      .query("growthMessages")
      .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
      .collect(),
  );
}

describe("Selestial's mailing address, before new promotional email", () => {
  it("refuses new live email until the public record agrees, and leaves what is already live alone", async () => {
    const t = start();
    const as = await admin(t);
    const setAddress = (mailingAddress: string) => t.run(async (ctx) => ctx.db.patch((await ctx.db.query("trustSettings").first())!._id, { mailingAddress }));
    const confirmed = (await t.run((ctx) => ctx.db.query("trustSettings").first()))!.mailingAddress;
    const journey = async (name: string) => {
      const journeyId = await as.mutation(api.growthJourneys.create, { name, trigger: { kind: "captured" } });
      await as.mutation(api.growthJourneys.saveDraft, { journeyId, name, description: "", onPublish: "finish_on_old", steps: [{ id: "hello", kind: "message", title: "Hello", channel: "email", subject: "Hello", body: "Hi {{first_name}}, it's Malik at Selestial.", delayMinutes: 0, stages: [], conditions: [] }] });
      await as.mutation(api.growthJourneys.publish, { journeyId });
      return journeyId;
    };
    const running = await journey("Running");
    await as.mutation(api.growthJourneys.setMode, { journeyId: running, mode: "live" });

    await setAddress("7404 Executive Place, Lanham, MD 20706");
    const fresh = await journey("Fresh");
    expect(await refusal(as.mutation(api.growthJourneys.setMode, { journeyId: fresh, mode: "live" }))).toContain("mailing address isn't confirmed");
    // What was live stays live, and can still be edited.
    expect((await t.run((ctx) => ctx.db.get(running)))!.mode).toBe("live");
    await as.mutation(api.growthJourneys.publish, { journeyId: running });

    await setAddress(confirmed);
    await as.mutation(api.growthJourneys.setMode, { journeyId: fresh, mode: "live" });
    expect((await t.run((ctx) => ctx.db.get(fresh)))!.mode).toBe("live");
  });
});

describe("growth send safety", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
  });

  it("holds a live enrollment to a dry run once its journey is switched to dry run", async () => {
    const t = start();
    const as = await admin(t);
    const prospectId = await textingContact(as);
    const journeyId = await liveTextJourney(as);
    const enrollmentId = await liveEnrollment(t, prospectId);
    await as.mutation(api.growthJourneys.setMode, { journeyId, mode: "dry_run" });

    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId })).toBe("dry_run");
    const [m] = await messagesOf(t, prospectId);
    expect(m).toMatchObject({ status: "dry_run" });
    const [run] = await t.run((ctx) => ctx.db.query("growthStepRuns").collect());
    expect(run).toMatchObject({ mode: "dry_run", state: "dry_run" });
  });

  it("holds a live enrollment to a dry run once Growth automation is switched to dry run", async () => {
    const t = start();
    const as = await admin(t);
    const prospectId = await textingContact(as);
    await liveTextJourney(as);
    const enrollmentId = await liveEnrollment(t, prospectId);
    await as.mutation(api.growthSettings.setAutomation, { mode: "dry_run" });

    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId })).toBe("dry_run");
    expect((await messagesOf(t, prospectId)).map((m) => m.status)).toEqual(["dry_run"]);
  });

  it("still sends a live enrollment while the journey and automation stay live", async () => {
    const t = start();
    const as = await admin(t);
    const prospectId = await textingContact(as);
    await liveTextJourney(as);
    const enrollmentId = await liveEnrollment(t, prospectId);

    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId })).toBe("queued");
    expect((await messagesOf(t, prospectId)).map((m) => m.status)).toEqual(["queued"]);
  });

  it("keeps the legacy paid welcome until a live paid journey really sends", async () => {
    const t = start();
    const as = await admin(t);
    const prospectId = await textingContact(as);
    const id = await t.run((ctx) => ctx.db.insert("prospectMessages", { prospectId, workflow: "paid_onboarding", dueAt: NOW, state: "scheduled", createdAt: NOW }));
    const superseded = async () => (await t.query(internal.prospects.messageMaterial, { id }))!.superseded;

    // A journey for another trigger, live, does not replace the paid welcome.
    await liveTextJourney(as);
    expect(await superseded()).toBe(false);
    // A paid journey left in dry run does not either.
    const paid = await as.mutation(api.growthJourneys.create, { name: "Welcome", trigger: { kind: "paid" } });
    await as.mutation(api.growthJourneys.publish, { journeyId: paid });
    await as.mutation(api.growthJourneys.setMode, { journeyId: paid, mode: "dry_run" });
    expect(await superseded()).toBe(false);
    // Live, with automation live: now it does.
    await as.mutation(api.growthJourneys.setMode, { journeyId: paid, mode: "live" });
    expect(await superseded()).toBe(true);
    // Automation held to a dry run: the legacy welcome is needed again.
    await as.mutation(api.growthSettings.setAutomation, { mode: "dry_run" });
    expect(await superseded()).toBe(false);
  });

  it("never marks a send unconfirmed while its current try is recent, however old the message", async () => {
    const t = start();
    const as = await admin(t);
    const prospectId = await textingContact(as);
    const fresh = await as.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Following up" });
    const stale = await as.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Following up again" });
    await t.run(async (ctx) => {
      // Made an hour ago, waited for the sending window, handed to the provider a minute ago.
      await ctx.db.patch(fresh, { status: "sending", createdAt: NOW - 60 * MINUTE, dueAt: NOW - 30 * MINUTE, sendingAt: NOW - MINUTE });
      // Handed to the provider eleven minutes ago and never answered.
      await ctx.db.patch(stale, { status: "sending", createdAt: NOW - 60 * MINUTE, dueAt: NOW - 30 * MINUTE, sendingAt: NOW - 11 * MINUTE });
    });
    await t.mutation(internal.growthInbox.sweep, {});
    await t.run(async (ctx) => {
      expect((await ctx.db.get(fresh))!.status).toBe("sending");
      expect((await ctx.db.get(stale))!.status).toBe("unconfirmed");
    });
  });
});
