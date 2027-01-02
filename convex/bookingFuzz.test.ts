/**
 * @vitest-environment edge-runtime
 *
 * Online booking under pressure: several customers at once, choosing, changing, paying and leaving in any order while
 * holds run out and the office cancels visits. A time is never sold twice, a deposit is never taken twice, and money
 * that arrives always ends in a booking or in front of a person.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type Definition } from "./lib/booking/definition";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";
import { blankSpec, type Spec } from "./lib/services/spec";
import { choosePayLater, PAY_LATER } from "../tests/payLater";

const SECRET = "public-form-secret-for-tests-0123456789";
const WEBHOOK_SECRET = "whsec_booking_tests";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const notice = { required: false, note: "" };
const attribution = { source: "google", medium: "cpc", campaign: "spring", referrer: "https://www.google.com/search?q=x", landing: "/b/alpha-clean/home?utm_source=google" };

let stripe = fakeStripe();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  process.env.PUBLIC_FORM_SECRET = SECRET;
  process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_fake";
  process.env.STRIPE_CONNECT_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.LINK_ORIGIN = "https://link.selestial.test";
});
afterEach(() => {
  vi.useRealTimers();
  setStripeTransportForTests(null);
  for (const name of ["PUBLIC_FORM_SECRET", "ACTION_LINK_SECRET", "STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_CONNECT_WEBHOOK_SECRET", "LINK_ORIGIN"]) delete process.env[name];
});

function homeSpec(patch: Partial<Spec> = {}): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "Kitchen, bathrooms and living areas.",
    included: [
      { id: "counters", label: "Wipe counters", section: "Kitchen", requiresPhoto: false },
      { id: "floors", label: "Mop floors", section: "Living areas", requiresPhoto: false },
    ],
    excluded: ["Inside the oven"],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
    addOns: [{ id: "oven", label: "Inside the oven", priceCents: 3500, per: "visit", laborMinutes: 30, maxQuantity: 1 }],
    team: { crewSize: 1, maxCrew: 3, maxVisitMinutes: 360, skills: [], arrivalWindowMinutes: 60 },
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

const RULES = (patch: Record<string, unknown> = {}) => ({
  handle: "alpha-clean",
  profile: { displayName: "Alpha Cleaning", phone: "(512) 555-0100", email: "hello@alpha.example", website: "alpha.example", brandColor: "#1f6feb", accentColor: "#8e5bff" },
  scheduling: { mode: "capacity" as const, noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
  paymentPolicies: [PAY_LATER] as { id: string; label: string; kind: "none" | "deposit_percent" | "deposit_fixed" | "full"; percent?: number; cents?: number; balanceTerms: string }[],
  agreements: [],
  ...patch,
});

async function saveRules(as: As, companyId: Id<"companies">, patch: Record<string, unknown> = {}) {
  const current = await as.query(api.bookingExperiences.rules, { companyId });
  await as.mutation(api.bookingExperiences.saveRules, { companyId, expectedRevision: current.revision, ...RULES(patch) } as never);
}

async function edit(as: As, companyId: Id<"companies">, experienceId: Id<"bookingExperiences">, change: (def: Definition) => void) {
  const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
  const def = structuredClone(got.draft) as Definition;
  change(def);
  const saved = await as.mutation(api.bookingExperiences.saveDraft, { companyId, experienceId, expectedRevision: got.experience.draftRevision, definition: def });
  if (!saved.ok) throw new Error("conflict");
  return saved.revision;
}

async function publish(as: As, companyId: Id<"companies">, experienceId: Id<"bookingExperiences">) {
  const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
  return as.mutation(api.bookingExperiences.publish, { companyId, experienceId, expectedRevision: got.experience.draftRevision });
}

async function setup(options: { kind?: "residential" | "commercial" | "short_term_rental"; spec?: Spec; cleaners?: number } = {}) {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
  const serviceKey = await publishService(as, companyId, options.spec ?? homeSpec());
  for (let i = 0; i < (options.cleaners ?? 1); i += 1) await dispatchCleaner(as, companyId, `Cleaner ${i + 1}`);
  await saveRules(as, companyId);
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: options.kind ?? "residential", name: "Home cleaning" });
  await choosePayLater(t, experienceId);
  return { t, as, companyId, serviceKey, experienceId };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function begin(s: Setup, visitorKey = "visitor-1") {
  const got = await s.as.query(api.bookingExperiences.get, { companyId: s.companyId, experienceId: s.experienceId });
  const started = await s.t.mutation(api.bookingPublic.start, { secret: SECRET, handle: "alpha-clean", slug: got.experience.slug, postalCode: "78701", attribution, visitorKey });
  if (!started.token) throw new Error("refused");
  return started.token;
}

async function contact(t: T, token: string, email = "dana@example.com") {
  await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email, phone: "(512) 555-0199", textOk: false });
}


async function connectStripe(s: Setup) {
  await s.as.mutation(api.financeStripe.connect, { companyId: s.companyId });
  await settle(s.t);
  const accountId = [...stripe.state.accounts.keys()][0];
  stripe.activate(accountId);
  await s.as.mutation(api.financeStripe.refreshAccount, { companyId: s.companyId });
  await settle(s.t);
  return accountId;
}

async function webhook(t: T, event: Record<string, unknown>) {
  const body = JSON.stringify(event);
  const signature = await signForTests(WEBHOOK_SECRET, body, Math.floor(Date.now() / 1000));
  return t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": signature, "content-type": "application/json" }, body });
}


async function paidSetup() {
  const s = await setup({ cleaners: 2 });
  await connectStripe(s);
  await saveRules(s.as, s.companyId, { paymentPolicies: [{ id: "deposit", label: "25% deposit", kind: "deposit_percent", percent: 25, balanceTerms: "Invoiced after the visit." }] });
  await edit(s.as, s.companyId, s.experienceId, (def) => {
    def.behavior.paymentPolicyId = "deposit";
  });
  await publish(s.as, s.companyId, s.experienceId);
  return s;
}

const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 60);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
/** Runs what is due now, without letting time pass. */
const flush = async (t: T) => { for (let i = 0; i < 6; i += 1) { vi.advanceTimersByTime(1); await t.finishInProgressScheduledFunctions(); } };

describe("online booking, in any order", () => {
  it.each(SEEDS)("never sells a time twice or loses a deposit (seed %i)", async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
    const s = await paidSetup();
    const accountId = [...stripe.state.accounts.keys()][0];
    const people: string[] = [];
    const join = async () => { const n = people.length; const token = await begin(s, `v${n}`); await contact(s.t, token, `c${n}@example.com`); await s.t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 }); people.push(token); };
    for (let i = 0; i < 4; i += 1) await join();
    const done: string[] = [];
    const tally: Record<string, number> = {};
    for (let n = 0; n < STEPS; n += 1) {
      const token = pick(people)!;
      const twice = next() < 0.25;
      let what = "";
      const go = async (name: string, work: () => Promise<unknown>) => {
        what = `${name}${twice ? " x2" : ""}`;
        for (const row of await Promise.allSettled(twice ? [work(), work()] : [work()])) {
          if (row.status === "rejected") {
            if ((row.reason as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${name}), after ${done.slice(-6).join(" > ")}: ${String(row.reason).slice(0, 600)}`);
            what += " refused";
          } else if (row.value && typeof row.value === "object" && "ok" in row.value && !row.value.ok) what += " no";
        }
      };
      if (next() < 0.15) stripe.state.losses.push({ path: /POST \/v1\/payment_intents$/, when: next() < 0.5 ? "before" : "after" });
      // Mostly what a customer would do next, and otherwise anything at all.
      const mine = await s.t.run(async (ctx) => { const row = (await ctx.db.query("bookingSessions").collect())[people.indexOf(token)]; const hold = (await ctx.db.query("bookingHolds").collect()).some((h) => h.sessionId === row._id && h.status === "held" && h.expiresAt > Date.now()); return { row, hold }; });
      const likely = !mine.row.selection ? 0.05 : !mine.hold ? 0.2 : !mine.row.accepted ? 0.4 : !mine.row.address ? 0.55 : [...stripe.state.intents.values()].some((pi) => pi.status === "requires_payment_method") ? 0.8 : 0.65;
      const roll = next() < 0.65 ? likely : next();
      if (roll < 0.12) await go("service", () => s.t.mutation(api.bookingSessions.selectService, { token, serviceKey: s.serviceKey, addOns: [], answers: {} }));
      else if (roll < 0.36) { const slots = (await s.t.query(api.bookingSessions.slots, { token, date: "2027-03-02" })) ?? []; const slot = pick(slots.slice(0, 7)); if (slot) await go("time", () => s.t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt })); }
      else if (roll < 0.5) { const v = await s.t.query(api.bookingSessions.view, { token }); if (!v.ended && v.quote?.grandTotalCents) await go("accept", () => s.t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: v.quote!.inputHash, grandTotalCents: v.quote!.grandTotalCents! })); }
      else if (roll < 0.6) await go("details", () => s.t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, answers: { pets: "No pets", access: "Key under the mat" } }));
      else if (roll < 0.74) { const clientKey = `client-key-${seed}-${n}-0000`; await go("pay", () => s.t.mutation(api.bookingSessions.startPayment, { token, clientKey })); }
      else if (roll < 0.86) {
        // Only a form the customer was given: one whose making was never answered is known to nobody yet.
        const given = new Set((await s.t.run((ctx) => ctx.db.query("payments").collect())).filter((row) => row.stripe?.clientSecret).map((row) => row.stripe!.paymentIntentId));
        const open = pick([...stripe.state.intents.values()].filter((pi) => pi.status === "requires_payment_method" && given.has(pi.id)));
        if (open) { what = "card succeeded"; stripe.settle(open.id, "succeeded"); const event = { id: `evt_${seed}_${n}`, type: "payment_intent.succeeded", account: accountId, livemode: false, data: { object: { id: open.id, object: "payment_intent" } } }; await webhook(s.t, event); if (twice) await webhook(s.t, event); }
      } else if (roll < 0.9) await go("confirm", () => s.t.mutation(api.bookingSessions.confirm, { token }));
      else if (roll < 0.93) { const job = pick((await s.t.run((ctx) => ctx.db.query("jobs").collect())).filter((row) => row.status === "scheduled")); if (job) await go("office cancels", () => s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: job._id, reason: "Random" })); }
      else if (roll < 0.95 && people.length < 9) { await join(); what = "another customer"; }
      else { vi.advanceTimersByTime(Math.floor(next() * 12) * 60_000); what = "wait"; }
      await flush(s.t);
      // Past Stripe's own retries, when an answer was lost.
      if (stripe.state.losses.length || next() < 0.3) { vi.advanceTimersByTime(60_000); await flush(s.t); }
      done.push(what || "nothing");
      tally[what || "nothing"] = (tally[what || "nothing"] ?? 0) + 1;

      const read = () => s.t.run(async (ctx) => ({ jobs: await ctx.db.query("jobs").collect(), holds: await ctx.db.query("bookingHolds").collect(), sessions: await ctx.db.query("bookingSessions").collect(), payments: await ctx.db.query("payments").collect(), tasks: await ctx.db.query("tasks").collect() }));
      let after = await read();
      const atStripe = () => [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded").length;
      // An answer from Stripe that was lost is asked for again by itself, a little later.
      for (let i = 0; i < 8 && after.payments.filter((row) => row.status === "succeeded").length !== atStripe(); i += 1) { vi.advanceTimersByTime(5 * 60_000); await flush(s.t); after = await read(); }
      const now = Date.now();
      const where = `seed ${seed}, step ${n}: ${done.slice(-9).join(" > ")}`;
      const visits = after.jobs.filter((row) => row.status === "scheduled").map((row) => ({ from: row.startsAt, to: row.endsAt }));
      const held = after.holds.filter((row) => row.status === "held" && row.expiresAt > now).map((row) => ({ from: row.startsAt, to: row.endsAt }));
      const all = [...visits, ...held];
      for (const at of all) expect(all.filter((row) => row.from <= at.from && row.to > at.from).length, `${where}: more visits at once than cleaners`).toBeLessThanOrEqual(2);
      const made = after.holds.filter((row) => row.jobId).map((row) => row.sessionId);
      expect(new Set(made).size, `${where}: one customer's booking made two visits`).toBe(made.length);
      for (const session of after.sessions) {
        const got = after.payments.filter((row) => row.status === "succeeded" && row.invoiceId === session.invoiceId);
        expect(got.length, `${where}: a deposit was taken twice`).toBeLessThanOrEqual(1);
      }
      expect(after.payments.filter((row) => row.status === "succeeded").length, `${where}: payments here and at Stripe differ`).toBe(atStripe());
      for (const paid of after.payments.filter((row) => row.status === "succeeded")) {
        const session = after.sessions.find((row) => row.invoiceId === paid.invoiceId);
        // Booked, in front of a person, or still the customer's to finish: never silently gone.
        const seen = session && (session.status === "confirmed" || session.status === "needs_attention" || (session.status === "active" && session.expiresAt > now));
        expect(Boolean(seen), `${where}: money arrived for a booking that is ${session?.status ?? "missing"}`).toBe(true);
      }
    }
    if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${JSON.stringify(tally)}\n`);
  }, 120_000);
});
