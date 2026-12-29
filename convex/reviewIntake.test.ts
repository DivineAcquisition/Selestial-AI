/** @vitest-environment edge-runtime */
/**
 * Platform review (P3-031 to P3-033, P4-036): online booking pages and conversion tracking. Booking needs a plan
 * with booking pages and an open page, a held time follows the visit's length, and Global Privacy Control stops
 * what goes to Meta. Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, refusal, start, TERMS, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { blankSpec, type Spec } from "./lib/services/spec";
import { choosePayLater, PAY_LATER } from "../tests/payLater";

const SECRET = "public-form-secret-for-tests-0123456789";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const notice = { required: false, note: "" };
const attribution = { source: "google", medium: "cpc", campaign: "spring", referrer: "https://www.google.com/", landing: "/b/alpha-clean/home" };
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

async function saveRules(as: As, companyId: Id<"companies">) {
  const current = await as.query(api.bookingExperiences.rules, { companyId });
  await as.mutation(api.bookingExperiences.saveRules, {
    companyId,
    expectedRevision: current.revision,
    handle: "alpha-clean",
    profile: { displayName: "Alpha Cleaning", phone: "(512) 555-0100", email: "hello@alpha.example", website: "alpha.example", brandColor: "#1f6feb", accentColor: "#8e5bff" },
    scheduling: { mode: "capacity" as const, noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
    paymentPolicies: [PAY_LATER],
    agreements: [],
  } as never);
}

async function setup(options: { kind?: "residential" | "commercial"; spec?: Spec; cleaners?: number } = {}) {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
  const serviceKey = await publishService(as, companyId, options.spec ?? homeSpec());
  for (let i = 0; i < (options.cleaners ?? 1); i += 1) await dispatchCleaner(as, companyId, `Cleaner ${i + 1}`);
  await saveRules(as, companyId);
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: options.kind ?? "residential", name: "Home cleaning" });
  await choosePayLater(t, experienceId);
  const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
  await as.mutation(api.bookingExperiences.publish, { companyId, experienceId, expectedRevision: got.experience.draftRevision });
  return { t, as, companyId, serviceKey, experienceId, slug: got.experience.slug as string };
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

async function toTime(s: Setup, token: string, bedrooms: number, pick?: (slots: { startsAt: number; available: boolean }[]) => { startsAt: number } | undefined) {
  await s.t.mutation(api.bookingSessions.setHome, { token, bedrooms, bathrooms: 1, halfBaths: 0 });
  await s.t.mutation(api.bookingSessions.selectService, { token, serviceKey: s.serviceKey, addOns: [], answers: {} });
  const slots = (await s.t.query(api.bookingSessions.slots, { token, date: TUESDAY }))!;
  const slot = pick ? pick(slots) : slots.find((x) => x.available);
  if (!slot) throw new Error("no slot");
  const chosen = await s.t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt });
  return { slot, chosen };
}

async function accept(s: Setup, token: string) {
  const v = await s.t.query(api.bookingSessions.view, { token });
  if (v.ended) throw new Error("ended");
  await s.t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: v.quote!.inputHash, grandTotalCents: v.quote!.grandTotalCents! });
  await s.t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, answers: { pets: "No pets", access: "Key under the mat" } });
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
  for (const name of ["PUBLIC_FORM_SECRET", "ACTION_LINK_SECRET", "LINK_ORIGIN"]) delete process.env[name];
});

describe("online booking pages", () => {
  it("a company on the Recruiter plan (no booking pages) can't take an online booking from a page published before", async () => {
    const s = await setup();
    // The company moved to Recruiter only: booking pages "aren't part of the Recruiter plan".
    await s.t.run(async (ctx) => ctx.db.patch(s.companyId, { plan: "recruiter" }));
    const page = await s.t.query(api.bookingPublic.page, { handle: "alpha-clean", slug: s.slug });
    const started = await s.t.mutation(api.bookingPublic.start, { secret: SECRET, handle: "alpha-clean", slug: s.slug, postalCode: "78701", attribution, visitorKey: "v-rec" }).catch((e: Error) => ({ refused: e.message }));
    if ("token" in started && started.token) {
      const token = started.token;
      await contact(s.t, token);
      await toTime(s, token, 2).catch(() => undefined);
      await accept(s, token).catch(() => undefined);
      await s.t.mutation(api.bookingSessions.confirm, { token }).catch(() => undefined);
      await settle(s.t);
    }
    const jobs = await s.t.run((ctx) => ctx.db.query("jobs").collect());
    expect({ pageShown: page !== null, visitsBooked: jobs.length }).toEqual({ pageShown: false, visitsBooked: 0 });
  });

  it("a page the Owner unpublished stops taking requests from sessions already open", async () => {
    const commercial = homeSpec({ ...blankSpec("commercial"), name: "Office cleaning", summary: "Offices.", category: "commercial", pricing: { method: "custom_quote", fromCents: 25000, laborMinutes: null } });
    const s = await setup({ kind: "commercial", spec: commercial });
    const token = await begin(s);
    await contact(s.t, token);
    await s.t.mutation(api.bookingSessions.selectService, { token, serviceKey: s.serviceKey, addOns: [], answers: {} });
    await s.t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "500 Main St", city: "Austin", region: "TX", postalCode: "78701" }, answers: { facility_type: "Office", operating_hours: "8 to 6 weekdays" } });
    // The Owner closes the page.
    await s.as.mutation(api.bookingExperiences.unpublish, { companyId: s.companyId, experienceId: s.experienceId });
    const answer = await refusal(s.t.mutation(api.bookingSessions.sendRequest, { token })).catch(() => "accepted");
    const made = await s.t.run(async (ctx) => ({ tasks: (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("booking-request:")).length, customers: (await ctx.db.query("customers").collect()).length }));
    expect({ answer, ...made }).toEqual({ answer: "This booking page has been closed. Please contact the company.", tasks: 0, customers: 0 });
  });

  it("a page of a company Selestial suspended takes no booking requests", async () => {
    const commercial = homeSpec({ ...blankSpec("commercial"), name: "Office cleaning", summary: "Offices.", category: "commercial", pricing: { method: "custom_quote", fromCents: 25000, laborMinutes: null } });
    const s = await setup({ kind: "commercial", spec: commercial });
    const token = await begin(s);
    await contact(s.t, token);
    await s.t.mutation(api.bookingSessions.selectService, { token, serviceKey: s.serviceKey, addOns: [], answers: {} });
    await s.t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "500 Main St", city: "Austin", region: "TX", postalCode: "78701" }, answers: { facility_type: "Office", operating_hours: "8 to 6 weekdays" } });
    await s.t.run(async (ctx) => ctx.db.patch(s.companyId, { suspendedAt: Date.now() }));
    await s.t.mutation(api.bookingSessions.sendRequest, { token }).catch(() => undefined);
    const tasks = (await s.t.run((ctx) => ctx.db.query("tasks").collect())).filter((row) => row.key?.startsWith("booking-request:"));
    expect(tasks).toHaveLength(0);
  });

  it("a bigger home chosen after a time is held reserves the whole longer visit, so the one cleaner isn't booked twice", async () => {
    const s = await setup({ cleaners: 1 });
    const a = await begin(s, "a");
    await contact(s.t, a, "a@example.com");
    const { slot } = await toTime(s, a, 2);
    // Back to the size step: a 6-bedroom home (two and a half more hours on site).
    await s.t.mutation(api.bookingSessions.setHome, { token: a, bedrooms: 6, bathrooms: 1, halfBaths: 0 });
    const va = await s.t.query(api.bookingSessions.view, { token: a });
    if (va.ended) throw new Error("ended");
    const visitEnds = slot.startsAt + (va.quote!.windowMinutes + va.quote!.elapsedMinutes) * 60_000;
    // A second customer looks at the same day.
    const b = await begin(s, "b");
    await contact(s.t, b, "b@example.com");
    await s.t.mutation(api.bookingSessions.setHome, { token: b, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await s.t.mutation(api.bookingSessions.selectService, { token: b, serviceKey: s.serviceKey, addOns: [], answers: {} });
    const offered = (await s.t.query(api.bookingSessions.slots, { token: b, date: TUESDAY }))!;
    const overlapping = offered.filter((x) => x.available && x.startsAt >= slot.startsAt && x.startsAt < visitEnds);
    // If one is offered, B takes it. Then both customers finish and confirm.
    if (overlapping.length) await s.t.mutation(api.bookingSessions.chooseTime, { token: b, startsAt: overlapping[0].startsAt });
    await accept(s, a);
    await s.t.mutation(api.bookingSessions.confirm, { token: a });
    if (overlapping.length) {
      await accept(s, b);
      await s.t.mutation(api.bookingSessions.confirm, { token: b });
    }
    await settle(s.t);
    const jobs = (await s.t.run((ctx) => ctx.db.query("jobs").collect())).sort((x, y) => x.startsAt - y.startsAt);
    const doubleBooked = jobs.length === 2 && jobs[1].startsAt < jobs[0].endsAt;
    expect({ offeredInsideTheLongerVisit: overlapping.map((x) => new Date(x.startsAt).toISOString()), visitsBooked: jobs.length, oneCleanerDoubleBooked: doubleBooked }).toEqual({ offeredInsideTheLongerVisit: [], visitsBooked: 1, oneCleanerDoubleBooked: false });
  });
});

// ── Acquisition: the advertising choice that reaches Meta ─────────────────────────────────────────

describe("conversion events and the visitor's privacy signal", () => {
  const TOKEN = "EAAtest_only_not_a_real_token_0123456789";
  let metaCalls: string[] = [];
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  let navigatorBefore: PropertyDescriptor | undefined;
  function jar() {
    const cookies = new Map<string, string>();
    return {
      get cookie() {
        return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
      },
      set cookie(text: string) {
        const [pair, ...attrs] = text.split(/;\s*/);
        const [name, value] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
        if (attrs.some((attr) => /^max-age=0$/i.test(attr))) cookies.delete(name);
        else cookies.set(name, value);
      },
    };
  }
  const setNavigator = (gpc: boolean) => Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 (Macintosh) Safari/605.1.15", globalPrivacyControl: gpc }, configurable: true });

  beforeEach(async () => {
    process.env.META_PIXEL_ID = "1234567890123";
    process.env.META_CONVERSIONS_API_ACCESS_TOKEN = TOKEN;
    process.env.META_CONVERSIONS_API_ENABLED = "1";
    process.env.META_TEST_EVENT_CODE = "TEST123";
    process.env.NEXT_PUBLIC_ATTRIBUTION_COOKIE = "1";
    metaCalls = [];
    const { setMetaTransportForTests } = await import("./lib/meta/capi");
    setMetaTransportForTests(((_input: RequestInfo | URL, init?: RequestInit) => {
      metaCalls.push(String(init?.body ?? ""));
      return Promise.resolve(new Response(JSON.stringify({ events_received: 1, fbtrace_id: "trace" }), { status: 200 }));
    }) as typeof fetch);
    navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    g.document = jar();
    g.window = { location: { protocol: "https:", hostname: "www.selestial.io" } };
    setNavigator(false);
  });
  afterEach(async () => {
    for (const key of ["META_PIXEL_ID", "META_CONVERSIONS_API_ACCESS_TOKEN", "META_CONVERSIONS_API_ENABLED", "META_TEST_EVENT_CODE", "NEXT_PUBLIC_ATTRIBUTION_COOKIE"]) delete process.env[key];
    const { setMetaTransportForTests } = await import("./lib/meta/capi");
    setMetaTransportForTests(null);
    delete g.document;
    delete g.window;
    if (navigatorBefore) Object.defineProperty(globalThis, "navigator", navigatorBefore);
    else delete (globalThis as { navigator?: unknown }).navigator;
  });

  it("sends nothing to Meta for an Owner whose browser now has Global Privacy Control on", async () => {
    const { journeyArgs, rememberCampaign } = await import("../src/lib/attribution/browser");
    // Weeks ago, on the public site, the visitor accepted advertising and arrived from an ad.
    (g.document as { cookie: string }).cookie = "_fbp=fb.1.1700000000000.1234567890; Path=/";
    rememberCampaign({ pathname: "/recruiter", search: "?utm_source=fb&utm_medium=paid_social&utm_campaign=selestial_recruiter_39&fbclid=IwAR2F4-dbP0l7Mn1IawQQ", analytics: true, advertising: true, trackable: true });
    // Since then they switched Global Privacy Control on, which "turns advertising off, even if everything is
    // accepted" (docs/foundation/04-trust.md). They sign up in the workspace.
    setNavigator(true);
    const journey = journeyArgs();
    const t = start();
    const as = t.withIdentity({ subject: "gpc-owner", email: "gpc-owner@example.com", emailVerified: true, name: "gpc-owner", issuer: "https://clerk.selestial.test", tokenIdentifier: "https://clerk.selestial.test|gpc-owner" });
    await as.mutation(api.companies.create, { acceptTerms: TERMS, name: "GPC Cleaning", timezone: "America/Chicago", journey: journey as never });
    await settle(t);
    const events = await t.run((ctx) => ctx.db.query("metaEvents").collect());
    expect({ statuses: events.map((row) => row.status), sentToMeta: metaCalls.length }).toEqual({ statuses: ["suppressed_consent"], sentToMeta: 0 });
  });
});
