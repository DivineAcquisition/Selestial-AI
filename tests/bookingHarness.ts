/**
 * Two cleaning companies that take bookings online, for the booking tests and the booking journey in a browser:
 *
 *  - Alpha Cleaning (account name "Alpha Cleaning Holdings LLC"), blue, paid through its own Stripe account;
 *  - Beta Bright (account name "Beta Holdings LLC"), green, paid through its own Square account.
 *
 * Both sell the same $140 clean for a two-bedroom home, so an amount says which rule produced it. Everything here is
 * made up. Stripe and Square are the stand-ins in tests/fakeStripe.ts and tests/fakeSquare.ts: no request leaves the
 * machine, and a payment through them is never evidence of a real provider's.
 */
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { Definition } from "../convex/lib/booking/definition";
import type { PaymentPolicy } from "../convex/lib/booking/schema";
import { blankSpec, type Spec } from "../convex/lib/services/spec";
import type { fakeSquare } from "./fakeSquare";
import type { fakeStripe } from "./fakeStripe";
import { company, dispatchCleaner, type T } from "./harness";
import { DEFAULT_DEPOSIT } from "../convex/lib/booking/settings";
import { choosePayLater, PAY_LATER } from "./payLater";

export const PUBLIC_SECRET = "public-form-secret-for-tests-0123456789";
export const BOOKING_ENV: Record<string, string> = {
  PUBLIC_FORM_SECRET: PUBLIC_SECRET,
  ACTION_LINK_SECRET: "test-only-secret-for-action-links-0123456789",
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_PUBLISHABLE_KEY: "pk_test_fake",
  STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_booking_tests",
  SQUARE_APPLICATION_ID: "sandbox-sq0idb-TESTAPPLICATION0001",
  SQUARE_APPLICATION_SECRET: "sandbox-sq0csb-test-secret",
  SQUARE_WEBHOOK_SIGNATURE_KEY: "square-webhook-signature-key-for-tests",
  MAILBOX_TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1))),
  APP_ORIGIN: "https://app.selestial.test",
  LINK_ORIGIN: "https://link.selestial.test",
  CONVEX_SITE_URL: "https://test-backend.convex.site",
};

/** Fourteen tasks in four rooms, one exclusion, and an oven clean sold by the oven. */
export const TASKS: [section: string, label: string][] = [
  ["Kitchen", "Wipe counters"], ["Kitchen", "Clean the sink"], ["Kitchen", "Wipe the stovetop"], ["Kitchen", "Wipe cabinet fronts"], ["Kitchen", "Empty the trash"],
  ["Bathrooms", "Scrub the shower"], ["Bathrooms", "Clean the toilet"], ["Bathrooms", "Polish mirrors"], ["Bathrooms", "Wipe the vanity"],
  ["Bedrooms", "Make beds"], ["Bedrooms", "Dust surfaces"], ["Bedrooms", "Vacuum floors"],
  ["Living areas", "Dust shelves"], ["Living areas", "Mop hard floors"],
];

export function cleanSpec(patch: Partial<Spec> = {}): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "Kitchen, bathrooms, bedrooms and living areas.",
    included: TASKS.map(([section, label], i) => ({ id: `task-${i + 1}`, label, section, requiresPhoto: false })),
    excluded: ["Exterior windows"],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 90, perBedroomMinutes: 15, perBathroomMinutes: 15, perHalfBathMinutes: 15 },
    addOns: [{ id: "oven", label: "Inside the oven", priceCents: 2500, per: "item", itemWord: "oven", laborMinutes: 15, maxQuantity: 3 }],
    team: { crewSize: 1, maxCrew: 3, maxVisitMinutes: 480, skills: [], arrivalWindowMinutes: 60 },
    ...patch,
  };
}

/** The first operator's own deep clean: priced by size, two people, and it asks the size and the way in again. */
export function deepSpec(more: Spec["questions"] = []): Spec {
  return cleanSpec({
    name: "Deep clean", addOns: [],
    pricing: { method: "size_bands", unit: "sq_ft", bands: [{ from: 0, to: 1000, amountCents: 22000, laborMinutes: 180 }, { from: 1000, to: 2000, amountCents: 30000, laborMinutes: 240 }] },
    team: { crewSize: 2, maxCrew: 3, maxVisitMinutes: 480, skills: [], arrivalWindowMinutes: 60 },
    questions: [
      { id: "home-size", label: "Home size (sq ft)", kind: "number", required: true, options: [], walkthroughIf: null },
      { id: "condition", label: "How would you describe the home's condition", kind: "choice", required: false, options: ["Kept up", "Heavy build-up"], walkthroughIf: { equals: "Heavy build-up" } },
      { id: "way-in", label: "How will the crew get in", kind: "text", required: true, options: [], walkthroughIf: null },
      ...more,
    ],
  });
}

type As = ReturnType<T["withIdentity"]>;
export type BookingCompany = { as: As; companyId: Id<"companies">; experienceId: Id<"bookingExperiences">; serviceKey: string; handle: string; slug: string; name: string };

const notice = { required: false, note: "" };
async function publishService(as: As, companyId: Id<"companies">, spec: Spec): Promise<string> {
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  const catalog = await as.query(api.services.catalog, { companyId });
  return catalog.services.find((s: { id: Id<"services"> }) => s.id === serviceId)!.key as string;
}

export async function saveRules(c: Pick<BookingCompany, "as" | "companyId">, patch: Record<string, unknown>) {
  const now = await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId });
  // The logo's address is for the screen; the saved profile holds the file.
  const profile = Object.fromEntries(Object.entries(now.profile).filter(([name, value]) => name !== "logoUrl" && value !== undefined));
  await c.as.mutation(api.bookingExperiences.saveRules, { companyId: c.companyId, expectedRevision: now.revision, handle: now.handle ?? undefined, profile, scheduling: now.scheduling, paymentPolicies: now.paymentPolicies, agreements: now.agreements, ...patch } as never);
}

export async function editForm(c: Pick<BookingCompany, "as" | "companyId" | "experienceId">, change: (def: Definition) => void, publish = true) {
  const got = await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId });
  const definition = structuredClone(got.draft) as Definition;
  change(definition);
  await c.as.mutation(api.bookingExperiences.saveDraft, { companyId: c.companyId, experienceId: c.experienceId, expectedRevision: got.experience.draftRevision, definition });
  if (publish) await publishForm(c);
}

export async function publishForm(c: Pick<BookingCompany, "as" | "companyId" | "experienceId">) {
  const got = await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId });
  return c.as.mutation(api.bookingExperiences.publish, { companyId: c.companyId, experienceId: c.experienceId, expectedRevision: got.experience.draftRevision });
}

export async function saveCoverage(c: Pick<BookingCompany, "as" | "companyId">, coverage: { serviceAreas?: string[]; excludedAreas?: string[]; radii?: { id: string; label: string; lat: number; lng: number; miles: number }[] }) {
  const now = await c.as.query(api.coverage.view, { companyId: c.companyId });
  await c.as.mutation(api.coverage.save, { companyId: c.companyId, expectedRevision: now.revision, serviceAreas: coverage.serviceAreas ?? [], excludedAreas: coverage.excludedAreas ?? [], radii: coverage.radii ?? [] });
}

/** What a policy asks for, chosen on the form and published. `null` is "pay after the visit", which these companies allow. */
export async function choosePolicy(c: BookingCompany, policy: PaymentPolicy | null) {
  if (policy) {
    const now = await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId });
    await saveRules(c, { paymentPolicies: [...now.paymentPolicies.filter((p) => p.id !== policy.id && p.id !== DEFAULT_DEPOSIT.id), policy] });
  }
  await editForm(c, (def) => {
    def.behavior.paymentPolicyId = policy?.id ?? PAY_LATER.id;
  });
}

type CompanyInput = { owner: string; account: string; name: string; handle: string; color: string; phone: string; spec?: Spec; areas?: string[]; cleaners?: number; everyDay?: boolean; /** The payment before the address, as a new form has it. Off: the Owner wants the details first. */ payFirst?: boolean };
export async function bookingCompany(t: T, input: CompanyInput): Promise<BookingCompany> {
  const { as, companyId } = await company(t, input.owner, input.account);
  await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
  const serviceKey = await publishService(as, companyId, input.spec ?? cleanSpec());
  const areas = input.areas ?? ["02108", "02109", "02111"];
  for (let i = 0; i < (input.cleaners ?? 2); i += 1) {
    const cleanerId = await dispatchCleaner(as, companyId, `Cleaner ${i + 1}`, { areas });
    if (input.everyDay) await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 7 * 60, endMinute: 20 * 60 })) });
  }
  await saveRules({ as, companyId }, {
    handle: input.handle,
    profile: { displayName: input.name, phone: input.phone, email: `hello@${input.handle}.example`, brandColor: input.color, accentColor: input.color },
    scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
    paymentPolicies: [PAY_LATER],
  });
  await saveCoverage({ as, companyId }, { serviceAreas: ["02108", "02109"], excludedAreas: ["02110"] });
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Home cleaning" });
  await choosePayLater(t, experienceId);
  if (!input.payFirst) {
    await t.run(async (ctx) => {
      const { draft } = (await ctx.db.get(experienceId))!;
      await ctx.db.patch(experienceId, { draft: { ...draft, behavior: { ...draft.behavior, detailsTiming: "before_payment" } } });
    });
  }
  const base = { as, companyId, experienceId, serviceKey, handle: input.handle, name: input.name };
  await publishForm(base);
  const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
  return { ...base, slug: got.experience.slug };
}

export const ALPHA: CompanyInput = { owner: "owner-alpha", account: "Alpha Cleaning Holdings LLC", name: "Alpha Cleaning", handle: "alpha-clean", color: "#1f5fbf", phone: "(617) 555-0100" };
export const BETA: CompanyInput = { owner: "owner-beta", account: "Beta Holdings LLC", name: "Beta Bright", handle: "beta-bright", color: "#0f7a4f", phone: "(617) 555-0200" };

/** Connects the company's own Stripe account at the stand-in. `settle` lets the scheduled calls finish. */
export async function connectStripe(c: BookingCompany, stripe: ReturnType<typeof fakeStripe>, settle: () => Promise<unknown>): Promise<string> {
  const before = new Set(stripe.state.accounts.keys());
  await c.as.mutation(api.financeStripe.connect, { companyId: c.companyId });
  await settle();
  const accountId = [...stripe.state.accounts.keys()].find((id) => !before.has(id))!;
  stripe.activate(accountId);
  await c.as.mutation(api.financeStripe.refreshAccount, { companyId: c.companyId });
  await settle();
  return accountId;
}

/** Connects the company's own Square account at the stand-in and chooses it for online payments. */
export async function connectSquare(t: T, c: BookingCompany, square: ReturnType<typeof fakeSquare>, settle: () => Promise<unknown>, merchant = "MERCHANT-BETA") {
  square.addMerchant(merchant, c.name);
  const { url } = await c.as.mutation(api.financeSquare.startConnect, { companyId: c.companyId });
  const state = new URL(url).searchParams.get("state")!;
  const back = await t.fetch(`/oauth/square/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(square.authorize(merchant))}`);
  await c.as.mutation(api.financeSquare.confirmConnect, { companyId: c.companyId, token: new URL(back.headers.get("Location")!).searchParams.get("t")! });
  await settle();
  await c.as.mutation(api.financeSquare.chooseLocation, { companyId: c.companyId, locationId: `${merchant}-LOC1` });
  const preview = await c.as.query(api.finance.providerPreview, { companyId: c.companyId, provider: "square" });
  await c.as.mutation(api.finance.setPaymentProvider, { companyId: c.companyId, provider: "square", bindsTo: preview.bindsTo });
}

// ── A customer ───────────────────────────────────────────────────────────────────────────────────────

const attribution = { source: "", medium: "", campaign: "", referrer: "", landing: "/b" };
export async function startBooking(t: T, c: BookingCompany, postalCode = "02108", visitorKey = `visitor-${c.handle}`): Promise<string> {
  const started = await t.mutation(api.bookingPublic.start, { secret: PUBLIC_SECRET, handle: c.handle, slug: c.slug, postalCode, attribution, visitorKey });
  if (!started.token) throw new Error(`refused: ${started.refused}`);
  return started.token;
}

export async function see(t: T, token: string) {
  const view = await t.query(api.bookingSessions.view, { token });
  if (view.ended) throw new Error("ended");
  return view;
}

export const ADDRESS = { line1: "12 Beacon St", city: "Boston", region: "MA", postalCode: "02108" };

/** Contact, home, service, the first open time and accepting the price. Stops before the details. */
export async function toAccepted(t: T, c: BookingCompany, token: string, options: { addOns?: { id: string; quantity: number }[]; email?: string } = {}) {
  await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: options.email ?? "dana@example.com", phone: "(617) 555-0199", textOk: false });
  await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
  await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: options.addOns ?? [], answers: {} });
  await pickTime(t, token);
  await accept(t, token);
}

export async function pickTime(t: T, token: string) {
  const days = await t.query(api.bookingSessions.days, { token });
  const date = days!.days.find((d) => d.available)!.date;
  const slot = (await t.query(api.bookingSessions.slots, { token, date }))!.find((x) => x.available)!;
  const chosen = await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt });
  if (!("ok" in chosen) || !chosen.ok) throw new Error(JSON.stringify(chosen));
  return slot;
}

export async function accept(t: T, token: string) {
  const { quote } = await see(t, token);
  const result = await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quote!.inputHash, grandTotalCents: quote!.grandTotalCents!, dueNowCents: quote!.dueNowCents });
  if (!("ok" in result) || !result.ok) throw new Error(JSON.stringify(result));
}

export async function giveDetails(t: T, token: string, address: typeof ADDRESS = ADDRESS) {
  return t.mutation(api.bookingSessions.setDetails, { token, address, answers: { pets: "No pets", access: "Key under the mat, code 4471" } });
}

export async function records(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => ({
    jobs: (await ctx.db.query("jobs").collect()).filter((r) => r.companyId === companyId),
    invoices: (await ctx.db.query("invoices").collect()).filter((r) => r.companyId === companyId),
    payments: (await ctx.db.query("payments").collect()).filter((r) => r.companyId === companyId),
    tasks: (await ctx.db.query("tasks").collect()).filter((r) => r.companyId === companyId),
    holds: (await ctx.db.query("bookingHolds").collect()).filter((r) => r.companyId === companyId),
    messages: (await ctx.db.query("messages").collect()).filter((r) => r.companyId === companyId),
    sessions: (await ctx.db.query("bookingSessions").collect()).filter((r) => r.companyId === companyId),
    properties: (await ctx.db.query("properties").collect()).filter((r) => r.companyId === companyId),
  }));
}
