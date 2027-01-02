/**
 * Payment Protection with a crowd: 25 customers in 25 browsers of their own check out at once, their cards are held together,
 * and every visit is reviewed. The same crowd first books a company without holds, on the same machine in the same run, so the
 * times have something to stand beside. The site is the real one; Stripe and the database are stand-ins on this machine, so the
 * times say whether the work got heavier, not how fast a deployment is.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { address, details, enterZip, forward, range, world, type World } from "../booking/journey";
import { ALPHA, BETA, bookingCompany, choosePolicy, connectStripe, records, saveRules, type BookingCompany } from "../bookingHarness";
import { flatSpec } from "../offerHarness";
import { HOLD, HOUR, QUARTER } from "../protectionHarness";

const CROWD = Number(process.env.STRESS_CROWD ?? 25);
const SIZES = [{ width: 375, height: 812 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }];
let w: World;
let plain: BookingCompany;
let held: BookingCompany;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  w = await world();
  vi.stubEnv("PAYMENT_HOLDS", "test");
  const spec = () => flatSpec({ pricing: { method: "fixed", amountCents: 30000, laborMinutes: 120 } });
  plain = await bookingCompany(w.t, { ...BETA, cleaners: CROWD + 1, everyDay: true, spec: spec() });
  held = await bookingCompany(w.t, { ...ALPHA, cleaners: CROWD + 1, everyDay: true, spec: spec() });
  for (const c of [plain, held]) await connectStripe(c, w.stripe, w.settle);
  await choosePolicy(plain, QUARTER);
  await choosePolicy(held, { ...QUARTER, hold: HOLD });
  await saveRules(held, { capabilities: { holds: true } });
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${(await w.said()).slice(0, 6000)}`);
  for (const context of w.browser.contexts()) await context.close();
  expect([...new Set(w.problems.splice(0))]).toEqual([]);
});
afterAll(async () => {
  await w?.close();
  vi.useRealTimers();
});

const summary = (times: number[]) => {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (q: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)]!);
  return `p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${at(1)} ms (n=${sorted.length})`;
};
async function timed<R>(into: number[], run: () => Promise<R>): Promise<R> {
  const from = performance.now();
  const out = await run();
  into.push(performance.now() - from);
  return out;
}

const DAY = /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/;
/** From the ZIP code to the review, on a day near the end of what is open. */
async function toReview(page: Page, c: BookingCompany, i: number) {
  await page.goto(address(c));
  await enterZip(page, "02108");
  await page.getByLabel("First name").fill(`Crowd${i}`);
  await page.getByLabel("Last name").fill("Vale");
  await page.getByLabel("Email").fill(`crowd${i}@example.com`);
  await page.getByLabel("Phone number").fill(`+1 (617) 555-0${String(100 + i)}`);
  await page.getByRole("button", { name: "See my price" }).click();
  await range(page);
  await page.getByRole("button", { name: /^Choose Flat clean/ }).click();
  await page.getByRole("button", { name: "Selected" }).waitFor();
  const day = page.getByRole("button", { name: DAY }).and(page.locator("button:enabled"));
  await day.first().waitFor();
  if ((await day.count()) < 8) await page.getByRole("button", { name: /next month/i }).click();
  await page.waitForTimeout(300);
  await day.nth(Math.min(7, (await day.count()) - 1)).click();
  // The same day and hour for everybody: only their own records tell the bookings apart.
  await page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).first().click();
  await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
  await forward(page);
  await details(page, `${i + 1} Beacon St`);
  await forward(page);
  await page.getByLabel("Price breakdown").first().waitFor();
}

/**
 * Ticking the box replaces the open card form with one for the new terms. Whoever pressed Pay in that moment is charged nothing
 * (the server asks whether the form is still the one) and, like a person, presses it on the new one.
 */
async function pay(page: Page) {
  const done = page.getByText("Booking confirmed");
  const press = page.getByRole("button", { name: /^Pay \$75\.00/ }).and(page.locator("button:enabled"));
  for (let i = 0; i < 60 && !(await done.isVisible()); i += 1) {
    await press.click({ timeout: 1_000 }).catch(() => undefined);
    await done.waitFor({ timeout: 1_500 }).catch(() => undefined);
  }
  await done.waitFor();
}

/** Everybody at once. Answers with how long each waited between pressing Pay and seeing the booking confirmed. */
async function crowd(c: BookingCompany, protect: boolean): Promise<{ pages: Page[]; waits: number[] }> {
  const waits: number[] = [];
  const pages = await Promise.all(
    Array.from({ length: CROWD }, async (_, i) => {
      const { page, context } = await w.open({ viewport: SIZES[i % SIZES.length] });
      context.setDefaultTimeout(Number(process.env.STRESS_WAIT_MS ?? 60_000));
      await toReview(page, c, i);
      if (protect) await page.getByRole("region", { name: "Card hold before your visit" }).getByRole("checkbox").click();
      await page.getByLabel("Test card").waitFor();
      await timed(waits, () => pay(page));
      return page;
    }),
  );
  await w.settle();
  return { pages, waits };
}

describe("a crowd", () => {
  it(`books, is held for and is collected from exactly once each, ${CROWD} browsers at a time`, async () => {
    const before = await crowd(plain, false);
    for (const context of w.browser.contexts()) await context.close();
    const { pages, waits } = await crowd(held, true);

    const all = await records(w.t, held.companyId);
    const holds = await w.t.run((ctx) => ctx.db.query("paymentHolds").collect());
    // Ticking the box closed the invoice behind the first card form. Those took nothing; one live invoice each is left.
    const live = all.invoices.filter((i) => i.status !== "void");
    expect(all.invoices.filter((i) => i.status === "void" && i.totals.paidCents !== 0)).toEqual([]);
    expect([all.jobs.length, live.length, holds.length]).toEqual([CROWD, CROWD, CROWD]);
    expect(new Set(holds.map((h) => h.jobId)).size).toBe(CROWD);
    expect(live.map((i) => [i.totals.totalCents, i.totals.paidCents])).toEqual(Array.from({ length: CROWD }, () => [30000, 7500]));

    // Every hold comes due in the same ten minutes.
    const lag = performance.now();
    vi.setSystemTime(Math.max(...all.jobs.map((j) => j.startsAt)) - 48 * HOUR + 1000);
    await w.t.mutation(internal.paymentHolds.sweep, { before: Date.now() });
    const states = () => w.t.run(async (ctx) => (await ctx.db.query("paymentHolds").collect()).map((h) => h.state));
    await expect.poll(async () => (await states()).filter((s) => s !== "authorized"), { timeout: 30_000 }).toEqual([]);
    const heldAfter = performance.now() - lag;
    const account = (await w.t.run((ctx) => ctx.db.query("stripeAccounts").collect())).find((a) => a.companyId === held.companyId)!.accountId!;
    expect(w.stripe.holdBooks(account)).toEqual({ reserved: Array.from({ length: CROWD }, () => 22500), taken: [], released: 0 });
    for (const page of pages) await expect.poll(() => page.getByRole("region", { name: "Card hold", exact: true }).innerText(), { timeout: 30_000 }).toMatch(/Temporary hold, not a payment/i);

    // The office reads them all at once, then a person reviews each visit.
    const reads: number[] = [];
    const jobIds = all.jobs.map((j) => j._id) as Id<"jobs">[];
    for (let i = 0; i < 100; i += 1) await timed(reads, () => held.as.query(api.visitPayment.forJobs, { companyId: held.companyId, jobIds }));
    expect(await held.as.query(api.visitPayment.forJobs, { companyId: held.companyId, jobIds })).toHaveLength(CROWD);
    vi.setSystemTime(Math.max(...all.jobs.map((j) => j.endsAt)) + HOUR);
    const finish = (jobId: Id<"jobs">) => w.t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
    const review = (c: BookingCompany, jobId: Id<"jobs">) => c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId, decision: "close" });
    const reviews: number[] = [];
    const plainReviews: number[] = [];
    for (const job of (await records(w.t, plain.companyId)).jobs) {
      await finish(job._id);
      await timed(plainReviews, () => review(plain, job._id));
    }
    for (const jobId of jobIds) {
      await finish(jobId);
      await timed(reviews, () => review(held, jobId));
    }
    await expect.poll(async () => (await states()).filter((s) => s !== "captured"), { timeout: 30_000 }).toEqual([]);
    expect(w.stripe.holdBooks(account)).toEqual({ reserved: [], taken: Array.from({ length: CROWD }, () => 22500), released: 0 });
    expect((await records(w.t, held.companyId)).invoices.filter((i) => i.status !== "void").map((i) => [i.status, i.totals.paidCents, i.totals.balanceCents])).toEqual(Array.from({ length: CROWD }, () => ["paid", 30000, 0]));
    for (const page of pages) await expect.poll(() => page.getByRole("region", { name: "Card hold", exact: true }).innerText(), { timeout: 30_000 }).toMatch(/Collected/i);

    console.log([
      `${CROWD} browsers at once, on this machine, stand-in Stripe and database:`,
      `Pay to "Booking confirmed", without holds: ${summary(before.waits)}`,
      `Pay to "Booking confirmed", with holds:    ${summary(waits)}`,
      `All ${CROWD} holds in place after the pass started: ${Math.round(heldAfter)} ms`,
      `Reading ${CROWD} visits' payment readiness: ${summary(reads)}`,
      `Closing a reviewed visit, without holds: ${summary(plainReviews)}`,
      `Closing a reviewed visit, with holds:    ${summary(reviews)}`,
    ].join("\n"));
  });
});
