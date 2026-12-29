/**
 * Payment Protection with Square, for real except for money: the website, Square's own card form in a browser, and Square's
 * Sandbox (docs/finance/payment-protection.md, "Square"). A made-up company, customer and visit, and Square's published test card.
 * The company's authorization is a stand-in, because it needs a person to sign in to Square; everything after it is Square.
 *
 *   npx next build && NODE_USE_ENV_PROXY=1 npx vitest run --config tests/sandbox/vitest.config.ts squareBooking
 *
 * It needs the site built the way tests/booking builds it (run that suite once first).
 */
import type { Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { recompute } from "../../convex/lib/finance/ledger";
import { setSquareTransportForTests, SQUARE_VERSION } from "../../convex/lib/finance/square";
import { address, details, enterZip, forward, range, world, type World } from "../booking/journey";
import { ALPHA, bookingCompany, choosePolicy, connectSquare, records, saveRules, type BookingCompany } from "../bookingHarness";
import { flatSpec } from "../offerHarness";
import { HOLD, HOUR, QUARTER } from "../protectionHarness";
import { until, wayOut } from "./provider";

const HOST = "connect.squareupsandbox.com";
const TOKEN = process.env.SQUARE_SANDBOX_TOKEN ?? "added-by-the-proxy";
const out = wayOut(HOST, TOKEN);
type SquarePayment = { id: string; status: string; amount_money: { amount: number }; reference_id?: string; delayed_until?: string; customer_id?: string };

let w: World;
let c: BookingCompany;
let location = "";
let applicationId = "";
const began = Date.now();
const seen = new Set<string>();
const customers = new Set<string>();

async function square<R>(method: string, at: string, body?: object): Promise<R> {
  const answer = await out.fetch(`https://${HOST}${at}`, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Square-Version": SQUARE_VERSION, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return (await answer.json()) as R;
}
const read = async (id: string) => (await square<{ payment: SquarePayment }>("GET", `/v2/payments/${id}`)).payment;

beforeAll(async () => {
  const found = await square<{ locations?: { id: string; status: string; currency: string; capabilities?: string[] }[] }>("GET", "/v2/locations");
  location = found.locations?.find((l) => l.status === "ACTIVE" && l.currency === "USD" && l.capabilities?.includes("CREDIT_CARD_PROCESSING"))?.id ?? "";
  applicationId = (await square<{ client_id?: string }>("POST", "/oauth2/token/status")).client_id ?? "";
  if (!location || !applicationId.startsWith("sandbox-")) throw new Error("Square's Sandbox gave no location and application to use. Nothing was made.");
  vi.useFakeTimers({ toFake: ["Date"] });
  w = await world({ square: "real" });
  vi.stubEnv("PAYMENT_HOLDS", "test");
  c = await bookingCompany(w.t, { ...ALPHA, cleaners: 6, everyDay: true, spec: flatSpec({ pricing: { method: "fixed", amountCents: 30000, laborMinutes: 120 } }) });
  await connectSquare(w.t, c, w.square, w.settle);
  await choosePolicy(c, { ...QUARTER, hold: HOLD });
  await saveRules(c, { capabilities: { holds: true } });
  // From here on Square answers, for Square's own application and one of its real Sandbox locations.
  vi.stubEnv("SQUARE_APPLICATION_ID", applicationId);
  setSquareTransportForTests(out.fetch);
  await w.t.run(async (ctx) => {
    const row = (await ctx.db.query("squareConnections").collect())[0]!;
    await ctx.db.patch(row._id, { location: { id: location, name: "Sandbox", currency: "USD" } });
  });
}, 120_000);
afterAll(async () => {
  // Nothing of this run stays reserved, and its customers (and their cards) are gone from the Sandbox.
  const rows = await w.t.run(async (ctx) => ({ holds: await ctx.db.query("paymentHolds").collect(), operations: await ctx.db.query("holdOperations").collect(), permissions: await ctx.db.query("paymentAuthorizations").collect() })).catch(() => null);
  for (const row of [...(rows?.holds ?? []), ...(rows?.operations ?? [])]) if (row.intentId) seen.add(row.intentId);
  for (const row of rows?.permissions ?? []) if (row.square?.customerId) customers.add(row.square.customerId);
  let left = 0;
  for (const id of seen) {
    if ((await read(id)).status !== "APPROVED") continue;
    left += 1;
    await square("POST", `/v2/payments/${id}/cancel`, {});
  }
  const still = (await Promise.all([...seen].map(read))).filter((p) => p.status === "APPROVED").length;
  for (const id of customers) await square("DELETE", `/v2/customers/${id}`);
  console.log(`Square Sandbox: ${seen.size} holds made. Still held when the run ended: ${left}. Held now: ${still}. Customers removed: ${customers.size}.`);
  await w.close();
  vi.useRealTimers();
  expect(still).toBe(0);
}, 60_000);

afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${(await w.said()).slice(-3500)}\n${w.problems.join("\n")}`);
  for (const context of w.browser.contexts()) await context.close();
  w.problems.splice(0);
});

let people = 0;
/** From the ZIP code to $75 paid, with Square's test card typed into Square's own form. */
async function book(last4 = "1111"): Promise<{ page: Page; jobId: Id<"jobs">; invoiceId: Id<"invoices">; holdId: Id<"paymentHolds"> }> {
  people += 1;
  const { page, context } = await w.open({ viewport: { width: 375, height: 812 } });
  context.setDefaultTimeout(30_000);
  await page.goto(address(c));
  await enterZip(page, "02108");
  await page.getByLabel("First name").fill("Synthetic");
  await page.getByLabel("Last name").fill(`Customer${people}`);
  await page.getByLabel("Email").fill(`synthetic${people}@example.com`);
  await page.getByLabel("Phone number").fill(`+1 (617) 555-01${20 + people}`);
  await page.getByRole("button", { name: "See my price" }).click();
  await range(page);
  await page.getByRole("button", { name: /^Choose Flat clean/ }).click();
  await page.getByRole("button", { name: "Selected" }).waitFor();
  const day = page.getByRole("button", { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/ }).and(page.locator("button:enabled"));
  await day.first().waitFor();
  if ((await day.count()) < 8) await page.getByRole("button", { name: /next month/i }).click();
  await page.waitForTimeout(300);
  await day.nth(Math.min(7, (await day.count()) - 1)).click();
  await page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).first().click();
  await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
  await forward(page);
  await details(page, `${people} Beacon St`);
  await forward(page);
  await page.getByRole("region", { name: "Card hold before your visit" }).getByRole("checkbox").click();
  // Square's frame: its own fields, in its own page.
  const frame = page.frameLocator('iframe[src*="single-card-element-iframe"]').first();
  await frame.getByPlaceholder(/card number/i).pressSequentially(last4 === "0002" ? "4000000000000002" : "4111111111111111", { delay: 20 });
  await frame.getByPlaceholder(/MM\/YY/i).pressSequentially("1229", { delay: 20 });
  await frame.getByPlaceholder(/CVV/i).pressSequentially("111", { delay: 20 });
  await frame.getByPlaceholder(/ZIP|Postal/i).pressSequentially("10003", { delay: 20 });
  if (process.env.BOOKING_SHOTS) await page.screenshot({ path: `${process.env.BOOKING_SHOTS}/square-real-form-${last4}.png` });
  await page.getByRole("button", { name: "Pay $75.00" }).click();
  if (last4 === "0002") return { page, jobId: "" as never, invoiceId: "" as never, holdId: "" as never };
  await page.getByText("Booking confirmed").waitFor({ timeout: 60_000 });
  const session = (await records(w.t, c.companyId)).sessions.find((s) => s.contact?.email === `synthetic${people}@example.com`)!;
  const hold = (await w.t.run((ctx) => ctx.db.query("paymentHolds").collect())).find((h) => h.jobId === session.jobId)!;
  return { page, jobId: session.jobId!, invoiceId: session.invoiceId!, holdId: hold._id };
}
const holdNow = (id: Id<"paymentHolds">) => w.t.run(async (ctx) => (await ctx.db.get(id))!);
const invoiceNow = (id: Id<"invoices">) => w.t.run(async (ctx) => (await ctx.db.get(id))!);
/** The visit is brought to 48 hours from now instead of moving Square's clock: the same row, some days sooner. */
async function due(b: { jobId: Id<"jobs">; holdId: Id<"paymentHolds"> }) {
  const startsAt = Date.now() + 47 * HOUR;
  await w.t.run(async (ctx) => {
    await ctx.db.patch(b.jobId, { startsAt, endsAt: startsAt + 2 * HOUR });
    await ctx.db.patch(b.holdId, { visitStartsAt: startsAt, visitEndsAt: startsAt + 2 * HOUR, dueAt: Date.now() - 1000 });
  });
  await w.t.mutation(internal.paymentHolds.lookAt, { holdId: b.holdId });
  await until(w.t, "the hold", async () => ((await holdNow(b.holdId)).state === "authorized" ? true : null));
  return (await holdNow(b.holdId)).intentId!;
}
async function close(b: { jobId: Id<"jobs"> }) {
  await w.t.run((ctx) => ctx.db.patch(b.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
  await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: b.jobId, decision: "close" });
}

describe("a booking on Square's own form", () => {
  it("pays $75 and keeps the card, holds $225, and collects it once after the review", async () => {
    const b = await book();
    expect((await invoiceNow(b.invoiceId)).totals).toMatchObject({ totalCents: 30000, paidCents: 7500, balanceCents: 22500 });
    expect(await holdNow(b.holdId)).toMatchObject({ state: "scheduled", methodLabel: "Visa ending 1111" });
    const id = await due(b);
    const held = await read(id);
    expect(held).toMatchObject({ status: "APPROVED", amount_money: { amount: 22500 } });
    const hours = ((await holdNow(b.holdId)).captureBefore! - Date.now()) / HOUR;
    console.log(`Square Sandbox: $225 held on a kept card, ends in ${hours.toFixed(1)} hours`);
    expect((await invoiceNow(b.invoiceId)).totals.paidCents).toBe(7500);
    await close(b);
    await until(w.t, "the collection", async () => ((await holdNow(b.holdId)).state === "captured" ? true : null));
    expect(await read(id)).toMatchObject({ status: "COMPLETED", amount_money: { amount: 22500 } });
    for (let i = 0; i < 3; i += 1) await w.t.action(internal.paymentHolds.check, { holdId: b.holdId });
    expect(await invoiceNow(b.invoiceId)).toMatchObject({ status: "paid", totals: { paidCents: 30000, balanceCents: 0 } });
    await expect.poll(() => b.page.getByRole("region", { name: "Card hold", exact: true }).innerText()).toMatch(/Collected/i);
  }, 180_000);

  it("collects $185 of $225, and releases another when its visit is cancelled", async () => {
    const [less, off] = [await book(), await book()];
    const id = await due(less);
    await w.t.run(async (ctx) => {
      const invoice = (await ctx.db.get(less.invoiceId))!;
      const now = Date.now();
      await ctx.db.insert("payments", { companyId: c.companyId, invoiceId: less.invoiceId, customerId: invoice.customerId, amountCents: 4000, method: "cash", source: "manual", status: "succeeded", clientKey: "sandbox-cash-0001", refundedCents: 0, succeededAt: now, createdAt: now, updatedAt: now } as never);
      await recompute(ctx as never, less.invoiceId);
    });
    await close(less);
    await until(w.t, "the smaller collection", async () => ((await holdNow(less.holdId)).state === "captured" ? true : null));
    expect(await read(id)).toMatchObject({ status: "COMPLETED", amount_money: { amount: 18500 } });
    expect((await invoiceNow(less.invoiceId)).status).toBe("paid");
    const other = await due(off);
    await c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: off.jobId, reason: "Called off." });
    await until(w.t, "the release", async () => ((await holdNow(off.holdId)).state === "released" ? true : null));
    expect(await read(other)).toMatchObject({ status: "CANCELED" });
  }, 240_000);

  it("holds and collects once when Square's answers are lost", async () => {
    const b = await book();
    out.lose.push(/^POST \/v2\/payments$/);
    const id = await due(b);
    // Only this run's: the made-up records count from the start each time, so an earlier run gave Square the same references.
    const again = await square<{ payments?: SquarePayment[] }>("GET", `/v2/payments?location_id=${location}&sort_order=DESC&limit=100&begin_time=${encodeURIComponent(new Date(began).toISOString())}`);
    const operation = (await w.t.run((ctx) => ctx.db.query("holdOperations").collect())).find((row) => row.holdId === b.holdId)!;
    expect(again.payments!.filter((p) => p.reference_id === operation._id.slice(0, 40))).toHaveLength(1);
    out.lose.push(/\/complete$/);
    await close(b);
    await until(w.t, "the collection", async () => ((await holdNow(b.holdId)).state === "captured" ? true : null));
    expect(await read(id)).toMatchObject({ status: "COMPLETED", amount_money: { amount: 22500 } });
    expect((await invoiceNow(b.invoiceId)).totals).toMatchObject({ paidCents: 30000, balanceCents: 0 });
  }, 240_000);

  it("says a declined card plainly, and books nothing", async () => {
    const { page } = await book("0002");
    await page.getByRole("alert").filter({ hasText: /Nothing was charged/ }).waitFor({ timeout: 45_000 });
    console.log(`Square Sandbox: declined card, the page said "${(await page.getByRole("alert").first().innerText()).slice(0, 120)}"`);
    expect((await records(w.t, c.companyId)).sessions.find((s) => s.contact?.email === `synthetic${people}@example.com`)?.status).toBe("active");
  }, 120_000);
});
