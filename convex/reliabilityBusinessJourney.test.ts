/**
 * One company from sign-up to its reports, on one set of records (docs/reliability/44-stress-pass.md). The Owner starts the
 * free trial in setup, approves the launch, connects Stripe and hires a cleaner; a customer books on the published page and
 * pays the deposit; Dispatch staffs the visit; the cleaner works it; the Owner closes it; the rest is paid; the cleaner is
 * paid; and every report counts the same visit and the same cents. Nothing is reseeded to get past a step: a step that needs
 * a record has to find the one the step before it made.
 *
 * A second company with the same customer's name, phone and email is there the whole time, and must not change. Each step
 * that can't be taken back is also done twice, or loses its answer. Stripe, Autumn, texts and email are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeStripe } from "../tests/fakeStripe";
import { approve as approveLaunch, decide, items, launchEnv, outside, pass, SERVER_KEY } from "../tests/goLiveHarness";
import { company, dispatchCleaner, drainScheduled, readyMessaging, start, type T } from "../tests/harness";
import { activationsOf, answer, buyFromSetup, launchOnSale, newOwner, overview, setupRow, soon, type Owner } from "../tests/onboardingHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import { mockEmailOutbox } from "./lib/email/provider";
import { payToken } from "./lib/finance/payLinks";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";
import { mockOutbox } from "./lib/messaging/provider";

vi.mock("./lib/launch/creative/raster", () => import("../tests/fakeRaster"));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WEBHOOK = "whsec_journey_tests";
const DANA = { firstName: "Dana", lastName: "Whitfield", email: "dana@example.test", phone: "(410) 555-0199" };
const LENA_PHONE = "+14105550123";

let t: T;
let stripe: ReturnType<typeof fakeStripe>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
  launchEnv();
  outside();
  for (const [name, value] of Object.entries({ AGENT_PLAN_REQUIRED: "on", EARLY_OFFER: "off", FREE_TRIAL: "on", STRIPE_SECRET_KEY: "sk_test_fake", STRIPE_PUBLISHABLE_KEY: "pk_test_fake", STRIPE_CONNECT_WEBHOOK_SECRET: WEBHOOK, MESSAGING_PROVIDER: "mock", APP_ORIGIN: "https://app.launch.test" })) vi.stubEnv(name, value);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  mockEmailOutbox.length = 0;
  mockOutbox.length = 0;
  t = start();
});
afterEach(async () => {
  vi.useRealTimers();
  await drainScheduled(t);
  setStripeTransportForTests(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const rows = async <N extends TableNames>(table: N, companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query(table).collect())).filter((row) => (row as { companyId?: unknown }).companyId === companyId);
/** Stripe's notice for one payment, signed, delivered as many times as asked. */
async function notice(intentId: string, times = 1) {
  const account = stripe.state.intents.get(intentId)!.account;
  const body = JSON.stringify({ id: `evt_${intentId}`, type: "payment_intent.succeeded", account, livemode: false, data: { object: { id: intentId, object: "payment_intent" } } });
  for (let i = 0; i < times; i += 1) {
    const reply = await t.fetch("/webhooks/stripe", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": await signForTests(WEBHOOK, body, Math.floor(Date.now() / 1000)) }, body });
    expect(reply.status).toBe(200);
  }
  await soon(t, 3);
}
/** The newest link of one kind texted to a number. */
function texted(phone: string, purpose: string) {
  for (const row of [...mockOutbox].reverse()) {
    const found = row.to.endsWith(phone.slice(-10)) && row.result === "accepted" ? new RegExp(`/c/${purpose}/([A-Za-z0-9_.-]+)`).exec(row.body)?.[1] : null;
    if (found) return found;
  }
  throw new Error(`No ${purpose} link was texted to ${phone}: ${mockOutbox.map((row) => `${row.to} ${row.body.slice(0, 80)}`).join("\n")}`);
}
/** Everything a company holds, to show that nothing in it moved. */
async function snapshot(companyId: Id<"companies">) {
  const out: Record<string, unknown> = {};
  for (const table of ["customers", "properties", "jobs", "assignments", "invoices", "payments", "messages", "tasks", "bookingSessions", "salesInquiries", "events"] as TableNames[]) out[table] = await rows(table, companyId);
  return JSON.stringify(out);
}

describe("one company from sign-up to its reports", () => {
  it("keeps one booking, one visit, one invoice and the same cents all the way through", async () => {
    // ── Another company that already knows the same person ────────────────────────────────────────
    const other = await company(t, "owner-b", "Bayside Cleaning");
    const theirs = await other.as.mutation(api.customers.create, { companyId: other.companyId, name: "Dana Whitfield", kind: "home", email: DANA.email, phone: DANA.phone } as never);
    await soon(t, 2);
    const before = await snapshot(other.companyId);

    // ── The trial, from setup ─────────────────────────────────────────────────────────────────────
    await launchOnSale(t);
    const owner: Owner = await newOwner(t, { stripe });
    const { as, companyId } = owner;
    await answer(owner, "sales", ["retention"], { answers: { "services.cadence": "biweekly", "pricing.path": "later" }, step: "build" });
    await buyFromSetup(t, owner, "operate");
    await buyFromSetup(t, owner, "operate").catch(() => undefined);
    await soon(t, 60);
    expect((await overview(owner)).access).toMatchObject({ state: "trial", planName: "Operate" });
    expect(billing.state.calls.filter((call) => call.path === "/v1/billing.attach")).toHaveLength(1);
    expect(billing.customerFor(`company_${companyId}`).invoices).toEqual([]);
    expect(await activationsOf(t, companyId)).toHaveLength(1);
    const setup = await setupRow(t, companyId);
    expect(setup.attempt).toMatchObject({ state: "built" });
    expect(setup.milestones.firstUsableAt, "a first result exists").toBeTruthy();

    // ── Going live ────────────────────────────────────────────────────────────────────────────────
    await as.mutation(api.configure.saveCosts, { companyId, pay: { model: "hourly", hourlyCents: 2000, burdenPercent: 12 }, targetMarginPercent: 45, minimumJobCents: 12000, suppliesPerVisitCents: 800 });
    await as.mutation(api.configure.saveAvailability, { companyId, serviceAreas: ["21201"], hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 480, endMinute: 1020 })) });
    await as.mutation(api.financeStripe.connect, { companyId });
    await soon(t, 3);
    stripe.activate([...stripe.state.accounts.keys()][0]!);
    await as.mutation(api.financeStripe.refreshAccount, { companyId });
    await soon(t, 3);
    const smsNumber = await readyMessaging(t, companyId, "Harbor Home Cleaning");
    expect(smsNumber).toBeTruthy();
    const lena = await dispatchCleaner(as, companyId, "Lena Ortiz", { areas: ["21201"], hourlyCents: 2000 } as never);
    await as.mutation(api.cleaners.update, { companyId, cleanerId: lena, phone: LENA_PHONE });
    for (const action of ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.send_reminder"]) await as.mutation(api.permissions.set, { companyId, action, level: "execute" });
    await decide(owner, (d) => { d.authorize = { ...d.authorize, media: false, research: false }; });
    await approveLaunch(owner);
    await approveLaunch(owner).catch(() => undefined);
    await pass(t, 180);
    expect((await items(t, companyId)).get("form:residential")).toMatchObject({ state: "done" });

    // ── A customer books on the published page ───────────────────────────────────────────────────
    const handle = (await as.query(api.bookingExperiences.rules, { companyId })).handle!;
    const started = await t.mutation(api.bookingPublic.start, { secret: SERVER_KEY, handle, slug: "home-cleaning", postalCode: "21201", attribution: { source: "google", medium: "cpc", campaign: "winter", referrer: "", landing: "/b" }, visitorKey: "dana-1" });
    const token = started.token!;
    expect(token, JSON.stringify(started)).toBeTruthy();
    const view = async () => {
      const v = await t.query(api.bookingSessions.view, { token });
      if (v.ended) throw new Error("The booking link ended.");
      return v;
    };
    await t.mutation(api.bookingSessions.setContact, { token, ...DANA, textOk: false });
    const card = (await view()).size.area;
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 3, bathrooms: 2, halfBaths: 0, ...(card?.kind === "cards" ? { sizeKey: card.cards[0]!.key } : { area: 1800 }) });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: "standard-clean", addOns: [], answers: {} });
    const date = (await t.query(api.bookingSessions.days, { token }))!.days.find((day) => day.available)!.date;
    const slot = (await t.query(api.bookingSessions.slots, { token, date }))!.find((row) => row.available)!;
    expect(await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt })).toMatchObject({ ok: true });
    const quoted = await view();
    const total = quoted.quote!.grandTotalCents!;
    const deposit = quoted.quote!.dueNowCents;
    expect(deposit).toBeGreaterThan(0);
    expect(deposit).toBeLessThan(total);
    await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quoted.quote!.inputHash, grandTotalCents: total, dueNowCents: deposit });
    await t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Elm St", city: "Baltimore", region: "MD", postalCode: "21201" }, answers: Object.fromEntries(quoted.questions.filter((row) => row.required).map((row) => [row.id, row.options[0] ?? "I'll be home"])) });
    const terms = (await view()).agreement;
    if (terms?.required) expect(await t.mutation(api.bookingPublic.sign, { secret: SERVER_KEY, token, signerName: "Dana Whitfield", contentHash: terms.hash!, visitorKey: "dana-1", userAgent: "test" })).toMatchObject({ ok: true });
    // The answer to "Pay" is lost and it is pressed again: the same payment.
    const paying = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "dana-client-key-0001" });
    const again = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "dana-client-key-0001" });
    if (!("paymentId" in paying) || !("paymentId" in again)) throw new Error(JSON.stringify(paying));
    expect(again.paymentId).toBe(paying.paymentId);
    await soon(t, 3);
    const depositIntent = stripe.intentsFor(paying.paymentId)[0]!;
    expect(depositIntent.amount).toBe(deposit);
    stripe.settle(depositIntent.id, "succeeded");
    // Stripe's notice three times over, after the page came back by itself.
    await notice(depositIntent.id, 3);
    await soon(t, 10);

    const sessions = await rows("bookingSessions", companyId);
    expect(sessions).toMatchObject([{ status: "confirmed" }]);
    const jobs = await rows("jobs", companyId);
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    expect(job).toMatchObject({ startsAt: slot.startsAt, status: "scheduled", priceCents: total });
    const [invoice] = await rows("invoices", companyId);
    expect(await rows("invoices", companyId)).toHaveLength(1);
    expect(invoice!.totals).toMatchObject({ totalCents: total, paidCents: deposit, balanceCents: total - deposit });
    const customers = (await rows("customers", companyId)).filter((row) => row.email === DANA.email);
    expect(customers).toHaveLength(1);
    expect(customers[0]!._id).not.toBe(theirs);

    // ── Dispatch staffs it, once ─────────────────────────────────────────────────────────────────
    await soon(t, 5);
    await t.mutation(internal.dispatch.sweep, {});
    await soon(t, 5);
    const accepted = await t.mutation(api.links.acceptOffer, { token: texted(LENA_PHONE, "offer") });
    await t.mutation(api.links.acceptOffer, { token: texted(LENA_PHONE, "offer") }).catch(() => undefined);
    const jobToken = accepted.jobToken!;
    await soon(t, 3);
    const crew = (await rows("assignments", companyId)).filter((row) => row.status === "accepted");
    expect(crew).toMatchObject([{ jobId: job._id, cleanerId: lena }]);

    // ── The visit ────────────────────────────────────────────────────────────────────────────────
    const at = (minutes: number) => vi.setSystemTime(job.startsAt + minutes * MINUTE);
    at(-90);
    for (let i = 0; i < 2; i += 1) await t.mutation(internal.dispatchOps.monitor, {});
    await soon(t, 3);
    expect((await rows("messages", companyId)).filter((row) => row.purpose === "reminder" && row.assignmentId === crew[0]!._id), "one reminder to the cleaner").toHaveLength(1);
    at(2);
    await t.mutation(api.links.checkInJob, { token: jobToken });
    const list = (await t.query(api.links.job, { token: jobToken, asOf: Date.now() })).detail!.checklist;
    expect(list.length, "the checklist sold with the service is on the visit").toBeGreaterThan(0);
    for (const item of list) if (!item.requiresPhoto) await t.mutation(api.links.setChecklistItem, { token: jobToken, itemId: item.id, state: "done" });
    at(120);
    const submitted = await t.mutation(api.links.submitJob, { token: jobToken, incomplete: false } as never).catch((error: unknown) => ({ refused: (error as { data?: { message?: string } }).data?.message ?? String(error) }));
    if ("refused" in (submitted as object)) await t.mutation(api.links.submitJob, { token: jobToken, incomplete: true, note: "Photos could not be taken today" } as never);
    await soon(t, 3);
    expect((await t.run((ctx) => ctx.db.get(job._id)))!.status, "reported done is not closed").toBe("in_progress");
    expect((await rows("payments", companyId)).filter((row) => row.status === "succeeded"), "nothing more was taken").toHaveLength(1);

    // ── Closed, and the rest paid ────────────────────────────────────────────────────────────────
    at(180);
    for (const report of (await rows("jobReports", companyId)).filter((row) => row.status === "awaiting_decision")) await as.mutation(api.dispatchOps.decideReport, { companyId, reportId: report._id, decision: "acknowledged" });
    await as.mutation(api.jobs.reviewCompletion, { companyId, jobId: job._id, decision: "close" });
    await as.mutation(api.jobs.reviewCompletion, { companyId, jobId: job._id, decision: "close" }).catch(() => undefined);
    await soon(t, 5);
    const link = (await payToken((await t.run((ctx) => ctx.db.get(invoice!._id)))!))!;
    // The booking page said the rest is invoiced after the visit: closing it asks for the rest, once, and sends nothing by itself.
    expect((await rows("events", companyId)).filter((row) => row.type === "invoice.balance_requested")).toHaveLength(1);
    expect((await rows("messages", companyId)).filter((row) => row.invoiceId === invoice!._id)).toEqual([]);
    expect((await t.query(api.pay.view, { token: link }))!.requestedCents).toBe(total - deposit);
    const rest = await t.mutation(api.pay.start, { token: link, amountCents: total - deposit, tipCents: 0, clientKey: "dana-pay-key-0001" });
    await soon(t, 3);
    const restIntent = stripe.intentsFor(rest.paymentId!)[0]!;
    // The money is taken and the browser closes: only Stripe's notice, late and twice, tells Selestial.
    stripe.settle(restIntent.id, "succeeded");
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await notice(restIntent.id, 2);
    const paid = (await t.run((ctx) => ctx.db.get(invoice!._id)))!;
    expect(paid.totals).toMatchObject({ totalCents: total, paidCents: total, balanceCents: 0 });
    const took = [...stripe.state.intents.values()].filter((row) => row.status === "succeeded");
    expect(took.map((row) => row.amount).sort((a, b) => a - b), "what Stripe took is what the books say").toEqual([deposit, total - deposit].sort((a, b) => a - b));

    // ── The cleaner is owed what the visit came to, and paid once ───────────────────────────────
    await as.mutation(api.teamPay.refresh, { companyId });
    const pay = async () => (await as.query(api.teamPay.overview, { companyId, filter: "all" })).rows.filter((row) => row.cleaner === "Lena Ortiz");
    let [earning] = await pay();
    // $20.00 an hour from 11:02 to 1:00, to the minute she worked, and never the 4 h 40 min that was scheduled.
    expect(earning).toMatchObject({ jobId: job._id, minutes: 118, totalCents: 3933, status: "needs_review" });
    expect(await as.mutation(api.teamPay.approve, { companyId, earningId: earning!.id, bindsTo: "an-older-screen" })).toMatchObject({ ok: false });
    expect(await as.mutation(api.teamPay.approve, { companyId, earningId: earning!.id, bindsTo: earning!.bindsTo! })).toMatchObject({ ok: true });
    expect((await pay())[0], "approved is not paid").toMatchObject({ status: "approved", owedCents: 3933 });
    const sending = await as.query(api.teamPay.paymentPreview, { companyId, cleanerId: lena, earningIds: [earning!.id] });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(Date.now());
    for (let i = 0; i < 2; i += 1) await as.mutation(api.teamPay.recordPayment, { companyId, cleanerId: lena, earningIds: [earning!.id], method: "check", stage: "paid", paidOn: today, reference: "#101", note: null, confirmedPaid: true, bindsTo: sending.bindsTo, clientKey: "lena-pay-key-0001" });
    [earning] = await pay();
    expect(earning).toMatchObject({ status: "paid", owedCents: 0 });
    expect(await rows("teamPayments", companyId)).toHaveLength(1);

    // ── The reports ──────────────────────────────────────────────────────────────────────────────
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: (await t.run((ctx) => ctx.db.get(companyId)))!.timezone }).format(job.startsAt);
    const period = { companyId, asOf: Date.now(), preset: "custom" as const, from: day, to: day, comparison: "previous_period" as const, filters: {} };
    const revenue = await as.query(api.performance.revenue, period);
    expect(revenue.metrics.completed_revenue).toMatchObject({ value: total, extras: { completedVisits: 1, pricedVisits: 1 } });
    // Finance, Performance and the customer's own page say the same cents about the same visit.
    const finance = await as.query(api.finance.overview, { companyId, period: "this_month" });
    expect(finance.metrics).toMatchObject({ collected: { cents: total, count: 2 }, invoiced: { cents: total, count: 1 }, outstanding: { cents: 0, count: 0 }, overdue: { cents: 0 } });
    // The deposit came the day before the visit, and the rest on the day.
    expect((await as.query(api.performance.cash, period)).metrics.net_collections).toMatchObject({ value: total - deposit });
    const eve = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(job.startsAt - 24 * HOUR);
    expect((await as.query(api.performance.cash, { ...period, from: eve })).metrics.net_collections).toMatchObject({ value: total });
    expect(await t.query(api.pay.view, { token: link })).toMatchObject({ state: "paid", requestedCents: 0 });
    const client = { companyId, customerId: customers[0]!._id };
    expect((await as.query(api.clients.year, { ...client, asOf: Date.now() })).visits).toEqual([job.startsAt]);
    expect((await as.query(api.clientBilling.summary, client)).invoices).toMatchObject([{ state: "paid", totalCents: total, balanceCents: 0 }]);
    // Nobody is asked about a visit that is closed: what is left is Retention's own question about a first service.
    expect((await rows("approvals", companyId)).filter((row) => row.status === "pending").map((row) => row.action)).toEqual(["retention.request_feedback"]);
    const history = (await as.query(api.details.get, { companyId, ref: { kind: "job", id: job._id }, asOf: Date.now() })).history.map((row) => row.text).join("\n");
    expect(history).toMatch(/accepted/i);

    // The other company still has exactly what it had.
    expect(await snapshot(other.companyId)).toBe(before);
  }, 120_000);
});
