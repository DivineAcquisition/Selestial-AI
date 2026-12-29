/**
 * @vitest-environment edge-runtime
 *
 * The order a paying form asks in: ZIP code, square feet, the service and its time, the payment, then the address. Also at a
 * company that serves a distance, where the ZIP code's place on the map says whether to go on. The map is a stand-in.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { accept, ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, editForm, giveDetails, pickTime, records, saveCoverage, see, startBooking } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start } from "../tests/harness";
import { HALF } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import { defaultDefinition } from "./lib/booking/definition";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const OFFICE = { id: "main-office", label: "Main office", lat: 42.3584, lng: -71.0636, miles: 5 };
/** 02108 is beside the office, 02109 seven miles off, and the map doesn't know 02111. */
const ZIPS: Record<string, [string, string]> = { "02108": ["+42.3570", "-071.0640"], "02109": ["+42.4600", "-071.0640"] };
let address: { x: number; y: number } | null;
vi.setConfig({ testTimeout: 40_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
  address = { x: -71.0637, y: 42.3585 };
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const zip = /ZCTA5%3D%27(\d{5})/.exec(String(input))?.[1];
    if (zip) return new Response(JSON.stringify({ features: ZIPS[zip] ? [{ attributes: { INTPTLAT: ZIPS[zip][0], INTPTLON: ZIPS[zip][1] } }] : [] }));
    return new Response(JSON.stringify({ result: { addressMatches: address ? [{ matchedAddress: "X", coordinates: address }] : [] } }));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setStripeTransportForTests(null);
});

/** A company with a deposit whose form has the details after the payment, as a new form does. */
async function shop(radius: boolean) {
  const stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const t = start();
  const soon = async () => { for (let i = 0; i < 8; i += 1) { vi.advanceTimersByTime(5); await t.finishInProgressScheduledFunctions(); } };
  const c = await bookingCompany(t, { ...ALPHA, cleaners: 2, everyDay: true, payFirst: true });
  await connectStripe(c, stripe, soon);
  await choosePolicy(c, HALF);
  if (radius) await saveCoverage(c, { radii: [OFFICE] });
  return { t, c, stripe, soon };
}
type Shop = Awaited<ReturnType<typeof shop>>;

async function toTime({ t, c, soon }: Shop, zip = "02108") {
  const token = await startBooking(t, c, zip);
  await soon();
  await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: "dana@example.com", phone: "(617) 555-0199", textOk: false });
  await t.mutation(api.bookingSessions.setHome, { token, sizeKey: "area-1501-2001", bedrooms: 2, bathrooms: 1, halfBaths: 0 });
  await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
  await pickTime(t, token);
  await accept(t, token);
  return token;
}
async function pay({ t, stripe, soon }: Shop, token: string) {
  const started = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "size-order-key-0000" });
  if (!("paymentId" in started)) throw new Error(started.refused);
  await soon();
  stripe.settle([...stripe.state.intents.keys()].at(-1)!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId: started.paymentId });
  await soon();
}
const FLOW = ["location", "size", "service", "checkout", "details", "confirmation"];

it("asks for the details after the payment on a new form, until the Owner wants them first", () => {
  expect(defaultDefinition("residential").behavior.detailsTiming).toBe("after_payment");
});

it("goes from the ZIP code to the size, the service, the payment and then the address", async () => {
  const s = await shop(false);
  const token = await toTime(s);
  const view = await see(s.t, token);
  expect(view.steps).toEqual(FLOW);
  expect(view.size.area).toMatchObject({ kind: "cards", usual: true });
  expect(view.summary?.property).toContainEqual({ label: "Size", value: "1,501–2,000 sq ft" });
  await pay(s, token);
  await giveDetails(s.t, token);
  expect((await see(s.t, token)).status).toBe("confirmed");
});

it("puts the details first when the Owner asks for them before the payment", async () => {
  const s = await shop(false);
  await editForm(s.c, (def) => void (def.behavior.detailsTiming = "before_payment"));
  const token = await toTime(s);
  expect((await see(s.t, token)).steps).toEqual(["location", "size", "service", "details", "checkout", "confirmation"]);
});

it("keeps that order at a company that serves a distance, and makes the visit once the address is found", async () => {
  const s = await shop(true);
  const token = await toTime(s);
  expect(await see(s.t, token)).toMatchObject({ steps: FLOW, areaPending: false });
  await pay(s, token);
  expect(await see(s.t, token)).toMatchObject({ status: "active", payment: { state: "succeeded" } });
  await giveDetails(s.t, token);
  // Nobody is told that something is wrong while the map is asked.
  expect((await records(s.t, s.c.companyId)).tasks.map((task) => task.title)).toEqual([]);
  await s.soon();
  const { jobs, invoices, tasks } = await records(s.t, s.c.companyId);
  expect((await see(s.t, token)).status).toBe("confirmed");
  expect(jobs).toHaveLength(1);
  expect(invoices).toMatchObject([{ status: "open", totals: { paidCents: 7000 } }]);
  expect(tasks.filter((task) => /needs a person/.test(task.title))).toEqual([]);
});

it("books a paid address the map doesn't know, for the team to check", async () => {
  const s = await shop(true);
  const token = await toTime(s);
  await pay(s, token);
  address = null;
  await giveDetails(s.t, token);
  await s.soon();
  expect((await see(s.t, token)).status).toBe("confirmed");
  expect((await records(s.t, s.c.companyId)).tasks.some((task) => task.key?.startsWith("booking-address:"))).toBe(true);
});

it("gives a paid address outside the distance to a person, and makes no visit", async () => {
  const s = await shop(true);
  const token = await toTime(s);
  await pay(s, token);
  address = { x: -71.0637, y: 42.6 };
  await giveDetails(s.t, token);
  await s.soon();
  expect((await see(s.t, token)).status).toBe("needs_attention");
  const { jobs, tasks } = await records(s.t, s.c.companyId);
  expect(jobs).toEqual([]);
  expect(tasks.find((task) => /needs a person/.test(task.title))?.nextAction).toContain("12 Beacon St, Boston is outside your service area");
});

it.each(["02109", "02111"])("takes the address before any money when ZIP code %s doesn't say enough", async (zip) => {
  const s = await shop(true);
  const token = await toTime(s, zip);
  const view = await see(s.t, token);
  expect(view).toMatchObject({ areaPending: true, steps: ["location", "size", "service", "details", "checkout", "confirmation"] });
  await expect(s.t.mutation(api.bookingSessions.startPayment, { token, clientKey: "size-order-key-0001" })).rejects.toThrow(/still checking/);
});

it("reads a size typed under the ranges as the range it is in", async () => {
  const s = await shop(false);
  const token = await startBooking(s.t, s.c);
  await s.t.mutation(api.bookingSessions.setHome, { token, area: 1720 });
  expect((await see(s.t, token)).home).toMatchObject({ sizeKey: "area-1501-2001", area: 1720, areaTo: 2000, exact: true });
  await s.t.mutation(api.bookingSessions.setHome, { token, sizeKey: "area-0-1000" });
  const { home } = await see(s.t, token);
  expect(home).toMatchObject({ sizeKey: "area-0-1000", area: 1, areaTo: 999 });
  expect(home.exact).toBeUndefined();
});
