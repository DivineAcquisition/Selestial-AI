/**
 * @vitest-environment edge-runtime
 *
 * Random customers at a company that serves a distance, on a form with every way a home's size is asked: by rooms, by its own
 * sizes, and an office by the square foot. They change ZIP codes, sizes and services, type sizes, pay before giving the
 * address, and the map is slow, wrong or down. The price is always the published one for the size given, a visit is only made
 * inside the area, and money taken always ends in a visit or with a person. SIZE_SEEDS=<how many>, SIZE_FROM=<first seed>.
 */
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, cleanSpec, connectStripe, deepSpec, records, saveCoverage, see, startBooking } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start } from "../tests/harness";
import { HALF, offerToo } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const SEEDS = Array.from({ length: Number(process.env.SIZE_SEEDS ?? 6) }, (_, i) => Number(process.env.SIZE_FROM ?? 1) + i);
const OFFICE = { id: "main-office", label: "Main office", lat: 42.3584, lng: -71.0636, miles: 5 };
/** Two ZIP codes inside the circle, one whose middle is outside it, and one the map doesn't know. */
const ZIPS: Record<string, [string, string] | null> = { "02108": ["+42.3570", "-071.0640"], "02109": ["+42.3600", "-071.0550"], "02139": ["+42.4600", "-071.0640"], "02111": null };
const BANDS = [[0, 1000, 22000], [1000, 2000, 30000], [2000, 3000, 38000], [3000, 4500, 48000]] as const;
vi.setConfig({ testTimeout: 120_000 });
beforeEach(() => {
  vi.useFakeTimers();
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setStripeTransportForTests(null);
});
function dice(seed: number) {
  let a = seed * 7919;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { chance: (p: number) => next() < p, int: (n: number) => Math.floor(next() * n), pick: <X>(all: readonly X[]): X => all[Math.floor(next() * all.length)]! };
}

async function journey(seed: number) {
  vi.setSystemTime(NOW);
  const r = dice(seed);
  const did: string[] = [];
  const wrong: string[] = [];
  const must = (ok: boolean, words: string) => { if (!ok) wrong.push(words); };
  let map: "up" | "down" | "unknown" = "up";
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    if (map === "down") throw new TypeError("the map is down");
    const zip = /ZCTA5%3D%27(\d{5})/.exec(url)?.[1];
    if (zip) return new Response(JSON.stringify({ features: ZIPS[zip] ? [{ attributes: { INTPTLAT: ZIPS[zip][0], INTPTLON: ZIPS[zip][1] } }] : [] }));
    const at = map === "unknown" ? null : /Outside/.test(url) ? { x: -71.0637, y: 42.6 } : { x: -71.0637, y: 42.3585 };
    return new Response(JSON.stringify({ result: { addressMatches: at ? [{ matchedAddress: "X", coordinates: at }] : [] } }));
  });
  const stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const t = start();
  const soon = async (times = 4) => { for (let i = 0; i < times; i += 1) { vi.advanceTimersByTime(5); await t.finishInProgressScheduledFunctions(); } };
  const c = await bookingCompany(t, { ...ALPHA, cleaners: 3, everyDay: true, payFirst: r.chance(0.75) });
  await connectStripe(c, stripe, soon);
  await choosePolicy(c, HALF);
  const deep = await offerToo(c, { ...deepSpec(), pricing: { method: "size_bands", unit: "sq_ft", bands: BANDS.map(([from, to, amountCents]) => ({ from, to, amountCents, laborMinutes: 240 })) } });
  const office = r.chance(0.6) ? await offerToo(c, { ...cleanSpec({ name: "Office cleaning", addOns: [], questions: [] }), category: "commercial", pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 20000, laborMinutesPer1000: 45, walkthroughAbove: 10000 } }) : null;
  await saveCoverage(c, { radii: [OFFICE] });
  const go = async (what: string, run: () => Promise<unknown>) => {
    try { await run(); did.push(what); } catch (error) {
      if (!(error instanceof ConvexError)) throw new Error(`${what}: ${(error as Error).stack?.slice(0, 700)}\nafter: ${did.slice(-20).join(" > ")}`);
      did.push(`${what} (no)`);
    }
  };

  const tokens: string[] = [];
  for (let n = 0; n < 4; n += 1) {
    const token = await startBooking(t, c, r.pick(["02108", "02108", "02109", "02139", "02111"]), `size-${seed}-${n}`);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: `Size${n}`, lastName: "Fuzz", email: `size${n}@example.com`, phone: `(617) 555-01${20 + n}`, textOk: false });
    tokens.push(token);
  }
  /** What the published prices say for the size and rooms this customer gave. */
  const expected = (v: Awaited<ReturnType<typeof see>>): number | null => {
    const { area, areaTo, exact, bedrooms, bathrooms, halfBaths } = v.home;
    if (v.selection?.serviceKey === deep) return area === undefined ? null : (BANDS.find(([from, to]) => area >= from && area < to)?.[2] ?? null);
    if (v.selection?.serviceKey === office) { const feet = exact ? area : areaTo; return feet === undefined ? null : feet * 20; }
    return bedrooms === undefined || bathrooms === undefined ? null : 12000 + Math.max(0, bedrooms - 1) * 2000 + Math.max(0, bathrooms - 1) * 2500 + (halfBaths ?? 0) * 1000;
  };
  const check = async (token: string) => {
    const v = await see(t, token);
    const { area, sizeKey, exact, areaTo } = v.home;
    if (sizeKey && !sizeKey.endsWith("custom")) {
      const [from, to] = [Number(sizeKey.split("-")[1]), Number(sizeKey.split("-")[2])];
      must(area! >= Math.max(from, 1) && area! < to && areaTo === to - 1 && (exact || area === Math.max(from, 1)), `size ${JSON.stringify(v.home)}`);
    }
    if (v.quote?.outcome === "firm" && v.selection && v.status === "active" && v.payment.state !== "succeeded") must(v.quote.totalCents === expected(v), `${v.selection.serviceKey} at ${JSON.stringify(v.home)} costs ${v.quote.totalCents}, not ${expected(v)}`);
    // The address comes before the money only when the ZIP code doesn't say enough, or the Owner asked for it.
    if (v.status === "active" && v.areaPending && v.payment.state !== "succeeded" && v.steps.includes("checkout")) must(v.steps.indexOf("details") < v.steps.indexOf("checkout"), `pays before the area is known: ${v.steps}`);
  };
  const acts: Record<string, (token: string) => Promise<unknown>> = {
    zip: (token) => go("zip", () => t.mutation(api.bookingSessions.setLocation, { token, postalCode: r.pick(Object.keys(ZIPS)) })),
    range: (token) => go("range", async () => { const v = await see(t, token); if (v.size.area?.kind === "cards") await t.mutation(api.bookingSessions.setHome, { token, sizeKey: r.pick(v.size.area.cards).key }); }),
    typed: (token) => go("typed", () => t.mutation(api.bookingSessions.setHome, { token, area: r.pick([1, 640, 999, 1000, 1720, 1999, 2000, 2999, 3000, 4499, 4500, 7200, 12000, 0]) })),
    rooms: (token) => go("rooms", () => t.mutation(api.bookingSessions.setHome, { token, bedrooms: r.int(6), bathrooms: 1 + r.int(3), halfBaths: r.int(2) })),
    service: (token) => go("service", () => t.mutation(api.bookingSessions.selectService, { token, serviceKey: r.pick([c.serviceKey, deep, office ?? deep]), addOns: [], answers: {} })),
    time: (token) => go("time", async () => {
      const days = ((await t.query(api.bookingSessions.days, { token }))?.days ?? []).filter((d) => d.available);
      if (!days.length) return;
      const slots = ((await t.query(api.bookingSessions.slots, { token, date: r.pick(days.slice(0, 8)).date })) ?? []).filter((s) => s.available);
      if (slots.length) await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: r.pick(slots).startsAt });
    }),
    agree: (token) => go("agree", async () => {
      const v = await see(t, token);
      if (v.quote?.grandTotalCents) await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: v.quote.inputHash, termsHash: v.quote.termsHash ?? undefined, grandTotalCents: v.quote.grandTotalCents, dueNowCents: v.quote.dueNowCents, startsAt: v.schedule?.startsAt });
    }),
    details: (token) => go("details", async () => {
      const v = await see(t, token);
      await t.mutation(api.bookingSessions.setDetails, { token, address: { line1: r.chance(0.2) ? "9 Outside Rd" : "12 Beacon St", city: "Boston", region: "MA", postalCode: v.postalCode! }, answers: { pets: "No pets", access: "Key under the mat", "service:way-in": "Key under the mat" } });
    }),
    pay: (token) => go("pay", async () => {
      const before = await see(t, token);
      const got = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `size-${seed}-${did.length}-0000` });
      if ("paymentId" in got) must(!before.areaPending && !before.outOfArea, "a payment was opened before the area was known");
      await soon();
      const intent = [...stripe.state.intents.values()].at(-1);
      if (intent?.status === "requires_payment_method" && r.chance(0.85)) {
        stripe.settle(intent.id, r.chance(0.85) ? "succeeded" : "declined");
        const row = (await records(t, c.companyId)).payments.find((p) => p.stripe?.paymentIntentId === intent.id);
        if (row && r.chance(0.85)) await t.action(internal.financeStripe.syncPayment, { paymentId: row._id });
      }
    }),
    map: () => go("map", async () => { map = r.pick(["up", "up", "down", "unknown"]); }),
    wait: () => go("wait", async () => { vi.advanceTimersByTime(r.pick([200, 11_000, 60_000, 16 * 60_000])); }),
    soon: () => soon(2),
  };
  const names = [...Object.keys(acts), "range", "service", "time", "agree", "pay", "details"];
  for (let i = 0; i < 70; i += 1) {
    const token = r.pick(tokens);
    if (r.chance(0.3)) for (const name of ["range", "rooms", "service", "time", "agree", "details", "agree", "pay", "details"]) { if (name !== "details" || r.chance(0.7)) await acts[name]!(token); if (r.chance(0.6)) await soon(2); }
    else await acts[r.pick(names)]!(token);
    if (r.chance(0.5)) await soon(1);
    await check(token);
  }
  // Everybody who paid finishes their details, and every lost notice is read back.
  map = "up";
  for (let i = 0; i < 4; i += 1) {
    vi.advanceTimersByTime(25 * 60_000);
    await t.mutation(internal.financeStripe.reconcile, {});
    await soon();
    for (const token of tokens) { const v = await see(t, token).catch(() => null); if (v?.status === "active" && v.payment.state === "succeeded" && v.states.answers !== "complete") { await acts.details!(token); await soon(); } }
    vi.advanceTimersByTime(11_000);
    await soon();
  }
  const all = await records(t, c.companyId);
  for (const session of all.sessions) {
    const own = all.invoices.filter((x) => x.bookingSessionId === session._id);
    const paid = all.payments.filter((p) => p.status === "succeeded" && own.some((x) => x._id === p.invoiceId));
    const visits = all.jobs.filter((j) => j._id === session.jobId);
    must(visits.length === (session.status === "confirmed" ? 1 : 0), `${session.status} with ${visits.length} visits`);
    if (session.status === "confirmed") must(paid.length >= 1 && (session.address?.lat ?? 0) < 42.5 && (session.address?.lat !== undefined || all.tasks.some((task) => task.key === `booking-address:${session._id}`)) && session.inArea === true, `confirmed ${paid.length} paid at ${session.address?.line1}`);
    if (paid.length) must(session.status === "confirmed" || session.status === "needs_attention", `paid, and ${session.status}: ${session.answersState} ${JSON.stringify(session.blockers)} ${session.areaLookup?.state}`);
    if (paid.length > 1) must(all.tasks.some((task) => /Two payments/.test(task.title)), "paid twice and nobody was told");
  }
  const taken = [...stripe.state.intents.values()].filter((x) => x.status === "succeeded").reduce((n, x) => n + x.amount, 0);
  must(taken === all.payments.filter((p) => p.status === "succeeded").reduce((n, p) => n + p.amountCents, 0), `Stripe took ${taken}`);
  if (wrong.length) throw new Error(`seed ${seed}:\n- ${[...new Set(wrong)].slice(0, 6).join("\n- ")}\nDid: ${did.join(" > ").slice(-1600)}`);
  const count = (status: string) => all.sessions.filter((x) => x.status === status).length;
  return { confirmed: count("confirmed"), person: count("needs_attention"), taken: all.payments.filter((p) => p.status === "succeeded").length };
}

it(`${SEEDS.length} random customers are priced by their size and booked only inside the area`, async () => {
  const bad: string[] = [];
  const sum: Record<string, number> = {};
  for (const seed of SEEDS) {
    try { for (const [name, n] of Object.entries(await journey(seed))) sum[name] = (sum[name] ?? 0) + n; } catch (error) { bad.push((error as Error).message.slice(0, 2400)); }
  }
  console.log(`sizes ${SEEDS[0]}-${SEEDS.at(-1)}: ${JSON.stringify(sum)}`);
  if (bad.length) console.log(`${bad.length} of ${SEEDS.length} went wrong:\n\n${bad.join("\n\n")}`);
  expect(bad.map((words) => words.split("\n").slice(0, 2).join(" "))).toEqual([]);
});
