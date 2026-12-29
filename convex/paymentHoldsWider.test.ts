/**
 * @vitest-environment edge-runtime
 *
 * Payment Protection beside the rest of a cleaning company (docs/finance/payment-protection.md): the Owner's setup with and
 * without a provider, recurring visits, two visits on one invoice, two checkout tabs, Dispatch on the day, and ten companies at
 * once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, BOOKING_ENV, choosePolicy, connectStripe, giveDetails, records, saveRules, see } from "../tests/bookingHarness";
import { flush, linkFor, PHONES } from "../tests/dispatchHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, readyMessaging, type T } from "../tests/harness";
import { acceptPair, chooseOn, chooseSecond, flatSpec, openDay, packageSpec, pairShop, planShop, repeatSpec, secondDaysOpen, shopWith, toCalendar, toPair } from "../tests/offerHarness";
import { agreeHold, bookProtected, HOLD, HOUR, payDeposit, PROTECT_ENV, QUARTER, settleAll, shop300, soon, startDeposit, toCheckout } from "../tests/protectionHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { amountRequested } from "./lib/finance/invoiceState";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { mockOutbox, resetMockProvider, setMockOutage } from "./lib/messaging/provider";

vi.setConfig({ testTimeout: 120_000 });
/** The real clock, kept before the fake one replaces it. */
const clock = performance.now.bind(performance);
let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  resetMockProvider();
  mockOutbox.length = 0;
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV, MESSAGING_PROVIDER: "mock" })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});
const holds = (t: T) => t.run((ctx) => ctx.db.query("paymentHolds").collect());
const DAY = 24 * HOUR;

describe("T01: setting it up", () => {
  it("keeps what the Owner saved, refuses a stale screen, and says why it isn't available without a provider", async () => {
    const { t, c } = await shopWith(flatSpec());
    const rules = () => c.as.query(api.bookingExperiences.rules, { companyId: c.companyId });
    // No Stripe yet: everything else about the forms works, and the reason is in words.
    expect((await rules()).holds).toMatchObject({ ready: false, code: "not_connected", why: expect.stringContaining("Finish connecting Stripe") });
    await saveRules(c, { scheduling: { ...(await rules()).scheduling, noticeHours: 6 } });
    const token = await toCheckout(t, c, 2);
    expect(await see(t, token)).toMatchObject({ hold: null });
    expect(await t.mutation(api.bookingSessions.confirm, { token })).toMatchObject({ ok: true });

    await connectStripe(c, stripe, () => settleAll(t));
    expect((await rules()).holds).toEqual({ ready: true, code: null, why: null });
    await choosePolicy(c, QUARTER);
    const before = await rules();
    await saveRules(c, { paymentPolicies: before.paymentPolicies.map((p) => (p.id === QUARTER.id ? { ...p, hold: HOLD } : p)), capabilities: { holds: true } });
    const after = await rules();
    expect(after.paymentPolicies.find((p) => p.id === QUARTER.id)).toMatchObject({ percent: 25, hold: { ...HOLD, version: 1 } });
    expect(after.capabilities).toMatchObject({ holds: true });
    // Another tab that still shows the older rules can't put them back.
    await expect(c.as.mutation(api.bookingExperiences.saveRules, { companyId: c.companyId, expectedRevision: before.revision, profile: { displayName: "Alpha Cleaning", brandColor: "#1f5fbf", accentColor: "#1f5fbf" }, scheduling: before.scheduling, paymentPolicies: before.paymentPolicies, agreements: [], capabilities: {} } as never)).rejects.toThrow(/changed/i);
    expect((await rules()).capabilities).toMatchObject({ holds: true });
    // A visitor on the published form now sees the terms, and a test booking of the Owner's works with them.
    const visitor = await toCheckout(t, c, 9);
    expect(await see(t, visitor)).toMatchObject({ hold: { hash: expect.any(String), words: expect.any(String) } });
  });

  it("says plainly why Square can't do it, and leaves its links as they are", async () => {
    const { c } = await shopWith(flatSpec());
    await c.as.run(async (ctx) => {
      const row = (await ctx.db.query("financeSettings").collect()).find((r) => r.companyId === c.companyId);
      if (row) await ctx.db.patch(row._id, { paymentProvider: "square" });
      else await ctx.db.insert("financeSettings", { companyId: c.companyId, taxableServiceIds: [], paymentTermsDays: 7, allowPartialPayments: false, nextInvoiceNumber: 1001, invoicePrefix: "INV", revision: 0, updatedAt: NOW, paymentProvider: "square" });
    });
    expect((await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId })).holds).toMatchObject({ ready: false, code: "square", why: expect.stringContaining("Square payment links keep working") });
  });
});

describe("T05: across the clock change", () => {
  it("holds 48 elapsed hours before a visit after it, and names the day where the visit is", async () => {
    // Clocks go forward on Sunday, March 14, 2027. The visit is on Monday the 15th.
    const { t, c } = await shop300(stripe, { ...QUARTER, hold: HOLD }, { holds: true });
    const token = await toCheckout(t, c, 0);
    const days = (await t.query(api.bookingSessions.days, { token }))!.days.filter((d) => d.available).map((d) => d.date);
    await chooseOn(t, token, days.find((d) => d === "2027-03-15")!);
    await accept(t, token);
    const offer = (await see(t, token)).hold!;
    expect(offer).toMatchObject({ placedLabel: expect.stringContaining("Saturday, March 13") });
    await agreeHold(t, token);
    await payDeposit(stripe, t, await startDeposit(t, token));
    const [hold] = await holds(t);
    const job = (await records(t, c.companyId)).jobs[0]!;
    expect(hold!.dueAt).toBe(job.startsAt - 48 * HOUR);
    const local = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short", hour: "numeric", hourCycle: "h23" }).format(at);
    // An hour earlier by the clock on the wall, because that night has 23 hours.
    expect(Number(/(\d+)$/.exec(local(job.startsAt))![1]) - Number(/(\d+)$/.exec(local(hold!.dueAt))![1])).toBe(1);
    // Not a minute before, and then at once.
    vi.setSystemTime(hold!.dueAt - 1000);
    await t.mutation(internal.paymentHolds.sweep, { before: Date.now() });
    await soon(t);
    expect((await holds(t))[0]).toMatchObject({ state: "scheduled" });
    vi.setSystemTime(hold!.dueAt + 1);
    await t.mutation(internal.paymentHolds.sweep, { before: Date.now() });
    await soon(t);
    expect((await holds(t))[0]).toMatchObject({ state: "authorized" });
  });
});

describe("T09: two tabs", () => {
  it("credits the deposit that was paid, neutralizes the other form, and never asks for it again", async () => {
    const { t, c } = await shop300(stripe, { ...QUARTER, hold: HOLD }, { holds: true });
    const token = await toCheckout(t, c, 8);
    await agreeHold(t, token);
    const first = await startDeposit(t, token);
    const second = await startDeposit(t, token);
    await soon(t);
    const [one, two] = (await t.run((ctx) => Promise.all([ctx.db.get(first), ctx.db.get(second)])));
    expect(one).toMatchObject({ status: "canceled" });
    // The older form's payment went through at the bank in the moment it was replaced.
    Object.assign(stripe.state.intents.get(one!.stripe!.paymentIntentId!)!, { status: "requires_payment_method" });
    await payDeposit(stripe, t, first);
    const got = await records(t, c.companyId);
    expect(got.invoices.filter((i) => i.status !== "void")).toHaveLength(1);
    expect(got.invoices.find((i) => i.status !== "void")!.totals.paidCents).toBe(7500);
    expect(stripe.state.intents.get(two!.stripe!.paymentIntentId!)!.status).toBe("canceled");
    // A third tab gets no new form: the booking is made.
    const late = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-third-tab" }).catch(() => ({ refused: "closed" }));
    expect("paymentId" in late && late.paymentId !== first && late.paymentId !== second).toBe(false);
    expect((await holds(t)).length).toBe(1);
    expect((await see(t, token)).status).toBe("confirmed");
  });
});

describe("T10: more than one visit", () => {
  const plan = async (agree: boolean) => {
    const { t, c } = await planShop(repeatSpec());
    await connectStripe(c, stripe, () => settleAll(t));
    await choosePolicy(c, { ...QUARTER, hold: HOLD });
    await saveRules(c, { capabilities: { plans: true, holds: true } });
    const token = await toCalendar(t, c, { schedule: "every_14_days" });
    await chooseOn(t, token, await openDay(t, token, 8));
    await accept(t, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: (await see(t, token)).autopay!.hash });
    if (agree) await agreeHold(t, token);
    await payDeposit(stripe, t, await startDeposit(t, token));
    await soon(t);
    return { t, c, token };
  };

  it("holds each visit of a plan for its own price, only with its own permission, and skips the ones that are off", async () => {
    const { t, c } = await plan(true);
    const got = await records(t, c.companyId);
    const jobs = got.jobs.filter((j) => j.status === "scheduled").sort((a, b) => a.startsAt - b.startsAt);
    expect(jobs).toHaveLength(2);
    const authorization = (await t.run((ctx) => ctx.db.query("paymentAuthorizations").collect()))[0]!;
    expect(authorization).toMatchObject({ status: "active", maxCents: 10000, hold: { leadHours: 48 }, words: expect.stringContaining("For each later visit (every 14 days), Alpha Cleaning may do the same with a hold of up to $100.00") });
    // One planned hold for each visit, and no invoice for any later one yet.
    expect((await holds(t)).map((h) => h.jobId).sort()).toEqual(jobs.map((j) => j._id).sort());
    expect(got.invoices).toHaveLength(1);
    const [first, second] = jobs;
    await c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: second!._id, reason: "Away that week." });
    await soon(t);
    expect((await holds(t)).find((h) => h.jobId === second!._id)).toMatchObject({ state: "not_needed" });

    const to = async (at: number) => {
      if (at > Date.now()) vi.setSystemTime(at);
      await t.mutation(internal.paymentHolds.sweep, { before: Date.now() });
      await soon(t);
      await soon(t);
    };
    await to(first!.startsAt - 48 * HOUR + 1000);
    expect((await holds(t)).find((h) => h.jobId === first!._id)).toMatchObject({ state: "authorized" });
    // The daily pass books the plan ahead, and the visit it adds gets its own planned hold like the first ones did.
    await to(first!.startsAt + DAY);
    await t.mutation(internal.servicePlans.bookAll, {});
    await soon(t);
    const third = (await records(t, c.companyId)).jobs.sort((a, b) => a.startsAt - b.startsAt).at(-1)!;
    expect(third.startsAt).toBeGreaterThan(second!.startsAt);
    expect((await holds(t)).find((h) => h.jobId === third._id)).toMatchObject({ state: "scheduled" });
    expect((await holds(t)).find((h) => h.jobId === second!._id)).toMatchObject({ state: "not_needed" });
    await to(third.startsAt - 48 * HOUR + 1000);
    const held = (await holds(t)).find((h) => h.jobId === third._id)!;
    expect(held).toMatchObject({ state: "authorized", authorizedCents: 10000 });
    // Its invoice was made for the hold, asks the customer for nothing, and is the one the finished visit is billed on.
    const invoice = (await t.run((ctx) => ctx.db.get(held.invoiceId!)))!;
    expect(invoice).toMatchObject({ jobId: third._id, totals: { totalCents: 10000 } });
    expect(amountRequested(invoice)).toBe(0);
    await t.run((ctx) => ctx.db.patch(third._id, { status: "in_progress", completionReportedAt: Date.now() }));
    await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: third._id, decision: "close" });
    await soon(t);
    const after = await records(t, c.companyId);
    expect(after.invoices.filter((i) => i.jobId === third._id)).toMatchObject([{ status: "paid", totals: { paidCents: 10000 } }]);
    expect(stripe.holdBooks().taken).toEqual([10000]);
  });

  it("holds nothing for a plan whose customer agreed only to its later charges", async () => {
    const { t } = await plan(false);
    expect(await holds(t)).toEqual([]);
    expect((await t.run((ctx) => ctx.db.query("paymentAuthorizations").collect()))[0]!.hold).toBeUndefined();
  });

  it("closes the bill made early for a plan's visit when that visit is cancelled", async () => {
    const { t, c } = await plan(true);
    const jobs = (await records(t, c.companyId)).jobs.sort((a, b) => a.startsAt - b.startsAt);
    vi.setSystemTime(jobs[1]!.startsAt - 48 * HOUR + 1000);
    await t.mutation(internal.paymentHolds.sweep, { before: Date.now() });
    await soon(t);
    await soon(t);
    const held = (await holds(t)).find((h) => h.jobId === jobs[1]!._id)!;
    expect(held.state).toBe("authorized");
    await c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: jobs[1]!._id, reason: "Away." });
    await soon(t);
    expect((await t.run((ctx) => ctx.db.get(held._id)))!.state).toBe("released");
    expect((await t.run((ctx) => ctx.db.get(held.invoiceId!)))!).toMatchObject({ status: "void" });
  });

  it("offers no hold for two visits on one invoice", async () => {
    const { t, c } = await pairShop();
    await connectStripe(c, stripe, () => settleAll(t));
    await choosePolicy(c, { ...QUARTER, hold: HOLD });
    await saveRules(c, { capabilities: { pairs: true, holds: true } });
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    await chooseSecond(t, token, (await secondDaysOpen(t, token))[2]!);
    await acceptPair(t, token);
    await giveDetails(t, token);
    expect((await see(t, token)).hold).toBeNull();
  });

  it("offers no hold for a month's fee", async () => {
    const month = await planShop(packageSpec());
    await connectStripe(month.c, stripe, () => settleAll(month.t));
    await choosePolicy(month.c, { ...QUARTER, hold: HOLD });
    await saveRules(month.c, { capabilities: { plans: true, holds: true } });
    const at = await toCalendar(month.t, month.c);
    await chooseOn(month.t, at, await openDay(month.t, at, 8));
    await accept(month.t, at);
    await giveDetails(month.t, at);
    expect((await see(month.t, at)).hold).toBeNull();
  });
});

describe("T16: Dispatch on the day", () => {
  it("keeps the crew, its reminders and the payment apart, however often the day is looked at", async () => {
    const b = await bookProtected(stripe);
    const { t, c } = b;
    // Texting is set up, and two cleaners have phones.
    await readyMessaging(t, c.companyId, "Alpha Cleaning");
    const [lena, rosa] = await t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).filter((row) => row.companyId === c.companyId));
    for (const [cleaner, phone] of [[lena!, PHONES.Lena], [rosa!, PHONES.Rosa]] as const) await c.as.mutation(api.cleaners.update, { companyId: c.companyId, cleanerId: cleaner._id, phone });
    stripe.state.holds.answers = [{ decline: "stolen_card" }];
    await b.to(b.startsAt - 48 * HOUR + 1000);
    expect(await b.hold()).toMatchObject({ state: "action_required" });

    // Both are offered the one place, and both say yes at the same moment.
    for (const cleaner of [lena!, rosa!]) await c.as.mutation(api.assignments.offer, { companyId: c.companyId, jobId: b.jobId, cleanerId: cleaner._id, respondBy: b.startsAt - 3 * HOUR, payCents: 9000 });
    await flush(t);
    const answers = await Promise.allSettled([PHONES.Lena, PHONES.Rosa].map((phone) => t.mutation(api.links.acceptOffer, { token: linkFor(phone, "offer") })));
    const statuses = answers.map((entry) => (entry.status === "fulfilled" ? entry.value.status : "refused")).sort();
    expect(statuses[0]).toBe("accepted");
    expect(statuses[1]).not.toBe("accepted");
    await flush(t);
    const crew = () => t.run(async (ctx) => (await ctx.db.query("assignments").collect()).filter((row) => row.jobId === b.jobId && row.status === "accepted"));
    const [member] = await crew();
    expect(await crew()).toHaveLength(1);
    // What the cleaner opens says nothing about the customer's payment.
    const jobToken = answers.flatMap((entry) => (entry.status === "fulfilled" && entry.value.jobToken ? [entry.value.jobToken] : []))[0]!;
    const page = JSON.stringify(await t.query(api.links.job, { token: jobToken })).replace(/"(id|\w+Id)":"[^"]*"/g, "");
    expect(page.match(/deposit|authoriz|\bholds?\b|protect|declin|\bpaid\b|22500|30000|7500/gi) ?? []).toEqual([]);

    // The text service goes down before the start, across the turn of the hour, and comes back after it.
    const asked = () => mockOutbox.filter((row) => /check-in for your/.test(row.body) && row.result === "accepted").length;
    setMockOutage(true);
    vi.setSystemTime(b.startsAt + 5 * 60_000);
    await c.as.mutation(api.dispatchOps.askCleaner, { companyId: c.companyId, assignmentId: member!._id });
    await flush(t);
    expect(asked()).toBe(0);
    setMockOutage(false);
    // From five to the hour to a quarter past it, twice a minute: never two inside fifteen minutes.
    const sentAt: number[] = [];
    const edge = b.startsAt + 2 * HOUR;
    for (let at = edge - 5 * 60_000; at <= edge + 16 * 60_000; at += 30_000) {
      vi.setSystemTime(at);
      const had = asked();
      await c.as.mutation(api.dispatchOps.askCleaner, { companyId: c.companyId, assignmentId: member!._id }).catch(() => null);
      await flush(t);
      for (let i = had; i < asked(); i += 1) sentAt.push(at);
    }
    expect(sentAt.length).toBeGreaterThan(0);
    for (let i = 1; i < sentAt.length; i += 1) expect(sentAt[i]! - sentAt[i - 1]!).toBeGreaterThanOrEqual(15 * 60_000);

    // Neither the outage nor the card's refusal changed the other: the crew stands, the visit stands, $75 is paid and nothing more.
    expect((await crew()).map((row) => row._id)).toEqual([member!._id]);
    expect((await records(t, c.companyId)).jobs[0]!.status).toBe("scheduled");
    expect((await b.invoice()).totals).toMatchObject({ paidCents: 7500, balanceCents: 22500 });
    expect(stripe.holdBooks()).toEqual({ reserved: [], taken: [], released: 0 });
  });
});

describe("agents", () => {
  it("have no way to agree to a hold, place one, collect it or let it go", () => {
    const sources = import.meta.glob(["./agents/**/*.ts", "./lib/agents/**/*.ts", "./lib/chat/**/*.ts", "./chat*.ts", "./agentChat.ts", "./mcp*.ts", "!./**/*.test.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    const reaches = Object.entries(sources).filter(([, text]) => /paymentHolds|holdOperations|cardForms|api\.protect|internal\.protect|agreeHold|openHold\b|financeAutopay|lib\/finance\/holds"/.test(text)).map(([file]) => file);
    expect(reaches).toEqual([]);
  });
});

describe("ten companies, a thousand bookings", () => {
  it("holds and collects each one for its own company, to the cent, and reports how long the work took here", async () => {
    const b = await bookProtected(stripe);
    const { t } = b;
    const at = b.startsAt - 48 * HOUR + 1000;
    const from = await t.run(async (ctx) => {
      const hold = (await ctx.db.query("paymentHolds").collect())[0]!;
      const one = async <N extends "companies" | "stripeAccounts" | "bookingSettings" | "financeSettings" | "members">(table: N) => (await ctx.db.query(table).collect())[0]!;
      return { hold, authorization: (await ctx.db.get(hold.authorizationId))!, invoice: (await ctx.db.get(b.invoiceId))!, job: (await ctx.db.get(b.jobId))!, deposit: (await ctx.db.query("payments").collect()).find((p) => p.status === "succeeded")!, company: await one("companies"), account: await one("stripeAccounts"), booking: await one("bookingSettings"), finance: await one("financeSettings"), member: await one("members") };
    });
    const bare = <D extends { _id: unknown; _creationTime: number }>({ _id, _creationTime, ...rest }: D) => (void _id, void _creationTime, rest);
    // 200 in the first, the rest uneven: 160, 140, 120, 100, 90, 70, 60, 40, 20.
    const sizes = [200, 160, 140, 120, 100, 90, 70, 60, 40, 20];
    const made: { companyId: Id<"companies">; accountId: string; holdIds: Id<"paymentHolds">[]; jobIds: Id<"jobs">[]; invoiceIds: Id<"invoices">[]; memberId: Id<"members"> }[] = [];
    for (const [n, size] of sizes.entries()) {
      const accountId = `acct_stress${n}`;
      stripe.state.connected.customers.set(`cus_stress${n}`, { id: `cus_stress${n}`, account: accountId, metadata: { selestial_authorization: "" } });
      stripe.state.connected.cards.set(`pm_stress${n}`, { customer: `cus_stress${n}`, account: accountId });
      made.push(await t.run(async (ctx) => {
        const companyId = await ctx.db.insert("companies", { ...bare(from.company), name: `Company ${n}` });
        const memberId = await ctx.db.insert("members", { ...bare(from.member), companyId });
        await ctx.db.insert("stripeAccounts", { ...bare(from.account), companyId, accountId });
        await ctx.db.insert("bookingSettings", { ...bare(from.booking), companyId, handle: `company-${n}` });
        await ctx.db.insert("financeSettings", { ...bare(from.finance), companyId });
        const cleaner = (await ctx.db.query("cleaners").collect())[0]!;
        if (n === 0) for (let i = 0; i < 150; i += 1) await ctx.db.insert("cleaners", { ...bare(cleaner), companyId, name: `Cleaner ${i}` });
        const holdIds: Id<"paymentHolds">[] = [];
        const jobIds: Id<"jobs">[] = [];
        const invoiceIds: Id<"invoices">[] = [];
        for (let i = 0; i < size; i += 1) {
          // Overlapping visits, and the same amounts again and again: only their own ids tell them apart.
          const startsAt = b.startsAt + (i % 4) * 30 * 60_000;
          const jobId = await ctx.db.insert("jobs", { ...bare(from.job), companyId, startsAt, endsAt: startsAt + 2 * HOUR });
          const invoiceId = await ctx.db.insert("invoices", { ...bare(from.invoice), companyId, jobId, publicId: `stress-${n}-${i}`, bookingSessionId: undefined, protection: undefined });
          await ctx.db.insert("payments", { ...bare(from.deposit), companyId, invoiceId, clientKey: `stress-${n}-${i}`, stripe: { ...from.deposit.stripe!, accountId, paymentIntentId: `pi_stress${n}x${i}` } });
          const authorizationId = await ctx.db.insert("paymentAuthorizations", { ...bare(from.authorization), companyId, scope: { kind: "invoice", invoiceId }, stripe: { ...from.authorization.stripe, accountId, customerId: `cus_stress${n}`, paymentMethodId: `pm_stress${n}` } });
          const holdId = await ctx.db.insert("paymentHolds", { ...bare(from.hold), companyId, jobId, invoiceId, authorizationId, accountId, visitStartsAt: startsAt, visitEndsAt: startsAt + 2 * HOUR, dueAt: at - 1000, nextActionAt: at - 1000 });
          await ctx.db.patch(invoiceId, { protection: { holdId, stage: "scheduled" } });
          holdIds.push(holdId);
          jobIds.push(jobId);
          invoiceIds.push(invoiceId);
        }
        return { companyId, accountId, holdIds, jobIds, invoiceIds, memberId };
      }));
    }
    vi.setSystemTime(at);
    const took: number[] = [];
    const timed = async <R>(work: () => Promise<R>) => {
      const from = clock();
      const out = await work();
      took.push(clock() - from);
      return out;
    };
    // One sweep for all of them. Every page after the first is its own step.
    await t.mutation(internal.paymentHolds.sweep, { before: at });
    for (let i = 0; i < 25; i += 1) {
      vi.advanceTimersByTime(20);
      await t.finishInProgressScheduledFunctions();
    }
    const states = await t.run(async (ctx) => Promise.all(made.flatMap((m) => m.holdIds).map(async (id) => (await ctx.db.get(id))!.state)));
    expect(states).toHaveLength(1000);
    expect(states.filter((state) => state !== "authorized")).toEqual([]);
    for (const [n, m] of made.entries()) expect(stripe.holdBooks(m.accountId).reserved).toEqual(Array.from({ length: sizes[n]! }, () => 22500));

    vi.setSystemTime(b.startsAt + 5 * HOUR);
    for (const m of made) await t.run(async (ctx) => { for (const jobId of m.jobIds) await ctx.db.patch(jobId, { status: "completed", completionReview: { decision: "closed", by: m.memberId, at: Date.now() } }); });
    for (const m of made) for (const invoiceId of m.invoiceIds) await timed(() => t.mutation(internal.financeAutopay.run, { invoiceId }));
    for (let i = 0; i < 25; i += 1) {
      vi.advanceTimersByTime(20);
      await t.finishInProgressScheduledFunctions();
    }
    for (const [n, m] of made.entries()) {
      const paid = await t.run(async (ctx) => Promise.all(m.invoiceIds.map(async (id) => (await ctx.db.get(id))!)));
      expect(paid.filter((i) => i.status !== "paid" || i.totals.paidCents !== 30000 || i.totals.balanceCents !== 0 || i.protection)).toEqual([]);
      expect(stripe.holdBooks(m.accountId)).toEqual({ reserved: [], taken: Array.from({ length: sizes[n]! }, () => 22500), released: 0 });
    }
    // Every request once: a thousand holds, a thousand collections, plus the booking everything was copied from.
    expect(stripe.state.calls.filter((call) => call.path.endsWith("/capture"))).toHaveLength(1000);
    const sorted = took.sort((a, x) => a - x);
    const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!.toFixed(1);
    console.log(`1,000 bookings in 10 companies: 1,000 held, 1,000 collected, 0 lost. Starting a collection in this in-memory backend: p50 ${pick(0.5)} ms, p95 ${pick(0.95)} ms, max ${pick(1)} ms, n=${sorted.length}. Not a measure of a deployment.`);
  });
});
