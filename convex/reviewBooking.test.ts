/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-078, P2-079, P3-060, P4-087): online booking and prospects. A preferred time reaches the office as
 * a request, a finish-your-booking reminder leads to a booking that can be finished, the day the clocks change offers
 * the same times as any other, and a prospect's email with a stray space finds the same person. Each test failed before its repair. Stripe is faked; no real network calls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, refusal, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { mockEmails } from "./lib/messaging/email";
import { upsertProspect } from "./lib/prospects/records";
import { blankSpec, type Spec } from "./lib/services/spec";
import { choosePayLater, PAY_LATER } from "../tests/payLater";

const SECRET = "public-form-secret-for-tests-0123456789";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const notice = { required: false, note: "" };
const attribution = { source: "google", medium: "cpc", campaign: "spring", referrer: "https://www.google.com/", landing: "/b/alpha-clean/home" };
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const TUESDAY = "2027-03-02";

function homeSpec(patch: Partial<Spec> = {}): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "Kitchen, bathrooms and living areas.",
    included: [{ id: "counters", label: "Wipe counters", section: "Kitchen", requiresPhoto: false }],
    excluded: [],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
    addOns: [],
    team: { crewSize: 1, maxCrew: 3, maxVisitMinutes: 600, skills: [], arrivalWindowMinutes: 60 },
    ...patch,
  };
}

type As = Awaited<ReturnType<typeof company>>["as"];

async function publishService(as: As, companyId: Id<"companies">, spec: Spec): Promise<string> {
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  const catalog = await as.query(api.services.catalog, { companyId });
  return catalog.services.find((s: { id: Id<"services"> }) => s.id === serviceId)!.key as string;
}

async function saveRules(as: As, companyId: Id<"companies">, options: { mode?: "capacity" | "request"; mailingAddress?: string } = {}) {
  const current = await as.query(api.bookingExperiences.rules, { companyId });
  await as.mutation(api.bookingExperiences.saveRules, {
    companyId,
    expectedRevision: current.revision,
    handle: "alpha-clean",
    profile: { displayName: "Alpha Cleaning", phone: "(512) 555-0100", email: "hello@alpha.example", website: "alpha.example", brandColor: "#1f6feb", accentColor: "#8e5bff", ...(options.mailingAddress ? { mailingAddress: options.mailingAddress } : {}) },
    scheduling: { mode: options.mode ?? "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
    paymentPolicies: [PAY_LATER],
    agreements: [],
  } as never);
}

async function setup(options: { cleaners?: number; mode?: "capacity" | "request"; mailingAddress?: string } = {}) {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
  const serviceKey = await publishService(as, companyId, homeSpec());
  const cleanerIds: Id<"cleaners">[] = [];
  for (let i = 0; i < (options.cleaners ?? 1); i += 1) cleanerIds.push(await dispatchCleaner(as, companyId, `Cleaner ${i + 1}`));
  await saveRules(as, companyId, options);
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Home cleaning" });
  await choosePayLater(t, experienceId);
  const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
  await as.mutation(api.bookingExperiences.publish, { companyId, experienceId, expectedRevision: got.experience.draftRevision });
  return { t, as, companyId, serviceKey, experienceId, cleanerIds, slug: got.experience.slug as string };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function begin(s: Setup, visitorKey = "visitor-1") {
  const started = await s.t.mutation(api.bookingPublic.start, { secret: SECRET, handle: "alpha-clean", slug: s.slug, postalCode: "78701", attribution, visitorKey });
  if (!("token" in started) || !started.token) throw new Error("refused");
  return started.token;
}

async function contact(t: T, token: string, email = "dana@example.com") {
  await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email, phone: "(512) 555-0199", textOk: false });
}

async function toService(s: Setup, token: string, bedrooms = 2) {
  await s.t.mutation(api.bookingSessions.setHome, { token, bedrooms, bathrooms: 1, halfBaths: 0 });
  await s.t.mutation(api.bookingSessions.selectService, { token, serviceKey: s.serviceKey, addOns: [], answers: {} });
}

async function accept(s: Setup, token: string) {
  const v = await s.t.query(api.bookingSessions.view, { token });
  if (v.ended) throw new Error("ended");
  await s.t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: v.quote!.inputHash, grandTotalCents: v.quote!.grandTotalCents! });
  await s.t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, answers: { pets: "No pets", access: "Key under the mat" } });
}

/** What the checkout page does on "Finish": a request goes to sendRequest, anything else to confirm. */
async function finish(s: Setup, token: string) {
  const v = await s.t.query(api.bookingSessions.view, { token });
  if (v.ended) throw new Error("ended");
  const result = (v.request ? await s.t.mutation(api.bookingSessions.sendRequest, { token }) : await s.t.mutation(api.bookingSessions.confirm, { token })) as { ok: boolean };
  const session = await s.t.run(async (ctx) => (await ctx.db.query("bookingSessions").collect())[0]!);
  return { result, session };
}

let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  process.env.PUBLIC_FORM_SECRET = SECRET;
  process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
  process.env.LINK_ORIGIN = "https://link.selestial.test";
});
afterEach(() => {
  vi.useRealTimers();
  setStripeTransportForTests(null);
  for (const name of ["PUBLIC_FORM_SECRET", "ACTION_LINK_SECRET", "LINK_ORIGIN", "EMAIL_PROVIDER"]) delete process.env[name];
});

describe("a preferred time (no live capacity) can be finished", () => {
  // P2-078. Before the repair: confirm answers ok: false with "No time is reserved.", and sendRequest refuses with "This booking can be confirmed directly.", so the customer can never send it.
  it("with booking rules set to 'request a time', a customer's booking reaches the office", async () => {
    const s = await setup({ mode: "request" });
    const token = await begin(s);
    await contact(s.t, token);
    await toService(s, token);
    const slots = (await s.t.query(api.bookingSessions.slots, { token, date: TUESDAY }))!;
    expect(slots[0]).toMatchObject({ preferredOnly: true });
    expect(await s.t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slots[0]!.startsAt })).toMatchObject({ ok: true, preferredOnly: true });
    await accept(s, token);
    const { result, session } = await finish(s, token);
    const viaRequest = result.ok ? null : await refusal(s.t.mutation(api.bookingSessions.sendRequest, { token }));
    expect({ ok: result.ok, blockers: session.blockers, status: session.status, viaRequest }).toEqual({ ok: true, blockers: [], status: expect.stringMatching(/^(confirmed|requested)$/), viaRequest: null });
  });

  // P2-078. Before the repair: with no ready cleaner who has said when they work, the page offers "preferred" times, then confirm fails with "No time is reserved." and sendRequest refuses.
  it("with no cleaner availability yet, a customer's preferred-time booking reaches the office", async () => {
    const s = await setup({ cleaners: 0 });
    const token = await begin(s);
    await contact(s.t, token);
    await toService(s, token);
    const slots = (await s.t.query(api.bookingSessions.slots, { token, date: TUESDAY }))!;
    expect(slots[0]).toMatchObject({ preferredOnly: true });
    await s.t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slots[0]!.startsAt });
    await accept(s, token);
    const { result, session } = await finish(s, token);
    const viaRequest = result.ok ? null : await refusal(s.t.mutation(api.bookingSessions.sendRequest, { token }));
    expect({ ok: result.ok, blockers: session.blockers, status: session.status, viaRequest }).toEqual({ ok: true, blockers: [], status: expect.stringMatching(/^(confirmed|requested)$/), viaRequest: null });
  });
});

describe("a finish-your-booking reminder", () => {
  // P2-079. Before the repair: the stale sweep marks the session "abandoned" while the reminder's link is still open; every change is accepted but confirm answers ok: false and no visit is made.
  it("lets the customer finish the booking while the link it sent is still open", async () => {
    process.env.EMAIL_PROVIDER = "mock";
    const s = await setup({ mailingAddress: "100 Congress Ave\nAustin, TX 78701" });
    await s.as.mutation(api.compliance.updateMessaging, { companyId: s.companyId, emailFromAddress: "hello@alpha.example", quietHours: null });
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Lee Park", kind: "home", email: "lee@example.com" });
    await s.t.run(async (ctx) => {
      await ctx.db.insert("contactPermissions", { companyId: s.companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "marketing", status: "granted", source: "web_form", recordedBy: { kind: "system" }, at: Date.now() });
    });

    // Day 0: the customer starts, picks a service, and walks away.
    const first = await begin(s);
    await contact(s.t, first, "lee@example.com");
    await toService(s, first);
    const sessionId = await s.t.run(async (ctx) => (await ctx.db.query("bookingSessions").collect())[0]!._id);

    // Day 5 (noon in Austin): the office sends the reminder. Its link is extended to three days from now.
    vi.setSystemTime(NOW + 5 * DAY + 6 * HOUR);
    expect(await s.as.mutation(api.bookingExperiences.sendRecovery, { companyId: s.companyId, sessionId })).toMatchObject({ status: "queued" });
    mockEmails.length = 0;
    await settle(s.t);
    const email = mockEmails.find((m) => m.to === "lee@example.com")!;
    const link = /\/b\/resume#(bk_[A-Za-z0-9_-]+)/.exec(email.text)![1]!;

    // Day 7 (noon in Austin): the routine sweep runs, then the customer opens the reminder (still inside its three days).
    vi.setSystemTime(NOW + 7 * DAY + 6 * HOUR);
    await s.t.mutation(internal.bookingOps.sweep, { now: Date.now() });
    const opened = await s.t.query(api.bookingSessions.view, { token: link });
    expect(opened.ended).toBe(false);
    const slots = (await s.t.query(api.bookingSessions.slots, { token: link, date: "2027-03-09" }))!;
    const slot = slots.find((x) => x.available)!;
    expect(await s.t.mutation(api.bookingSessions.chooseTime, { token: link, startsAt: slot.startsAt })).toMatchObject({ ok: true });
    await accept(s, link);
    const confirmed = await s.t.mutation(api.bookingSessions.confirm, { token: link });
    const after = await s.t.run(async (ctx) => ({ session: (await ctx.db.get(sessionId))!, jobs: await ctx.db.query("jobs").collect() }));
    expect({ ok: (confirmed as { ok: boolean }).ok, status: after.session.status, visits: after.jobs.length }).toEqual({ ok: true, status: "confirmed", visits: 1 });
  });
});

describe("a session marked abandoned while its link was open (before P2-079)", () => {
  it("is picked up again by the customer's next change and can be confirmed", async () => {
    const s = await setup();
    const token = await begin(s);
    await contact(s.t, token);
    await toService(s, token);
    const sessionId = await s.t.run(async (ctx) => {
      const session = (await ctx.db.query("bookingSessions").collect())[0]!;
      await ctx.db.patch(session._id, { status: "abandoned" });
      return session._id;
    });
    const slots = (await s.t.query(api.bookingSessions.slots, { token, date: "2027-03-09" }))!;
    const slot = slots.find((x) => x.available)!;
    expect(await s.t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt })).toMatchObject({ ok: true });
    await accept(s, token);
    const confirmed = await s.t.mutation(api.bookingSessions.confirm, { token });
    const after = await s.t.run(async (ctx) => ({ session: (await ctx.db.get(sessionId))!, jobs: await ctx.db.query("jobs").collect() }));
    expect({ ok: (confirmed as { ok: boolean }).ok, status: after.session.status, visits: after.jobs.length }).toEqual({ ok: true, status: "confirmed", visits: 1 });
  });
});

describe("times on the day the clocks change", () => {
  // P3-060. Before the repair: on Sunday March 14, 2027 (clocks go forward in Austin) no time at all is offered and the day shows as unavailable; the Sunday before offers 8:00 AM.
  it("offers the same 8:00 AM start on the day daylight saving time begins as on any other Sunday", async () => {
    const s = await setup();
    // The company and its cleaner work Sundays and Tuesdays, 8 to 6.
    const hours = [0, 2].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 18 * 60 }));
    await s.t.run(async (ctx) => ctx.db.patch(s.companyId, { businessSettings: { hours } }));
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: s.cleanerIds[0]!, windows: hours });
    const token = await begin(s);
    await contact(s.t, token);
    await toService(s, token);

    const ordinary = (await s.t.query(api.bookingSessions.slots, { token, date: "2027-03-07" }))!;
    const dst = (await s.t.query(api.bookingSessions.slots, { token, date: "2027-03-14" }))!;
    const days = (await s.t.query(api.bookingSessions.days, { token }))!;
    expect({
      ordinary: ordinary[0] ? { label: ordinary[0].label, available: ordinary[0].available } : null,
      dst: dst[0] ? { startsAt: dst[0].startsAt, label: dst[0].label, available: dst[0].available } : null,
      dstDayOpen: days.days.find((d) => d.date === "2027-03-14")?.available,
    }).toEqual({
      ordinary: { label: "8:00 AM", available: true },
      // 8:00 AM CDT is 13:00 UTC.
      dst: { startsAt: Date.UTC(2027, 2, 14, 13), label: "8:00 AM", available: true },
      dstDayOpen: true,
    });
  });
});

describe("a prospect's email", () => {
  // P4-087. Before the repair: an address with a stray space (as a booking tool may send it) made a second prospect.
  it("with a stray space finds the person already known", async () => {
    const t = start();
    const result = await t.run(async (ctx) => {
      const first = await upsertProspect(ctx, { email: "Lee@Example.com", name: "Lee Park" });
      const again = await upsertProspect(ctx, { email: " lee@example.com ", phone: "+15125550123" });
      return { created: again.created, same: again.prospect._id === first.prospect._id, rows: (await ctx.db.query("prospects").collect()).length };
    });
    expect(result).toEqual({ created: false, same: true, rows: 1 });
  });
});
