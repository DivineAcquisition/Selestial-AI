/**
 * @vitest-environment edge-runtime
 *
 * Platform review (P2-095, P3-077, P3-078, P3-079, P3-080, P3-081, P4-095): booking and operations. A new link for a
 * lost phone closes its checklist and photo links, focused links leave out the way in, the value report counts only
 * the cleaner's own acceptances, "Send again" never asks for payment before the agreement can be signed, required
 * property details follow the property's kind, offered times count only cleaners who serve the property, and an
 * address the map couldn't place goes to the team. Each test failed before its repair. Fakes only: the geocoder is
 * stubbed and email goes to the mock outbox.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor, PHONES, setup as dispatchSetup } from "../tests/dispatchHarness";
import { company, dispatchCleaner, dispatchJob, JOB_END, JOB_START, NOW, readyMessaging, refusal, start, type T } from "../tests/harness";
import { mockEmails } from "./lib/messaging/email";
import { homeSpec, publish as publishSales } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { payToken } from "./lib/finance/payLinks";
import { blankSpec, type Spec } from "./lib/services/spec";
import { choosePayLater, PAY_LATER } from "../tests/payLater";

const MINUTE = 60_000;
const DAY = 86_400_000;

type S = Awaited<ReturnType<typeof dispatchSetup>>;
type As = Awaited<ReturnType<typeof company>>["as"];

/** A visit with a checklist, accepted by Lena through her texted offer link; the checklist text goes out on acceptance. */
async function acceptedWithChecklist(s: S, fields: { instructions?: string } = {}) {
  await s.autonomous();
  const jobId = fields.instructions
    ? await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "3 bed, 2 bath standard clean", startsAt: JOB_START, endsAt: JOB_END, priceCents: 16000, instructions: fields.instructions })
    : await dispatchJob(s.as, s.companyId, s.place, {});
  await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId, items: [{ label: "Kitchen counters" }, { label: "Bathroom mirror" }] });
  await flush(s.t);
  const answer = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
  await flush(s.t);
  const assignmentId = (await s.job(jobId)).assignments.find((row) => row.status === "accepted")!._id;
  return { jobId, jobToken: answer.jobToken!, assignmentId, checklistToken: linkFor(PHONES.Lena, "checklist") };
}

describe("focused cleaner links", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  // P2-095. Before the repair: issuing a new link for a cleaner who lost their phone closed only the job link. The
  // checklist and photo links on the lost phone still showed the visit and could check in and report it done.
  it("closes the lost phone's checklist link when the office issues the cleaner a new link", async () => {
    const s = await dispatchSetup();
    const a = await acceptedWithChecklist(s);
    // Lena loses her phone. The office issues her a new link, as the link tests describe.
    await s.as.mutation(api.dispatchOps.reissueLink, { companyId: s.companyId, assignmentId: a.assignmentId });
    await flush(s.t);
    expect(await s.t.query(api.links.job, { token: a.jobToken })).toMatchObject({ state: "ended", detail: null });
    // The checklist link on the lost phone should be just as dead.
    vi.setSystemTime(JOB_START);
    expect(await s.t.query(api.links.job, { token: a.checklistToken })).toMatchObject({ state: "ended", detail: null });
    expect(await refusal(s.t.mutation(api.links.checkInJob, { token: a.checklistToken }))).toMatch(/no longer active/);
  });

  // P4-095. Before the repair: checklist and photo links, meant to leave out the way in, returned the visit's
  // instructions, where the access notes and the online booking's access answers are written.
  it("does not show the way in on the checklist link through the visit's instructions", async () => {
    const s = await dispatchSetup();
    const a = await acceptedWithChecklist(s, { instructions: "Booked online.\nGate code: 4471. Key in the lockbox by the side door." });
    // The full job link shows it, as designed.
    expect((await s.t.query(api.links.job, { token: a.jobToken })).detail?.instructions).toContain("4471");
    const page = await s.t.query(api.links.job, { token: a.checklistToken });
    expect(page.detail).toMatchObject({ accessInstructions: null, estimatedPay: null });
    expect(JSON.stringify(page.detail)).not.toContain("4471");
  });
});

describe("the Owner's value report", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  // P3-081. Before the repair: the value report counted every accepted offer as "a cleaner accepted the offer through
  // their own link", including a yes the office recorded for the cleaner, and claimed hours for it.
  it("does not count a visit the office staffed by hand as staffed by a cleaner's link", async () => {
    const s = await dispatchSetup();
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    await flush(s.t);
    const assignmentId = await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId, cleanerId: s.cleaners.Rosa, respondBy: JOB_START - 60 * MINUTE, payCents: 8000 });
    // Rosa says yes on the phone; the office records it for her. No link was used.
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId, answer: "accepted" });
    await flush(s.t);
    const report = await s.as.query(api.valueReport.view, { companyId: s.companyId, from: JOB_START - 7 * DAY, to: JOB_END + DAY });
    expect(report.work.find((row) => row.key === "visits_staffed")!.count).toBe(0);
  });
});

// ── The internal booking ─────────────────────────────────────────────────────────────────────────

describe("the internal booking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ACTION_LINK_SECRET;
    delete process.env.EMAIL_PROVIDER;
  });

  async function draftFor(as: As, companyId: Id<"companies">, key: string, place: { kind: "home" | "short_term_rental"; postalCode: string }, body: Record<string, unknown> = {}) {
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: place.kind, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: place.postalCode } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
    const { revision } = await as.mutation(api.sales.saveDraft, {
      companyId,
      draftId,
      revision: 0,
      body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "deposit", depositCents: 5000 }, ...body },
    });
    return { customerId, propertyId, draftId, revision };
  }

  // P3-077. Before the repair: "Send again" on a booking whose agreement hadn't been sent asked the customer to pay
  // through a link that refuses payment until the agreement is signed, and no signing link had gone.
  it("does not ask the customer to pay through a link that refuses payment until an agreement they never got is signed", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    // Email is set up to send, as in tests/salesHarness.ts agentSetup.
    await readyMessaging(t, companyId, "Alpha Cleaning");
    await t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").collect()).find((row) => row.companyId === companyId)!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@alpha.example" } });
    });
    mockEmails.length = 0;
    const key = await publishSales(as, companyId, homeSpec());
    await dispatchCleaner(as, companyId, "Cleaner 1");
    const { customerId, draftId, revision } = await draftFor(as, companyId, key, { kind: "home", postalCode: "78701" }, { agreement: { required: true, docType: "one_time_residential" } });
    await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Agreed when booking." });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const before = await as.query(api.bookings.get, { companyId, bookingId });
    expect(before.booking.requirements.agreement.state).toBe("to_send");
    expect(before.booking.requirements.payment.state).toBe("awaiting");
    const invoice = (await t.run((ctx) => ctx.db.get(before.booking.invoiceId!)))!;
    // The pay link the message carries refuses payment until the agreement is signed.
    expect((await t.query(api.pay.view, { token: (await payToken(invoice))! }))!.agreementNeeded).toMatch(/sign the service agreement first, from the separate link the company sent you/);

    await as.mutation(api.bookings.resend, { companyId, bookingId }).catch(() => null);
    await flush(t);
    // No signing link was ever sent, so nothing should ask the customer to pay yet.
    const delivered = mockEmails.filter((row) => /please pay/.test(JSON.stringify(row)));
    expect(delivered.map((row) => ({ to: row.to, result: row.result, text: JSON.stringify(row).match(/please pay[^"]*?https?:\/\/[^\s"\\]+/)?.[0] ?? null }))).toEqual([]);
  });

  // P3-078. Before the repair: the details a booking needs followed the customer's kind, not the property's, so a
  // short-term rental under a home customer booked with no checkout or next check-in, and no "must finish by".
  it("requires an STR's checkout and next check-in before booking it, whatever the customer's kind", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publishSales(as, companyId, homeSpec());
    await dispatchCleaner(as, companyId, "Cleaner 1");
    const { draftId, revision } = await draftFor(as, companyId, key, { kind: "short_term_rental", postalCode: "78701" }, { payment: { policy: "after_service" } });
    expect(await refusal(as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false }))).toMatch(/checkout time, next check-in time/);
  });

  // P3-079. Before the repair: the internal booking's times counted every free cleaner, including ones who don't work
  // in the property's ZIP code (or lack the service's skills), whom Dispatch would never ask.
  it("does not offer a time no cleaner who serves the property's ZIP can take", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publishSales(as, companyId, homeSpec());
    // The only cleaner works 78701. The customer's home is in 78702.
    await dispatchCleaner(as, companyId, "Cleaner 1", { areas: ["78701"] });
    const { draftId } = await draftFor(as, companyId, key, { kind: "home", postalCode: "78702" });
    const day = await as.query(api.salesTimes.day, { companyId, draftId, date: "2027-03-02" });
    if (!day.ready) throw new Error("times expected");
    const nine = day.slots.find((slot) => slot.minute === 9 * 60)!;
    expect(nine.state).not.toMatch(/^(fits|tight)$/);
  });
});

// ── The online booking page's coverage check ─────────────────────────────────────────────────────

const SECRET = "public-form-secret-for-tests-0123456789";
const OFFICE = { id: "main-office", label: "Main office", address: "100 Congress Ave, Austin, TX", lat: 30.2672, lng: -97.7431, miles: 10 };

function publicSpec(): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "Kitchen, bathrooms and living areas.",
    included: [{ id: "counters", label: "Wipe counters", section: "Kitchen", requiresPhoto: false }],
    excluded: ["Inside the oven"],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
    addOns: [],
    team: { crewSize: 1, maxCrew: 3, maxVisitMinutes: 360, skills: [], arrivalWindowMinutes: 60 },
  };
}

async function publicBookingCompany(t: T) {
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
  const notice = { required: false, note: "" };
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: "residential", spec: publicSpec(), origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  const serviceKey = (await as.query(api.services.service, { companyId, serviceId })).service.key as string;
  await dispatchCleaner(as, companyId, "Cleaner 1");
  const rules = await as.query(api.bookingExperiences.rules, { companyId });
  await as.mutation(api.bookingExperiences.saveRules, {
    companyId,
    expectedRevision: rules.revision,
    handle: "alpha-clean",
    profile: { displayName: "Alpha Cleaning", phone: "(512) 555-0100", email: "hello@alpha.example", website: "alpha.example", brandColor: "#1f6feb", accentColor: "#8e5bff" },
    scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
    paymentPolicies: [PAY_LATER],
    agreements: [],
  } as never);
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Home cleaning" });
  await choosePayLater(t, experienceId);
  const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
  await as.mutation(api.bookingExperiences.publish, { companyId, experienceId, expectedRevision: got.experience.draftRevision });
  return { as, companyId, serviceKey, slug: (await as.query(api.bookingExperiences.get, { companyId, experienceId })).experience.slug };
}

/** The Census geocoder, faked: one street is found inside the coverage circle, any other street is not found. */
function fakeCensus(found: Record<string, { lat: number; lng: number }>) {
  return vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    if (url.hostname !== "geocoding.geo.census.gov") throw new Error(`unexpected request to ${url.hostname}`);
    const address = url.searchParams.get("address") ?? "";
    const street = Object.keys(found).find((line1) => address.startsWith(line1));
    const matches = street ? [{ matchedAddress: address.toUpperCase(), coordinates: { x: found[street]!.lng, y: found[street]!.lat } }] : [];
    return new Response(JSON.stringify({ result: { addressMatches: matches } }), { status: 200, headers: { "content-type": "application/json" } });
  });
}

describe("coverage on the online booking page", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.PUBLIC_FORM_SECRET = SECRET;
    process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
    process.env.LINK_ORIGIN = "https://link.selestial.test";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    for (const name of ["PUBLIC_FORM_SECRET", "ACTION_LINK_SECRET", "LINK_ORIGIN"]) delete process.env[name];
  });

  // P3-080. Before the repair: changing the address to one the map couldn't place kept the first address's "in the
  // area" answer, so the visit booked outright instead of going to the team for an area check.
  it("does not book an address it could not place inside its coverage circle", async () => {
    vi.stubGlobal("fetch", fakeCensus({ "12 Elm St": { lat: 30.27, lng: -97.74 } }));
    const t = start();
    const c = await publicBookingCompany(t);
    const view = await c.as.query(api.coverage.view, { companyId: c.companyId });
    await c.as.mutation(api.coverage.save, { companyId: c.companyId, expectedRevision: view.revision, serviceAreas: [], excludedAreas: [], radii: [OFFICE] });

    const started = await t.mutation(api.bookingPublic.start, { secret: SECRET, handle: "alpha-clean", slug: c.slug, postalCode: "78701", attribution: { source: "google", medium: "cpc", campaign: "spring", referrer: "", landing: "/b/alpha-clean/home" }, visitorKey: "visitor-1" });
    const token = started.token!;
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: "dana@example.com", phone: "(512) 555-0199", textOk: false });
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
    const slot = (await t.query(api.bookingSessions.slots, { token, date: "2027-03-02" }))!.find((row) => row.available)!;
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt });
    const quoted = await t.query(api.bookingSessions.view, { token });
    if (quoted.ended) throw new Error("ended");
    await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quoted.quote!.inputHash, grandTotalCents: quoted.quote!.grandTotalCents! });

    // First address: found inside the circle.
    await t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, answers: { pets: "No pets", access: "Key under the mat" } });
    await flush(t);
    const session = async () => t.run(async (ctx) => (await ctx.db.query("bookingSessions").collect())[0]!);
    expect((await session()).inArea).toBe(true);

    // The customer corrects the street, same ZIP. The geocoder can't find this one.
    await t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "9900 Nowhere Rd", city: "Austin", region: "TX", postalCode: "78701" }, answers: { pets: "No pets", access: "Key under the mat" } });
    await flush(t);
    expect((await session()).address?.line1).toBe("9900 Nowhere Rd");

    await t.mutation(api.bookingSessions.confirm, { token }).catch(() => null);
    const jobs = await t.run(async (ctx) => ctx.db.query("jobs").collect());
    expect({ inArea: (await session()).inArea, jobs: jobs.length }).toEqual({ inArea: undefined, jobs: 0 });
  });
});
