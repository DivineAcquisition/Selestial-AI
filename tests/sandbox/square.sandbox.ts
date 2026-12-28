/**
 * Booking deposits in Square's Sandbox: checkout links made by the app, paid on Square's own test page in a browser. The
 * company's authorization (OAuth) is a stand-in, because it needs a person to sign in to Square; everything after it is
 * Square's Sandbox. No real money.
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type { Browser } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { linkMarker, setSquareTransportForTests, SQUARE_VERSION } from "../../convex/lib/finance/square";
import { accept, BETA, BOOKING_ENV, bookingCompany, choosePolicy, connectSquare, giveDetails, records, saveRules, see, startBooking, toAccepted, type BookingCompany } from "../bookingHarness";
import { fakeSquare } from "../fakeSquare";
import { start, type T } from "../harness";
import { until, wayOut } from "./provider";

const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright") as typeof import("playwright");
const HOST = "connect.squareupsandbox.com";
const TOKEN = process.env.SQUARE_SANDBOX_TOKEN ?? "added-by-the-proxy";
const FORTY = { id: "forty", label: "Deposit", kind: "deposit_fixed" as const, cents: 4000, balanceTerms: "Invoiced after the visit" };
type Order = { id: string; state: string; location_id: string; total_money: { amount: number; currency: string } };

const out = wayOut(HOST, TOKEN);
const links: string[] = [];
let location = "";
let browser: Browser;
let keys = 0;

async function square<R>(method: string, at: string): Promise<{ status: number; body: R }> {
  const answer = await out.fetch(`https://${HOST}${at}`, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Square-Version": SQUARE_VERSION } });
  return { status: answer.status, body: (await answer.json()) as R };
}
const orderAt = async (id: string) => (await square<{ order: Order }>("GET", `/v2/orders/${id}`)).body.order;

let t: T;
let c: BookingCompany;
beforeAll(async () => {
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
  const found = await square<{ locations?: { id: string; status: string; currency: string; capabilities?: string[] }[] }>("GET", "/v2/locations");
  location = found.body.locations?.find((l) => l.status === "ACTIVE" && l.currency === "USD" && l.capabilities?.includes("CREDIT_CARD_PROCESSING"))?.id ?? "";
  if (!location) throw new Error(`Square's Sandbox gave no location that takes cards (answer ${found.status}). Nothing was made.`);
  browser = await chromium.launch({ ...(existsSync(chromium.executablePath()) ? {} : { executablePath: "/opt/pw-browsers/chromium" }), ...(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}) });
  t = start();
  c = await bookingCompany(t, { ...BETA, everyDay: true });
  const stand = fakeSquare();
  setSquareTransportForTests(stand.fetch);
  await connectSquare(t, c, stand, async () => {
    for (let i = 0; i < 4; i += 1) {
      await new Promise((done) => setTimeout(done, 25));
      await t.finishInProgressScheduledFunctions();
    }
  });
  // From here on Square answers. The app reads the business's real locations, and the Owner chooses one.
  setSquareTransportForTests(out.fetch);
  await c.as.mutation(api.financeSquare.refreshLocations, { companyId: c.companyId });
  await until(t, "Square's own locations", () => t.run(async (ctx) => (await ctx.db.query("squareConnections").collect())[0]!.locations?.some((l) => l.id === location && l.eligible)));
  await c.as.mutation(api.financeSquare.chooseLocation, { companyId: c.companyId, locationId: location });
  await choosePolicy(c, FORTY);
});
beforeEach(() => {
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
  setSquareTransportForTests(out.fetch);
});
afterAll(async () => {
  for (const id of links) await square("DELETE", `/v2/online-checkout/payment-links/${id}`);
  await browser?.close();
  setSquareTransportForTests(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const row = async (id: Id<"payments">) => (await t.run((ctx) => ctx.db.get(id)))!;
async function customer(name: string) {
  const token = await startBooking(t, c, "02108", `visitor-${name}`);
  await toAccepted(t, c, token, { email: `${name}@example.com` });
  await giveDetails(t, token);
  return token;
}
async function attempt(token: string) {
  const answer = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `sandbox-key-${(keys += 1)}-0000`, returnTo: "https://link.selestial.test/b/beta-bright/home-cleaning" });
  if (!("paymentId" in answer)) throw new Error(answer.refused);
  return answer.paymentId;
}
async function checkout(token: string) {
  const id = await attempt(token);
  const made = await until(t, "Square's checkout", async () => { const p = await row(id); return p.square?.checkoutUrl ? p.square : null; });
  links.push(made.linkId!);
  return { id, linkId: made.linkId!, orderId: made.orderId!, url: made.checkoutUrl! };
}
const returned = (token: string, id: Id<"payments">) => t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: id });
/** Presses through Square's Sandbox test page for this checkout. */
async function payOnSquare(url: string) {
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: /test payment/i }).last().click();
  return page;
}

describe("Square's Sandbox", () => {
  it("takes the $40 deposit once, at the company's own location, and books one visit", async () => {
    const token = await customer("paid");
    const { id, orderId, url } = await checkout(token);
    expect(new URL(url).host).toBe("sandbox.square.link");
    expect(await orderAt(orderId)).toMatchObject({ state: "DRAFT", location_id: location, total_money: { amount: 4000, currency: "USD" } });
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: id })).toEqual({ ok: true });
    // Back without paying: Square is asked, and nothing is recorded as paid.
    await returned(token, id);
    await until(t, "Square's answer", async () => (await row(id)).checkedAt);
    expect(await see(t, token)).toMatchObject({ status: "active", payment: { paidCents: 0 } });
    const page = await payOnSquare(url);
    await until(t, "Square to finish the order", async () => (await orderAt(orderId)).state !== "DRAFT");
    await page.close();
    await returned(token, id);
    const view = await until(t, "the booking", async () => { const v = await see(t, token); return v.status === "confirmed" && v; });
    expect(view.payment).toMatchObject({ provider: "square", paidCents: 4000 });
    const got = await records(t, c.companyId);
    const session = got.sessions.find((s) => s.paymentId === id)!;
    expect(got.jobs.filter((j) => j._id === session.jobId)).toHaveLength(1);
    expect(got.invoices.find((i) => i._id === session.invoiceId)!.totals).toMatchObject({ totalCents: 14000, paidCents: 4000, balanceCents: 10000 });
  });

  it("closes the checkout at Square when the deposit changes, and asks for the new amount", async () => {
    const token = await customer("changed");
    const old = await checkout(token);
    await saveRules(c, { paymentPolicies: [{ ...FORTY, cents: 5000 }] });
    try {
      expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: old.id })).toMatchObject({ ok: false, why: expect.stringContaining("amount due today changed") });
      await until(t, "the old order canceled at Square", async () => (await orderAt(old.orderId)).state === "CANCELED");
      await accept(t, token);
      const next = await checkout(token);
      expect((await orderAt(next.orderId)).total_money.amount).toBe(5000);
    } finally {
      await saveRules(c, { paymentPolicies: [FORTY] });
    }
  });

  it("keeps one open checkout when the customer starts again in another tab", async () => {
    const token = await customer("tabs");
    const first = await checkout(token);
    const second = await checkout(token);
    await until(t, "the first order canceled at Square", async () => (await orderAt(first.orderId)).state === "CANCELED");
    expect((await orderAt(second.orderId)).state).toBe("DRAFT");
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: first.id })).toMatchObject({ ok: false });
  });

  it("opens the checkout for a customer whose email Square refuses", async () => {
    const token = await startBooking(t, c, "02108", "visitor-typo");
    await toAccepted(t, c, token, { email: "dana@gmail.con" });
    await giveDetails(t, token);
    out.sent.length = 0;
    const { orderId } = await checkout(token);
    expect(out.sent.filter((s) => s.method === "POST").map((s) => s.status)).toEqual([400, 200]);
    expect((await orderAt(orderId)).total_money.amount).toBe(4000);
  });

  it("makes one checkout at Square when the answer to the first request is lost", async () => {
    const token = await customer("lost");
    const before = new Set(((await square<{ payment_links?: { id: string }[] }>("GET", "/v2/online-checkout/payment-links?limit=100")).body.payment_links ?? []).map((l) => l.id));
    out.lose.push(/^POST \/v2\/online-checkout\/payment-links$/);
    const id = await attempt(token);
    await until(t, "the unclear answer noted", async () => (await row(id)).status === "checking");
    await returned(token, id);
    const linkId = await until(t, "the same checkout found", async () => (await row(id)).square?.linkId, 60);
    links.push(linkId);
    const after = (await square<{ payment_links?: { id: string; description?: string }[] }>("GET", "/v2/online-checkout/payment-links?limit=100")).body.payment_links ?? [];
    // Record ids repeat between runs, so only links made during this check count.
    expect(after.filter((l) => !before.has(l.id) && l.description === linkMarker(id)).map((l) => l.id)).toEqual([linkId]);
  });
});
