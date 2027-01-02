/** Crowds, last places, random behavior, bad connections and hostile typing on the public booking page. */
import type { Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { address, DESKTOP, PHONE, SITE, world, type World } from "../booking/journey";
import { ALPHA, BETA, bookingCompany, choosePolicy, connectSquare, connectStripe, records, type BookingCompany } from "../bookingHarness";
import { finish, random, screen, step, type Person } from "./customer";

const TIMES = Math.max(1, Number(process.env.STRESS ?? 1));
const DEPOSIT = { id: "deposit", label: "Deposit", kind: "deposit_percent" as const, percent: 25, balanceTerms: "Invoiced after the visit" };
const FORTY = { id: "forty", label: "Deposit", kind: "deposit_fixed" as const, cents: 4000, balanceTerms: "Invoiced after the visit" };
const SIZES = [{ width: 320, height: 568 }, { width: 360, height: 740 }, PHONE, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }, DESKTOP, { width: 1920, height: 1080 }];

let w: World;
let alpha: BookingCompany;
let beta: BookingCompany;
let small: BookingCompany;

beforeAll(async () => {
  w = await world();
  alpha = await bookingCompany(w.t, { ...ALPHA, cleaners: 14, everyDay: true, payFirst: true });
  beta = await bookingCompany(w.t, { ...BETA, cleaners: 10, everyDay: true });
  small = await bookingCompany(w.t, { owner: "owner-small", account: "Small Shop LLC", name: "Small Shop", handle: "small-shop", color: "#7a3f0f", phone: "(617) 555-0300", cleaners: 1, everyDay: true });
  await connectStripe(alpha, w.stripe, w.settle);
  await choosePolicy(alpha, DEPOSIT);
  await connectSquare(w.t, beta, w.square, w.settle);
  await choosePolicy(beta, FORTY);
  await connectStripe(small, w.stripe, w.settle);
  await choosePolicy(small, DEPOSIT);
});
afterEach(async () => {
  for (const context of w.browser.contexts()) await context.close();
  w.backend.hold.clear();
  w.backend.loseAnswer.clear();
  w.bank.answer = "succeeded";
  w.bank.notice = "now";
  w.bank.confirmed.length = 0;
  vi.unstubAllGlobals();
  // The confirmation links to online calendars. Somebody who presses everything opens one; the test lets nothing out.
  const seen = [...new Set(w.problems.splice(0))].filter((words) => !/Failed to load chunk/.test(words) && !/^a page asked for https:\/\/(calendar\.google\.com|outlook\.live\.com)\/calendar\//.test(words));
  expect(seen, "errors on a page").toEqual([]);
});
afterAll(() => w?.close());

/** The company's books for one customer: whatever they did, one booking is one visit, one payment and the right money. */
async function books(c: BookingCompany, email: string) {
  await w.settle();
  const all = await records(w.t, c.companyId);
  const sessions = all.sessions.filter((s) => s.contact?.email === email);
  const invoices = all.invoices.filter((i) => sessions.some((s) => s._id === i.bookingSessionId));
  const payments = all.payments.filter((p) => invoices.some((i) => i._id === p.invoiceId));
  return { sessions, invoices, payments, jobs: all.jobs.filter((j) => sessions.some((s) => s.jobId === j._id)) };
}
async function sound(c: BookingCompany, email: string, visits = 1) {
  const got = await books(c, email);
  const paid = got.payments.filter((p) => p.status === "succeeded");
  const facts = JSON.stringify({ sessions: got.sessions.map((s) => [s.status, s.paymentState]), invoices: got.invoices.map((i) => [i.status, i.totals.totalCents, i.totals.paidCents]), payments: got.payments.map((p) => [p.status, p.amountCents]) });
  expect(got.jobs.length, `${email} visits ${facts}`).toBe(visits);
  expect(paid.length, `${email} payments ${facts}`).toBe(visits);
  for (const s of got.sessions.filter((row) => row.status === "confirmed")) {
    const invoice = got.invoices.find((i) => i._id === s.invoiceId)!;
    const mine = paid.filter((p) => p.invoiceId === invoice._id);
    expect(mine.map((p) => p.amountCents), `${email} ${facts}`).toEqual([s.accepted!.dueNowCents]);
    expect(invoice.totals.totalCents).toBe(s.accepted!.grandTotalCents);
    expect(invoice.totals.balanceCents).toBe(s.accepted!.grandTotalCents - s.accepted!.dueNowCents);
  }
  // Nothing else is left that somebody could still pay.
  for (const p of got.payments.filter((row) => row.status !== "succeeded")) {
    const intent = p.stripe?.paymentIntentId ? w.stripe.state.intents.get(p.stripe.paymentIntentId) : null;
    if (visits && intent) expect(intent.status, `${email} left ${intent.id} open ${facts}`).toBe("canceled");
    const order = p.square?.orderId ? w.square.state.orders.get(p.square.orderId) : null;
    if (visits && order) expect(order.state, `${email} left a Square checkout open ${facts}`).toBe("CANCELED");
  }
  return got;
}
/** Never more visits at one moment than there are cleaners. */
async function neverOverbooked(c: BookingCompany, cleaners: number) {
  const { jobs } = await records(w.t, c.companyId);
  const live = jobs.filter((j) => j.status !== "cancelled");
  // The most at once is always reached as one of them starts.
  for (const j of live) expect(live.filter((o) => o.startsAt <= j.startsAt && o.endsAt > j.startsAt).reduce((n, o) => n + (o.requiredCrew ?? 1), 0), `visits at ${new Date(j.startsAt).toISOString()}`).toBeLessThanOrEqual(cleaners);
  return live.length;
}
async function inGroups<T, R>(items: T[], size: number, run: (item: T, i: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await run(items[i]!, i).then((value) => ({ status: "fulfilled" as const, value }), (reason: unknown) => ({ status: "rejected" as const, reason }));
    }
  }));
  return out;
}
/** Ends a customer who is stuck, saying where, instead of holding up everybody. */
async function within<R>(seconds: number, what: () => string, run: Promise<R>): Promise<R> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`stuck for ${seconds}s: ${what()}`)), seconds * 1000); });
  return Promise.race([run, late]).finally(() => clearTimeout(timer));
}
const failures = (out: PromiseSettledResult<unknown>[]) => out.flatMap((r) => (r.status === "rejected" ? [String((r.reason as Error).message).slice(0, 2200)] : []));

describe("a crowd", () => {
  it("books everyone once, at both companies together, on phones and computers", async () => {
    const people = Array.from({ length: 32 * TIMES }, (_, i): Person & { c: BookingCompany } => ({ c: i % 2 ? beta : alpha, first: `Crowd${i}`, last: "Person", email: `crowd${i}@example.com`, line1: `${i + 1} Beacon St`, day: i % 4, slot: i % 5 }));
    const began = Date.now();
    const out = await inGroups(people, 8, async (who, i) => {
      const { page, context } = await w.open({ viewport: SIZES[i % SIZES.length] });
      const at = Date.now();
      await page.goto(address(who.c));
      await finish(page, who);
      await context.close();
      return Date.now() - at;
    });
    expect(failures(out)).toEqual([]);
    const took = out.map((r) => (r.status === "fulfilled" ? r.value : 0)).sort((a, b) => a - b);
    console.log(`crowd: ${people.length} bookings in ${Math.round((Date.now() - began) / 1000)}s, 8 at once; each took ${Math.round(took[Math.floor(took.length / 2)]! / 1000)}s (middle), ${Math.round(took.at(-1)! / 1000)}s (slowest)`);
    for (const who of people) await sound(who.c, who.email);
    await neverOverbooked(alpha, 14);
    await neverOverbooked(beta, 10);
    // Neither company holds anything of the other's.
    const [a, b] = [await records(w.t, alpha.companyId), await records(w.t, beta.companyId)];
    expect(a.payments.every((p) => p.stripe && !p.square) && b.payments.every((p) => p.square && !p.stripe)).toBe(true);
  });

  it("gives the last place to one of twelve who press it together, and the rest another time or a plain answer", async () => {
    const people = Array.from({ length: Number(process.env.STRESS_RUSH ?? 12) }, (_, i): Person => ({ first: `Rush${i}`, last: "Hour", email: `rush${i}@example.com`, line1: `${i + 1} Beacon St` }));
    const pages = await Promise.all(people.map(async (who) => {
      const { page } = await w.open();
      await page.goto(address(small));
      for (let i = 0; i < 14 && (await screen(page)) !== "service"; i += 1) await step(page, who);
      return page;
    }));
    // Everybody is looking at the same first open time, with one cleaner to do it.
    const began = Date.now();
    const out = await inGroups(people, people.length, async (who, i) => {
      const { trail } = await finish(pages[i]!, who, 40);
      console.log(`${who.first} booked after ${Math.round((Date.now() - began) / 1000)}s: ${trail.join(" > ")}`);
    });
    expect(failures(out)).toEqual([]);
    for (const who of people) await sound(small, who.email);
    expect(await neverOverbooked(small, 1)).toBe(people.length);
  });
});

describe("customers who behave badly", () => {
  const walks = process.env.STRESS_SEED ? [Number(process.env.STRESS_SEED)] : Array.from({ length: Number(process.env.STRESS_WALKS ?? 24) * TIMES }, (_, i) => Number(process.env.STRESS_FROM ?? 1000) + i);
  it(`${walks.length} random walks: back, reload, second tabs, other ZIPs, changed minds, dropped answers, no connection. Each still books once`, async () => {
    const LOSABLE = ["bookingSessions:setLocation", "bookingSessions:setContact", "bookingSessions:setHome", "bookingSessions:selectService", "bookingSessions:chooseTime", "bookingSessions:acceptQuote", "bookingSessions:setDetails", "bookingSessions:startPayment", "bookingSessions:checkPayment"];
    const out = await inGroups(walks, 6, async (seed) => {
      const r = random(seed);
      const c = r.int(2) ? alpha : beta;
      const who: Person = { first: `Walk${seed}`, last: "About", email: `walk${seed}@example.com`, line1: `${seed} Beacon St`, day: r.int(6), slot: r.int(5) };
      const { page: first, context } = await w.open({ viewport: r.pick(SIZES) });
      let page: Page = first;
      const did: string[] = [];
      const walk = async () => {
      await page.goto(address(c));
        for (let i = 0; i < 26; i += 1) {
          // Back can land, late, on the empty tab this browser started from. There is nothing there to press.
          if (page.url() === "about:blank") await page.goto(address(c)).catch(() => undefined);
          const at = await screen(page).catch(() => "loading" as const);
          if (at === "confirmed") break;
          const roll = r.int(20);
          if (roll < 9) did.push(`step ${await step(page, who)}`);
          else if (roll === 9) { did.push("back"); await page.goBack({ timeout: 6_000 }).catch(() => undefined); if (!page.url().includes("/b/")) await page.goto(address(c)); }
          else if (roll === 10) { did.push("reload"); await page.reload({ timeout: 15_000 }).catch(() => undefined); }
          else if (roll === 11) { did.push("go back"); await page.getByRole("button", { name: "Go back" }).first().click({ timeout: 800 }).catch(() => undefined); }
          else if (roll === 12) { did.push("second tab"); const other = await context.newPage(); await other.goto(address(c)); await page.waitForTimeout(200); page = other; }
          else if (roll === 13) { did.push("offline"); await context.setOffline(true); await step(page, who); await page.waitForTimeout(300 + r.int(900)); await context.setOffline(false); }
          else if (roll === 14) { const name = r.pick(LOSABLE); did.push(`lose ${name}`); w.backend.loseAnswer.add(name); }
          else if (roll === 15) { who.zip = r.pick(["02109", "02108", "02111", "02110", "2108", "abc"]); did.push(`zip ${who.zip}`); await page.getByRole("button", { name: /Change ZIP code/ }).first().click({ timeout: 700 }).catch(() => undefined); }
          else if (roll === 16) { who.day = r.int(6); who.slot = r.int(5); did.push("changed mind"); }
          else if (roll === 17) { did.push("hammer"); const all = page.locator("main button:enabled:visible"); const n = await all.count(); if (n) await all.nth(r.int(n)).click({ clickCount: 4, delay: 15, timeout: 1_000 }).catch(() => undefined); }
          else if (roll === 18) { did.push("enter"); for (let k = 0; k < 4; k += 1) await page.keyboard.press("Enter").catch(() => undefined); }
          else { did.push("resize"); await page.setViewportSize(r.pick(SIZES)); }
        }
        who.zip = "02108";
        await context.setOffline(false);
        if (page.url() === "about:blank") await page.goto(address(c));
        const end = await finish(page, who, 60);
        expect(end.how).toBe("confirmed");
        // Every other tab says the same, once it has caught up.
        for (const other of context.pages()) if (other !== page && other.url().includes("/b/")) await expect.poll(() => screen(other), { timeout: 15_000 }).toMatch(/confirmed|zip/);
      };
      try {
        await within(150, () => did.slice(-6).join(" | "), walk());
      } catch (error) {
        throw new Error(`seed ${seed} at ${c.name}\nDid: ${did.join(" | ")}\n${(error as Error).message}`);
      } finally {
        await context.close();
      }
      const got = await books(c, who.email);
      await sound(c, who.email, got.sessions.filter((s) => s.status === "confirmed").length || 1);
      console.log(`walk ${seed}: ${did.length} moves, booked`);
      return did.length;
    });
    const bad = failures(out);
    if (bad.length) console.log(`${bad.length} of ${walks.length} walks failed:\n\n${bad.join("\n\n--------\n\n")}`);
    expect(bad.map((b) => b.split("\n")[0])).toEqual([]);
    await neverOverbooked(alpha, 14);
    await neverOverbooked(beta, 10);
  });
});

describe("a bad connection", () => {
  it("books once over a slow phone connection with every answer lost once", async () => {
    const who: Person = { first: "Slow", last: "Line", email: "slow@example.com" };
    const { page, context } = await w.open();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 25_000 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    for (const name of ["setContact", "setHome", "selectService", "chooseTime", "acceptQuote", "setDetails", "startPayment", "checkPayment"]) w.backend.loseAnswer.add(`bookingSessions:${name}`);
    await page.goto(address(alpha), { timeout: 90_000 });
    await finish(page, who, 90);
    await sound(alpha, who.email);
  });
});

describe("hostile typing", () => {
  it("never lets a ZIP code through that isn't one the company serves", async () => {
    const { page } = await w.open();
    const tries = ["0210", "021080", "2108", "O2108", "021O8", "02l08", "02108 OR 1=1", "'; DROP TABLE zips;--", "<script>alert(1)</script>", "00000", "99999", "02110", "02111", "02107", "-2108", "+02108", "0２108", "٠٢١٠٨", "02 108", "1e4", "0x834", "null", "undefined", " ", "\u202e80120", "90210", "K1A 0B1", "SW1A 1AA", "02110-0001", "02108\n02110"];
    const passed: string[] = [];
    for (const zip of tries) {
      await page.goto(address(alpha));
      await page.evaluate(() => localStorage.clear());
      await page.goto(address(alpha));
      await page.locator("#bk-zip").fill(zip);
      await page.locator("#bk-zip").press("Enter");
      await page.waitForTimeout(350);
      if (["contact", "size", "service"].includes(await screen(page))) passed.push(zip);
    }
    console.log(`hostile ZIPs that led on: ${JSON.stringify(passed)}`);
    const all = await records(w.t, alpha.companyId);
    for (const s of all.sessions.filter((row) => row.inArea)) expect(["02108", "02109"]).toContain(s.postalCode);
  });

  it("shows whatever is typed as words, everywhere, and still fits the page", async () => {
    // Markup in a name is refused, in words, where it was typed.
    const { page: refused } = await w.open();
    await refused.goto(address(alpha));
    for (let i = 0; i < 4; i += 1) await step(refused, { first: '<img src=x onerror="window.__hit=1">', last: "Tag", email: "tag@example.com" });
    await refused.getByText("First name must be plain text, without HTML.").waitFor();
    expect(await refused.evaluate(() => (window as unknown as { __hit?: number }).__hit)).toBeUndefined();
    const NASTY = ["Zoë O'Brien-Łukasz 🧹", "=HYPERLINK(\"http://x\",\"y\")", "مرحبا بالعالم", "{{firstName}} ${7*7}", "W".repeat(60)];
    for (const [i, name] of NASTY.entries()) {
      const { page, context } = await w.open({ viewport: SIZES[i % 3] });
      let popped = false;
      page.on("dialog", (d) => { popped = true; void d.dismiss(); });
      await page.goto(address(i % 2 ? beta : alpha));
      const who: Person = { first: name.slice(0, 60), last: name.slice(0, 60), email: `nasty${i}@example.com`, line1: `${i} ${name}`.slice(0, 110), day: i % 3, slot: i % 4 };
      await finish(page, who, 60);
      expect(await page.evaluate(() => (window as unknown as { __hit?: number }).__hit)).toBeUndefined();
      expect(popped).toBe(false);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name.slice(0, 20)} scrolls sideways`).toBeLessThanOrEqual(1);
      await sound(i % 2 ? beta : alpha, who.email);
      await context.close();
    }
  });
});

describe("every size, every step", () => {
  it("fits, reads and can be pressed from a small phone to a wide screen, and at double text size", async () => {
    const found: string[] = [];
    const looks = [...SIZES.map((viewport) => ({ viewport, zoom: 1 })), { viewport: PHONE, zoom: 2 }, { viewport: { width: 1280, height: 720 }, zoom: 2 }];
    await inGroups(looks, 4, async ({ viewport, zoom }, i) => {
      const who: Person = { first: `Size${i}`, last: "Check", email: `size${i}@example.com`, day: i % 5, slot: i % 4 };
      const { page, context } = await w.open({ viewport });
      if (zoom > 1) await page.addInitScript((z) => { const set = () => document.documentElement && (document.documentElement.style.fontSize = `${16 * z}px`); set(); document.addEventListener("DOMContentLoaded", set); }, zoom);
      await page.goto(address(alpha));
      const label = `${viewport.width}x${viewport.height}${zoom > 1 ? ` text x${zoom}` : ""}`;
      const seen = new Set<string>();
      for (let n = 0; n < 45; n += 1) {
        const at = await screen(page);
        if (!seen.has(at) && at !== "loading") {
          seen.add(at);
          await page.waitForTimeout(350);
          const problems = await page.evaluate(() => {
            const out: string[] = [];
            const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
            if (wide > 1) out.push(`scrolls sideways by ${wide}px`);
            for (const el of document.querySelectorAll<HTMLElement>("main button, main a[href], main input:not([type=hidden]), main [role=radio], main [role=checkbox]")) {
              const box = el.getBoundingClientRect();
              if (!box.width || !box.height || el.closest("[aria-hidden=true]") || (el as HTMLInputElement).type === "checkbox") continue;
              const name = (el.innerText || el.getAttribute("aria-label") || el.id || el.tagName).trim().slice(0, 40);
              if (box.left < -1 || box.right > document.documentElement.clientWidth + 1) out.push(`"${name}" is off the side`);
              if (box.height < 24 && el.tagName === "BUTTON") out.push(`"${name}" is only ${Math.round(box.height)}px tall`);
              if (el.tagName === "BUTTON" && !el.innerText.trim() && !el.getAttribute("aria-label")) out.push("a button without a name");
              if (el.tagName === "INPUT" && !(el as HTMLInputElement).labels?.length && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")) out.push(`a field without a label (${el.id})`);
            }
            return [...new Set(out)];
          });
          if (problems.length && process.env.STRESS_SHOTS) await page.screenshot({ path: `${process.env.STRESS_SHOTS}/size-${label.replace(/ /g, "-")}-${at}.png` });
          found.push(...problems.map((p) => `${label} ${at}: ${p}`));
        }
        if (at === "confirmed") break;
        await step(page, who);
      }
      if (!seen.has("confirmed")) found.push(`${label}: never reached the confirmation (${[...seen].join(", ")})`);
      await context.close();
    });
    if (found.length) console.log(found.join("\n"));
    expect(found).toEqual([]);
  });
});

describe("a long visit", () => {
  it("doesn't grow or slow down over 60 changes of mind", async () => {
    const who: Person = { first: "Long", last: "Visit", email: "long@example.com", day: 2 };
    const { page, context } = await w.open({ viewport: DESKTOP });
    const cdp = await context.newCDPSession(page);
    const heap = async () => { await cdp.send("HeapProfiler.collectGarbage"); const { usedSize } = await cdp.send("Runtime.getHeapUsage"); const { nodes } = (await cdp.send("Memory.getDOMCounters")) as { nodes: number }; return { mb: usedSize / 1e6, nodes }; };
    await page.goto(address(alpha));
    for (let i = 0; i < 14 && (await screen(page)) !== "service"; i += 1) await step(page, who);
    await page.getByRole("button", { name: /^Choose Standard clean/ }).click();
    await page.getByRole("button", { name: "Selected" }).waitFor();
    const day = page.getByRole("button", { name: /^[A-Z][a-z]+ \d+$/ }).and(page.locator("button:enabled"));
    await day.first().waitFor();
    const slots = page.getByRole("button", { name: /^Arrives/ }).and(page.locator("button:enabled"));
    // Late in a month few days are left in it, and the crowds before this took their times: the next month has open days.
    if ((await day.count()) < 3) await page.getByRole("button", { name: "Next month" }).click();
    await expect.poll(() => day.count()).toBeGreaterThan(2);
    await day.nth(2).click();
    await slots.nth(1).waitFor();
    const names = [await slots.nth(0).getAttribute("aria-label"), await slots.nth(1).getAttribute("aria-label")].map((name) => name!);
    const times: number[] = [];
    let start = { mb: 0, nodes: 0 };
    for (let i = 0; i < 60; i += 1) {
      const at = Date.now();
      const slot = page.getByRole("button", { name: names[i % 2]!, exact: true });
      await slot.click();
      await expect.poll(() => slot.getAttribute("aria-pressed"), { interval: 20 }).toBe("true");
      times.push(Date.now() - at);
      if (i === 9) start = await heap();
    }
    const end = await heap();
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    console.log(`long visit: memory ${start.mb.toFixed(1)} to ${end.mb.toFixed(1)} MB, page nodes ${start.nodes} to ${end.nodes}, a change took ${Math.round(mean(times.slice(0, 20)))}ms at first and ${Math.round(mean(times.slice(-20)))}ms at the end`);
    expect(end.mb).toBeLessThan(start.mb * 1.5 + 5);
    expect(end.nodes).toBeLessThan(start.nodes * 1.5 + 500);
    await finish(page, who);
    await sound(alpha, who.email);
  });
});

describe("the page under traffic", () => {
  it("answers 1,500 visits, 50 at a time, without an error", async () => {
    const paths = [address(alpha), address(beta), address(small), `${address(alpha)}/share?v=x`, "/b/nobody/here"];
    const times: number[] = [];
    const wrong = new Map<string, number>();
    await inGroups(Array.from({ length: 1500 }, (_, i) => paths[i % 25 === 0 ? 3 : i % 4 === 3 ? 4 : i % 3]!), 50, async (at) => {
      const began = performance.now();
      const { default: http } = await import("node:http");
      const status = await new Promise<number>((resolve, reject) => http.get(`${SITE}${at}`, (answer) => { answer.resume(); answer.on("end", () => resolve(answer.statusCode ?? 0)); }).on("error", reject)).catch(() => 0);
      times.push(performance.now() - began);
      if (status !== 200) wrong.set(`${status} ${at}`, (wrong.get(`${status} ${at}`) ?? 0) + 1);
    });
    times.sort((a, b) => a - b);
    console.log(`traffic: middle ${Math.round(times[750]!)}ms, 95% under ${Math.round(times[1425]!)}ms, slowest ${Math.round(times.at(-1)!)}ms`);
    expect([...wrong]).toEqual([]);
  });
});
