/**
 * The whole buying journey, many customers at once: the form, the deposit, the email with the invoice, the crew, the
 * finished visit and the last dollar. The first company is set up like the first operator: it serves a distance, one
 * cleaner is ready, and its clean needs two people. The second sells everything the newer offers allow.
 */
import type { Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { bookingClaim } from "../../convex/lib/booking/messages";
import { address, contact, DESKTOP, details, enterZip, forward, PHONE, SITE, range, time, world, type World } from "../booking/journey";
import { ALPHA, bookingCompany, choosePolicy, cleanSpec, connectStripe, editForm, records, saveCoverage, saveRules, type BookingCompany } from "../bookingHarness";
import { dispatchCleaner } from "../harness";
import { alsoOffer, DEEP, ENDING, FRESH_START, HALF, offerToo, packageSpec, repeatSpec, STANDARD } from "../offerHarness";
import { finish, random, screen, step, type Person } from "./customer";

const OFFICE = { id: "main-office", label: "Main office", lat: 42.3584, lng: -71.0636, miles: 5 };
const RULES = { mode: "capacity" as const, noticeHours: 12, horizonDays: 45, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 };
const SIZES = [{ width: 360, height: 740 }, PHONE, { width: 820, height: 1180 }, DESKTOP];
const SEED = Number(process.env.STRESS_SEED ?? 527);
let w: World;
let nova: BookingCompany;
let shop: BookingCompany;

/** What the map says, by what the address is called. */
function map() {
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body));
    if (/tigerweb/.test(url)) return json({ features: [{ attributes: { INTPTLAT: "+42.3570", INTPTLON: "-071.0640" } }] });
    if (/Broken/.test(url)) throw new TypeError("the map is down");
    if (/Unmapped/.test(url)) return json({ result: { addressMatches: [] } });
    return json({ result: { addressMatches: [{ matchedAddress: "X", coordinates: /Faraway/.test(url) ? { x: -118.24, y: 34.05 } : { x: -71.0637, y: 42.3585 } }] } });
  });
}

beforeAll(async () => {
  w = await world();
  const asks = [
    { id: "home-size", label: "Home size (sq ft)", kind: "number" as const, required: false, options: [], walkthroughIf: null },
    { id: "beds", label: "Bedrooms", kind: "number" as const, required: true, options: [], walkthroughIf: null },
    { id: "way-in", label: "How will the crew get in", kind: "text" as const, required: true, options: [], walkthroughIf: null },
  ];
  nova = await bookingCompany(w.t, { owner: "owner-nova", account: "Nova Shine LLC", name: "Nova Shine", handle: "nova-shine", payFirst: true, color: "#6838ef", phone: "(617) 555-0111", cleaners: 1, everyDay: true, spec: cleanSpec({ team: { crewSize: 2, maxCrew: 3, maxVisitMinutes: 480, skills: [], arrivalWindowMinutes: 60 }, questions: asks }) });
  await saveRules(nova, { scheduling: RULES });
  await connectStripe(nova, w.stripe, w.settle);
  await choosePolicy(nova, HALF);
  await saveCoverage(nova, { radii: [OFFICE] });

  shop = await bookingCompany(w.t, { ...ALPHA, cleaners: 12, everyDay: true, spec: repeatSpec() });
  await connectStripe(shop, w.stripe, w.settle);
  await choosePolicy(shop, { ...HALF, offerAutopay: true } as typeof HALF);
  const deep = await alsoOffer(shop, DEEP());
  const second = await alsoOffer(shop, STANDARD());
  const monthly = await offerToo(shop, packageSpec());
  await saveRules(shop, { scheduling: RULES, capabilities: { pairs: true, plans: true, auto_balance: true, credits: true, referrals: true } });
  await editForm(shop, (def) => {
    def.services.offered.find((o) => o.serviceKey === shop.serviceKey)!.repeat = { collect: "card", cancellation: ENDING, firstKey: deep };
    def.services.offered.find((o) => o.serviceKey === monthly)!.repeat = { collect: "card", cancellation: ENDING };
    def.services.offered.push({ ...def.services.offered[0]!, serviceKey: deep, repeat: undefined });
    def.services.pairs = [{ ...FRESH_START, first: { serviceKey: deep }, second: { serviceKey: second, off: { kind: "percent", value: 50 } } }];
  });
});
afterEach(async ({ task }) => {
  if (task.result?.state === "fail") console.log(`What the pages said when "${task.name}" failed:\n${(await w.said()).slice(0, 6000)}`);
  for (const context of w.browser.contexts()) await context.close();
  vi.unstubAllGlobals();
  w.bank.answer = "succeeded";
  w.bank.notice = "now";
  expect([...new Set(w.problems.splice(0))]).toEqual([]);
});
afterAll(() => w?.close());

async function crowd<P>(people: P[], size: number, run: (who: P, i: number) => Promise<void>): Promise<string[]> {
  const bad: string[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < people.length) {
      const i = next++;
      await run(people[i]!, i).catch((error: Error) => void bad.push(`${i}: ${JSON.stringify(people[i]).slice(0, 90)}\n${error.message.slice(0, 1500)}`));
    }
  }));
  return bad;
}
const mine = async (c: BookingCompany, email: string) => {
  const all = await records(w.t, c.companyId);
  const session = all.sessions.filter((s) => s.contact?.email === email).sort((a, b) => b._creationTime - a._creationTime)[0]!;
  const invoices = all.invoices.filter((i) => i.bookingSessionId === session._id && i.status !== "void");
  return { session, invoices, jobs: all.jobs.filter((j) => j._id === session.jobId || j.purchase?.sessionId === session._id), payments: all.payments.filter((p) => invoices.some((i) => i._id === p.invoiceId)) };
};
/** What Stripe took on a company's account, and what its books say was paid. They are the same money. */
async function sameMoney(c: BookingCompany) {
  const { account, all } = await w.t.run(async (ctx) => ({ account: (await ctx.db.query("stripeAccounts").collect()).find((a) => a.companyId === c.companyId)!.accountId!, all: await ctx.db.query("payments").collect() }));
  const taken = [...w.stripe.state.intents.values()].filter((pi) => pi.account === account && pi.status === "succeeded");
  const kept = all.filter((p) => p.companyId === c.companyId && p.status === "succeeded" && p.source === "stripe");
  expect(kept.map((p) => p.stripe!.paymentIntentId).sort()).toEqual(taken.map((pi) => pi.id).sort());
  expect(kept.reduce((n, p) => n + p.amountCents + (p.tipCents ?? 0), 0)).toBe(taken.reduce((n, pi) => n + pi.amount, 0));
  for (const i of (await records(w.t, c.companyId)).invoices) expect(i.totals.paidCents, `${i.number} paid`).toBe(kept.filter((p) => p.invoiceId === i._id).reduce((n, p) => n + p.amountCents, 0));
}
/** The office sends a crew, they do it, and the Owner closes the visit. */
async function work(c: BookingCompany, job: Doc<"jobs">, crew: Id<"cleaners">[]) {
  const { as, companyId } = c;
  const rows = () => w.t.run(async (ctx) => (await ctx.db.query("assignments").collect()).filter((a) => a.jobId === job._id && ["offered", "accepted"].includes(a.status)));
  for (const cleanerId of crew.slice(0, job.requiredCrew ?? 1)) {
    let row = (await rows()).find((a) => a.cleanerId === cleanerId);
    if (!row) {
      await as.mutation(api.assignments.offer, { companyId, jobId: job._id, cleanerId, respondBy: Math.min(Date.now() + 60 * 60_000, job.startsAt - 60_000), payCents: 6000, allowTightSchedule: true });
      row = (await rows()).find((a) => a.cleanerId === cleanerId)!;
    }
    if (row.status === "offered") await as.mutation(api.assignments.recordAnswer, { companyId, assignmentId: row._id, answer: "accepted" });
  }
  await as.mutation(api.jobs.start, { companyId, jobId: job._id });
  await w.t.run((ctx) => ctx.db.patch(job._id, { completionReportedAt: Date.now() }));
  await as.mutation(api.jobs.reviewCompletion, { companyId, jobId: job._id, decision: "close" });
}
/** The Owner presses Request balance in the moment the visit is closed, before it is asked for by itself: it is asked for once. */
async function askForRest(c: BookingCompany, session: Doc<"bookingSessions">) {
  await c.as.mutation(api.finance.requestBalance, { companyId: c.companyId, invoiceId: session.invoiceId!, dueDate: null });
}
/** The link in the confirmation the customer was sent. */
async function invoiceLink(session: Doc<"bookingSessions">): Promise<string> {
  const body = await w.t.run(async (ctx) => {
    const message = (await ctx.db.query("messages").collect()).find((m) => m.bookingSessionId === session._id && m.purpose === "booking_confirmation")!;
    const claimed = await bookingClaim(ctx, message);
    return "body" in claimed ? claimed.body : claimed.problem;
  });
  const link = /https?:\/\/[^/\s]+(\/c\/pay\/\S+)/.exec(body);
  if (!link) throw new Error(`no invoice link in: ${body}`);
  return `${SITE}${link[1]}`;
}
/** Pays what an invoice asks for, whatever the first card does. */
async function payRest(page: Page, link: string) {
  if (link) await page.goto(link);
  const paid = page.getByText("Paid in full").first();
  for (let i = 0; i < 40 && !(await paid.isVisible()); i += 1) {
    const press = page.getByRole("button", { name: /^(Continue to pay|Pay \$|Try again|Check payment status)/ }).and(page.locator("button:enabled")).first();
    if (await press.count()) await press.click({ timeout: 1_500 }).catch(() => undefined);
    await page.waitForTimeout(250);
  }
  await paid.waitFor({ timeout: 15_000 });
}

describe("a company with a distance, one ready cleaner and a two-person clean", () => {
  it("takes twenty customers from the first ZIP code to the last dollar", async () => {
    map();
    const r = random(SEED);
    const streets = ["Beacon St", "Unmapped Way", "Beacon St", "Broken Rd", "Faraway Blvd"];
    const people = Array.from({ length: 20 }, (_, i): Person & { street: string } => ({ first: `Nova${i}`, last: "Journey", email: `nova${i}@example.com`, street: streets[i % 5]!, line1: `${i + 1} ${streets[i % 5]!}`, day: r.int(5), slot: r.int(6) }));
    const served = people.filter((p) => p.street !== "Faraway Blvd");
    const began = Date.now();
    const bad = await crowd(people, 6, async (who, i) => {
      const { page, context } = await w.open({ viewport: SIZES[i % SIZES.length] });
      await page.goto(address(nova));
      if (who.street === "Faraway Blvd") {
        // The ZIP code is inside the distance, so the deposit comes first. The address isn't: a person agrees or refunds it.
        const waits = async () => (await mine(nova, who.email).catch(() => null))?.session?.status === "needs_attention";
        for (let n = 0; n < 60 && !(await waits()); n += 1) await step(page, who);
        expect(await waits()).toBe(true);
      } else expect((await finish(page, who, 70)).how).toBe("confirmed");
      await context.close();
    });
    expect(bad).toEqual([]);
    await w.settle();
    console.log(`nova: ${people.length} customers in ${Math.round((Date.now() - began) / 1000)}s`);
    const got = await Promise.all(served.map(async (who) => ({ who, ...(await mine(nova, who.email)) })));
    for (const g of got) {
      expect([g.who.email, g.session.status, g.jobs.length, g.invoices.length, g.payments.filter((p) => p.status === "succeeded").map((p) => p.amountCents)]).toEqual([g.who.email, "confirmed", 1, 1, [7000]]);
      expect(g.jobs[0]!.requiredCrew).toBe(2);
      // Only the addresses the map doesn't know are for somebody to check, each once.
      const checks = (await records(w.t, nova.companyId)).tasks.filter((t) => t.key === `booking-address:${g.session._id}`);
      expect(checks.length, g.who.street).toBe(/Unmapped|Broken/.test(g.who.street) ? 1 : 0);
    }
    const all = await records(w.t, nova.companyId);
    for (const who of people.filter((p) => !served.includes(p))) {
      const got = await mine(nova, who.email);
      expect([got.jobs, got.payments.filter((p) => p.status === "succeeded").map((p) => p.amountCents)]).toEqual([[], [7000]]);
    }
    // One visit at a time: that is all a team that can't staff it offers.
    const times = all.jobs.map((j) => [j.startsAt, j.endsAt] as const).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < times.length; i += 1) expect(times[i]![0], "two visits at once").toBeGreaterThanOrEqual(times[i - 1]![1]);
    await sameMoney(nova);

    // The office finds a second pair of hands, the crew does each visit, and the Owner closes it.
    const first = await w.t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).find((x) => x.companyId === nova.companyId)!._id);
    const helper = await dispatchCleaner(nova.as, nova.companyId, "Second Pair", { areas: ["02108", "02109"] });
    await nova.as.mutation(api.availability.setWeek, { companyId: nova.companyId, cleanerId: helper, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 7 * 60, endMinute: 20 * 60 })) });
    for (const g of got) await work(nova, g.jobs[0]!, [first, helper]);
    for (const g of got) await askForRest(nova, g.session);
    await w.settle();

    // Everybody opens the invoice from their email and pays the rest, some twice at once, some with a card that fails first.
    const unpaid = await crowd(got, 6, async (g, i) => {
      const link = await invoiceLink(g.session);
      const { page, context } = await w.open({ viewport: SIZES[i % SIZES.length] });
      if (i % 3 === 0) {
        const other = await context.newPage();
        await Promise.all([payRest(page, link), payRest(other, link)]);
      } else await payRest(page, link);
      await page.reload();
      await page.getByText("Paid in full").first().waitFor();
      expect(await page.getByRole("button", { name: /pay/i }).count()).toBe(0);
      await context.close();
    });
    expect(unpaid).toEqual([]);
    await w.settle();
    for (const g of got) {
      const now = await mine(nova, g.who.email);
      expect(now.invoices[0], g.who.email).toMatchObject({ status: "paid", totals: { totalCents: 14000, paidCents: 14000, balanceCents: 0 } });
      expect(now.payments.filter((p) => p.status === "succeeded").map((p) => p.amountCents)).toEqual([7000, 7000]);
      expect((await w.t.run((ctx) => ctx.db.get(g.jobs[0]!._id)))!.status).toBe("completed");
    }
    await sameMoney(nova);
  });
});

describe("a company that sells every newer offer", () => {
  const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
  type Buyer = { kind: "plan" | "pair" | "rest" | "monthly" | "plain"; name: string; day: number };
  async function pickIn(page: Page, group: string, n: number) {
    const area = page.locator("#bk-schedule").getByRole("group", { name: group, exact: true });
    const days = area.getByRole("button", { name: new RegExp(`^(${MONTHS}) \\d+$`) }).and(page.locator("button:enabled"));
    await days.first().waitFor();
    await days.nth(Math.min(n, (await days.count()) - 1)).click();
    await area.getByRole("button", { name: /^Arrives/ }).and(page.locator("button:enabled")).first().click();
    await area.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
  }
  async function buy(page: Page, who: Buyer) {
    await page.goto(address(shop));
    await enterZip(page, "02108");
    await contact(page, [who.name, "Vale"]);
    await range(page);
    const choose = { plan: "Home clean", rest: "Home clean", plain: "Deep clean", monthly: "Monthly plan", pair: "Fresh start" }[who.kind];
    await page.getByRole("button", { name: new RegExp(`^Choose ${choose}`) }).click();
    if (who.kind === "plan") {
      await page.getByRole("radio", { name: /^Every 14 days/ }).click();
      await page.getByText("Then $100.00 for each visit, every 14 days.").waitFor();
    }
    // Somebody else can take a time while it is being pressed; a person then presses another.
    const again = async (run: () => Promise<void>) => { for (let n = 0; ; n += 1) { try { return await run(); } catch (error) { if (n === 3) throw error; } } };
    if (who.kind === "pair") {
      await again(() => pickIn(page, "First visit", who.day));
      await again(() => pickIn(page, "Second visit", who.day));
    } else await again(() => time(page));
    await forward(page);
    await details(page, `${who.name.replace(/\D/g, "")} Park St`);
    await forward(page);
    const box = who.kind === "plan" || who.kind === "monthly" ? page.getByRole("region", { name: "Your plan" }).getByRole("checkbox") : who.kind === "rest" ? page.getByRole("checkbox", { name: /I allow Alpha Cleaning to save the card/ }) : null;
    if (box) {
      await box.click();
      await expect.poll(() => box.getAttribute("aria-checked"), { timeout: 8_000 }).toBe("true");
    }
    await page.getByLabel("Test card").waitFor();
    if (box) await expect.poll(async () => (await mine(shop, `${who.name.toLowerCase()}@example.com`)).payments.some((p) => p.authorizationId && p.status === "awaiting_customer"), { timeout: 10_000 }).toBe(true);
    const confirmed = page.getByText("Booking confirmed");
    for (let i = 0; i < 30 && !(await confirmed.isVisible()); i += 1) {
      await page.getByRole("button", { name: /^(Pay \$|Check payment status)/ }).and(page.locator("button:enabled")).last().click({ timeout: 1_500 }).catch(() => undefined);
      await page.waitForTimeout(300);
    }
    await confirmed.waitFor();
  }

  it("sells plans, two visits, saved cards and plain visits side by side, keeps them when the switches go off, and collects each exactly once", async () => {
    const kinds = ["plan", "pair", "rest", "monthly", "plain"] as const;
    const buyers = Array.from({ length: 20 }, (_, i): Buyer => ({ kind: kinds[i % 5]!, name: `Buyer${i}`, day: i % 3 }));
    let done = 0;
    const bad = await crowd(buyers, 5, async (who, i) => {
      const { page, context } = await w.open({ viewport: SIZES[i % SIZES.length] });
      await buy(page, who);
      done += 1;
      await context.close();
    });
    expect(bad).toEqual([]);
    expect(done).toBe(buyers.length);
    await w.settle();
    const due = { plan: 9000, pair: 16000, rest: 9000, monthly: 15000, plain: 12000 };
    const plans = await w.t.run((ctx) => ctx.db.query("servicePlans").collect());
    for (const who of buyers) {
      const got = await mine(shop, `${who.name.toLowerCase()}@example.com`);
      const facts = `${who.name} ${who.kind} ${JSON.stringify(got.payments.map((p) => [p.status, p.amountCents]))} ${JSON.stringify(got.invoices.map((i) => i.totals))}`;
      expect(got.session.status, facts).toBe("confirmed");
      expect(got.jobs.length, facts).toBe(who.kind === "pair" ? 2 : 1);
      expect(got.invoices.length, facts).toBe(1);
      expect(got.payments.filter((p) => p.status === "succeeded").length, facts).toBe(1);
      if (who.kind !== "plan") expect(got.payments.find((p) => p.status === "succeeded")!.amountCents, facts).toBe(who.kind === "rest" ? got.session.accepted!.dueNowCents : due[who.kind]);
      expect(plans.filter((p) => p._id === got.session.planId).length, facts).toBe(who.kind === "plan" || who.kind === "monthly" ? 1 : 0);
    }
    expect(plans.length).toBe(8);
    await sameMoney(shop);

    // Half the visits are done while the switches are on and half after they go off. What was bought stays either way. With
    // the switch on the saved card pays the rest, once; with it off nothing is charged by itself and the link collects it.
    const cleaners = await w.t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).filter((x) => x.companyId === shop.companyId && x.status === "ready").map((x) => x._id));
    let next = 0;
    const settleUp = async (who: Buyer, on: boolean) => {
      const email = `${who.name.toLowerCase()}@example.com`;
      for (const { _id } of (await mine(shop, email)).jobs) {
        for (let tries = 0; ; tries += 1) {
          try { await work(shop, (await w.t.run((ctx) => ctx.db.get(_id)))!, [cleaners[(next += 1) % cleaners.length]!]); break; } catch (error) { if (tries >= cleaners.length) throw error; }
        }
      }
      await w.settle();
      for (let i = 0; i < 3; i += 1) { await w.t.mutation(internal.financeAutopay.sweep, {}); await w.t.mutation(internal.financeStripe.reconcile, {}); await w.settle(); }
      const got = await mine(shop, email);
      const auto = got.payments.filter((p) => p.automatic);
      const facts = `${who.name} ${who.kind} ${on ? "on" : "off"} ${JSON.stringify(got.payments.map((p) => [p.status, p.amountCents, Boolean(p.automatic)]))} ${JSON.stringify(got.invoices.map((i) => [i.status, i.totals.balanceCents]))}`;
      const agreed = who.kind === "plan" || who.kind === "rest" || who.kind === "monthly";
      expect(auto.map((p) => p.status), facts).toEqual(on && agreed ? ["succeeded"] : []);
      if (!auto.length) {
        // Closing the visit asked for it, for a booking whose card isn't charged: nobody has to press Request balance.
        expect(got.invoices[0]!.balanceRequestedAt, facts).toEqual(expect.any(Number));
        const { page, context } = await w.open();
        await payRest(page, await invoiceLink(got.session));
        await context.close();
        await w.settle();
      }
      expect((await mine(shop, email)).invoices[0], facts).toMatchObject({ status: "paid", totals: { balanceCents: 0 } });
    };
    for (const who of buyers.slice(0, 10)) await settleUp(who, true);
    await sameMoney(shop);
    await saveRules(shop, { capabilities: {} });
    for (const who of buyers.slice(10)) await settleUp(who, false);
    await sameMoney(shop);

    // Nothing of it is sold any more.
    const { page } = await w.open();
    await page.goto(address(shop));
    await enterZip(page, "02108");
    await contact(page, ["After", "Switches"]);
    await range(page);
    await page.getByRole("button", { name: /^Choose Home clean/ }).click();
    await page.getByRole("button", { name: "Selected" }).waitFor();
    expect(await page.getByRole("radio", { name: /^Every 14 days/ }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /^Choose Fresh start/ }).count()).toBe(0);
  });
});

describe("a page whose own code never arrives", () => {
  it("comes back by itself, or with one press, whichever piece of it is lost once", async () => {
    map();
    const first = await w.open();
    const scripts = new Set<string>();
    first.page.on("request", (request) => { if (request.resourceType() === "script" && request.url().includes("/_next/static/")) scripts.add(request.url()); });
    await first.page.goto(address(nova));
    await enterZip(first.page, "02108");
    await contact(first.page, ["Every", "Piece"]);
    await range(first.page);
    await first.page.waitForTimeout(1_000);
    expect(scripts.size).toBeGreaterThan(5);
    const kept = await first.context.storageState();
    const bad = await crowd([...scripts], 6, async (lost) => {
      const { page, context } = await w.open({ viewport: PHONE });
      await context.addInitScript((items) => { for (const { name, value } of items) if (!localStorage.getItem(name)) localStorage.setItem(name, value); }, kept.origins[0]?.localStorage ?? []);
      let left = 1;
      await context.route(lost, (route) => (left-- > 0 ? route.abort() : route.fallback()));
      await page.goto(address(nova));
      const again = page.getByRole("button", { name: /^Reload the page/ });
      for (let i = 0; i < 60 && (await screen(page).catch(() => "loading")) !== "size"; i += 1) {
        if (await again.isVisible().catch(() => false)) await again.click({ timeout: 1_000 }).catch(() => undefined);
        await page.waitForTimeout(500);
      }
      expect(await screen(page)).toBe("size");
      expect(await page.locator("body").innerText()).not.toContain("Selestial support");
      await context.close();
    });
    expect(bad).toEqual([]);
    // What the browser says about a piece it couldn't load is what this check is about.
    w.problems.splice(0, w.problems.length, ...w.problems.filter((words) => !/ChunkLoadError|Failed to load chunk/.test(words)));
  }, 300_000);

  it("shows a way to load it again, and keeps what was typed", async () => {
    map();
    const { page, context } = await w.open({ viewport: PHONE });
    await page.goto(address(nova));
    await enterZip(page, "02108");
    await contact(page, ["Dropped", "Line"]);
    await page.getByRole("heading", { name: /home|property|size/i }).first().waitFor();
    const scripts = /\/_next\/static\/.*\.js/;
    await context.route(scripts, (route) => route.abort());
    await page.reload();
    expect(await screen(page)).toBe("loading");
    const again = page.getByRole("button", { name: "Reload the page" });
    expect(await again.isVisible()).toBe(false);
    await again.waitFor({ timeout: 25_000 });
    await context.unroute(scripts);
    await again.click();
    await expect.poll(() => screen(page), { timeout: 15_000 }).toMatch(/size|service/);
    await context.close();
  });
});
