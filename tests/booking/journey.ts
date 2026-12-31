/** What every booking journey shares: the running site, a customer's browser, the stand-in bank, and what no page may do. */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";

import type { Browser, BrowserContext, BrowserContextOptions, Page } from "playwright";
import { expect, vi } from "vitest";

import { setSquareTransportForTests } from "../../convex/lib/finance/square";
import { setStripeTransportForTests, signForTests } from "../../convex/lib/finance/stripe";
import { BOOKING_ENV, type BookingCompany } from "../bookingHarness";
import { fakeSquare } from "../fakeSquare";
import { fakeStripe } from "../fakeStripe";
import { start, type T } from "../harness";
import { serveBackend, type Backend } from "./backend";
import { BACKEND_PORT, CERTS, SITE_PORT, siteEnv } from "./build";
import { squareCardScript, squarePage, stripeScript, type StripeScript } from "./providers";

const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright") as typeof import("playwright");
export const SITE = `http://127.0.0.1:${SITE_PORT}`;
const SHOTS = process.env.BOOKING_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** The two widths every step is checked at. */
export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1440, height: 900 };

export type Open = { page: Page; context: BrowserContext };
export type World = {
  t: T;
  backend: Backend;
  browser: Browser;
  stripe: ReturnType<typeof fakeStripe>;
  square: ReturnType<typeof fakeSquare>;
  problems: string[];
  /** What the bank does when a card is confirmed, and whether Stripe's notice arrives. */
  bank: { answer: "succeeded" | "declined" | "processing" | "lost"; notice: "now" | "never"; confirmed: { account: string; returnUrl: string; intent: string }[] };
  /** What every open page says, for a check that failed. */
  said: () => Promise<string>;
  open: (options?: BrowserContextOptions & { stripeJs?: StripeScript; noStorage?: boolean }) => Promise<Open>;
  settle: () => Promise<void>;
  notify: (intentId: string) => Promise<void>;
  close: () => Promise<void>;
};

const reach = (url: string) =>
  new Promise<boolean>((resolve) => {
    http.get(url, (response) => (response.resume(), resolve(true))).on("error", () => resolve(false));
  });

let visitors = 0;
/** `square: "real"`: Square's own script and card frame load in the browser, for the Sandbox suite only (tests/sandbox). Everything else stays here. */
export async function world(options: { square?: "real" } = {}): Promise<World> {
  const realSquare = options.square === "real";
  // Square's form opens only over HTTPS or on "localhost".
  const site = realSquare ? SITE.replace("127.0.0.1", "localhost") : SITE;
  const SQUARE_HOSTS = /(^|\.)(squarecdn\.com|squareupsandbox\.com|cloudfront\.net|sentry\.io)$/;
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, LINK_ORIGIN: site })) vi.stubEnv(name, value);
  const stripe = fakeStripe();
  const square = fakeSquare();
  setStripeTransportForTests(stripe.fetch);
  setSquareTransportForTests(square.fetch);
  const t = start();
  const backend = await serveBackend(t, { key: readFileSync(path.join(CERTS, "key.pem"), "utf8"), cert: readFileSync(path.join(CERTS, "cert.pem"), "utf8") }, BACKEND_PORT);
  // A site left over from a stopped run would answer in place of this one, with another build's pages.
  if (await fetch(SITE).then(() => true, () => false)) throw new Error(`Something is already serving ${SITE}. Stop it, then run this again.`);
  const running: ChildProcess = spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", String(SITE_PORT)], { env: siteEnv(), stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  for (const stream of [running.stdout, running.stderr]) stream?.on("data", (part: Buffer) => (log += part.toString()));
  for (let i = 0; !(await reach(`${SITE}/robots.txt`)); i += 1) {
    if (i > 150 || running.exitCode !== null) throw new Error(`The site didn't start:\n${log.slice(-2000)}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const browser = await chromium.launch({ ...(process.env.JOURNEY_CHROMIUM ? { executablePath: process.env.JOURNEY_CHROMIUM } : existsSync(chromium.executablePath()) ? {} : { executablePath: "/opt/pw-browsers/chromium" }), ...(realSquare && process.env.HTTPS_PROXY ? { args: [`--proxy-server=${process.env.HTTPS_PROXY}`, "--proxy-bypass-list=127.0.0.1;localhost"] } : {}) });
  const problems: string[] = [];
  const bank: World["bank"] = { answer: "succeeded", notice: "now", confirmed: [] };
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      await t.finishInProgressScheduledFunctions();
    }
  };
  /** Stripe's own notice, signed the way Stripe signs it, through the real webhook route. */
  const notify = async (intentId: string) => {
    const account = stripe.state.intents.get(intentId)!.account;
    const event = JSON.stringify({ id: `evt_${intentId}_${Date.now()}`, type: "payment_intent.succeeded", account, livemode: false, data: { object: { id: intentId, object: "payment_intent" } } });
    const answer = await t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": await signForTests(BOOKING_ENV.STRIPE_CONNECT_WEBHOOK_SECRET!, event, Math.floor(Date.now() / 1000)), "content-type": "application/json" }, body: event });
    expect(answer.status).toBe(200);
    await settle();
  };

  const open: World["open"] = async ({ stripeJs = "works", noStorage = false, ...options } = {}) => {
    visitors += 1;
    const context = await browser.newContext({ baseURL: site, viewport: PHONE, /* Emulated density halves the width inside Square's frame, which no real screen does. */ deviceScaleFactor: SHOTS && !realSquare ? 2 : 1, ignoreHTTPSErrors: true, reducedMotion: "reduce", extraHTTPHeaders: { "x-forwarded-for": `203.0.113.${visitors % 250}` }, ...options });
    context.setDefaultTimeout(10_000);
    if (noStorage)
      await context.addInitScript(() => {
        const refuse = () => {
          throw new DOMException("Storage is blocked.", "SecurityError");
        };
        for (const name of ["getItem", "setItem", "removeItem"]) Object.defineProperty(Storage.prototype, name, { value: refuse });
      });
    context.on("page", (page) => {
      page.on("pageerror", (error) => problems.push(`page error at ${new URL(page.url()).pathname}: ${error.message}`));
      page.on("console", (message) => {
        // A blocked script, a refused call and a dropped connection are what some checks are about.
        if (message.type() === "error" && !/Failed to load resource|ERR_|WebSocket|\[CONVEX|Failed to load Stripe|<link rel=preload>/.test(message.text())) problems.push(`console at ${new URL(page.url()).pathname}: ${message.text().slice(0, 300)}`);
      });
    });
    await context.exposeBinding("__bank", async (_source, asked: { setup?: boolean; clientSecret: string; account: string; returnUrl: string }) => {
      if (asked.setup) {
        const setup = [...stripe.state.holds.setups.values()].find((row) => row.client_secret === asked.clientSecret);
        if (!setup || setup.account !== asked.account) return { error: { type: "invalid_request_error", message: "No such card form on this account." } };
        if (setup.status !== "requires_payment_method") return { error: { type: "invalid_request_error", message: "This card form is finished." } };
        bank.confirmed.push({ account: asked.account, returnUrl: asked.returnUrl, intent: setup.id });
        if (bank.answer === "declined") return { error: { type: "card_error", code: "card_declined", message: "Your card was declined." } };
        stripe.saveCard(setup.id);
        return bank.answer === "lost" ? { error: { type: "api_connection_error", message: "The connection dropped." } } : { setupIntent: { id: setup.id, status: "succeeded" } };
      }
      const intent = [...stripe.state.intents.values()].find((row) => row.client_secret === asked.clientSecret);
      if (!intent || intent.account !== asked.account) return { error: { type: "invalid_request_error", message: "No such payment on this account." } };
      bank.confirmed.push({ account: asked.account, returnUrl: asked.returnUrl, intent: intent.id });
      if (intent.status === "canceled") return { error: { type: "invalid_request_error", message: "This payment was canceled." } };
      // A hold their bank wants them to approve: approved, it is held and not paid.
      if (intent.manual) {
        stripe.approveHold(intent.id, bank.answer !== "declined");
        return bank.answer === "declined" ? { error: { type: "card_error", code: "card_declined", message: "Your card was declined." } } : { paymentIntent: { id: intent.id, status: "requires_capture" } };
      }
      if (bank.answer === "declined") {
        stripe.settle(intent.id, "declined");
        return { error: { type: "card_error", code: "card_declined", message: "Your card was declined." } };
      }
      stripe.settle(intent.id, bank.answer === "processing" ? "processing" : "succeeded");
      if (bank.answer !== "processing" && bank.notice === "now") await notify(intent.id);
      if (bank.answer === "lost") return { error: { type: "api_connection_error", message: "The connection dropped." } };
      return { paymentIntent: { id: intent.id, status: "succeeded" } };
    });
    await context.exposeBinding("__square", async (_source, orderId: string, paid: boolean) => {
      if (paid) square.pay(orderId);
      return square.linkFor(orderId)!.redirect_url;
    });
    await context.route(/^https:\/\/js\.stripe\.com\//, (route) => (stripeJs === "blocked" ? route.abort() : route.fulfill({ contentType: "text/javascript", body: stripeScript(stripeJs) })));
    if (!realSquare) await context.route(/^https:\/\/sandbox\.web\.squarecdn\.com\//, (route) => (stripeJs === "blocked" ? route.abort() : route.fulfill({ contentType: "text/javascript", body: squareCardScript })));
    await context.route(/^https:\/\/square\.link\//, async (route) => {
      const link = [...square.state.links.values()].find((row) => route.request().url().startsWith(row.url));
      const order = link ? square.state.orders.get(link.order_id) : null;
      if (!order) return route.fulfill({ status: 404, contentType: "text/html", body: "<h1>This checkout is closed</h1>" });
      return route.fulfill({ contentType: "text/html", body: squarePage({ id: order.id, total: order.total, name: order.line_items[0]?.name ?? "" }) });
    });
    // Anywhere else is outside this machine: refused, and reported.
    await context.route(
      (url) => !["127.0.0.1", "localhost", "js.stripe.com", "square.link", "sandbox.web.squarecdn.com"].includes(url.hostname) && !(realSquare && SQUARE_HOSTS.test(url.hostname)) && !/^(data|blob|about):/.test(url.protocol),
      (route) => {
        problems.push(`a page asked for ${route.request().url()}`);
        return route.abort();
      },
    );
    return { page: await context.newPage(), context };
  };

  const said = async () => {
    const out: string[] = [];
    for (const context of browser.contexts()) for (const page of context.pages()) out.push(`${page.url().replace(/#.*/, "")}\n${(await page.locator("body").innerText({ timeout: 1000 }).catch(() => "?")).slice(0, 2500)}`);
    return out.join("\n----\n");
  };

  return {
    t, backend, browser, stripe, square, problems, bank, open, settle, notify, said,
    close: async () => {
      await browser.close();
      if (running.pid) process.kill(-running.pid, "SIGTERM");
      await backend.close();
      await t.finishInProgressScheduledFunctions();
      setStripeTransportForTests(null);
      setSquareTransportForTests(null);
      vi.unstubAllEnvs();
    },
  };
}

// ── The customer's own steps ─────────────────────────────────────────────────────────────────────────

export const address = (c: BookingCompany, query = "") => `/b/${c.handle}/${c.slug}${query}`;
const shots = new Set<string>();
/** Keeps a picture, and checks the page fits its width: nothing may need sideways scrolling. */
export async function shot(page: Page, name: string) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(1);
  if (!SHOTS || shots.has(name)) return;
  shots.add(name);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

/** A phone's bar of buttons: always at the bottom of what scrolls, the only way on, and never over the page's end. */
export async function oneBar(page: Page, step: string) {
  const look = (at: number) => page.evaluate((to) => {
    const frame = document.querySelector<HTMLElement>("[data-test-frame]");
    const scroller = frame ?? document.scrollingElement!;
    scroller.scrollTo({ top: to * scroller.scrollHeight, behavior: "instant" });
    const bottom = frame ? frame.getBoundingClientRect().bottom : window.innerHeight;
    const bar = document.querySelector(".bk > .sticky.bottom-0")!.getBoundingClientRect();
    const ways = [...document.querySelectorAll<HTMLElement>(".bk button")].filter((b) => b.checkVisibility() && /^(Continue|Save details|Finish my booking)/.test(b.innerText.trim()));
    return { gap: Math.round(bottom - bar.bottom), height: Math.round(bar.height), ways: ways.length };
  }, at);
  for (const at of [0, 0.4, 1]) {
    const seen = await look(at);
    expect(seen.height, `${step} has no bar`).toBeGreaterThan(40);
    expect(Math.abs(seen.gap), `${step}: the bar is ${seen.gap}px from the bottom, scrolled to ${at}`).toBeLessThanOrEqual(1);
    expect(seen.ways, `${step}: ways to continue`).toBeLessThanOrEqual(1);
  }
  await look(0);
}

export async function enterZip(page: Page, zip: string) {
  await page.getByLabel("Your ZIP code").fill(zip);
  await page.getByRole("button", { name: /^(Continue|Check|Get started|See)/ }).first().click();
}

export async function contact(page: Page, name: [string, string] = ["Dana", "Whitfield"]) {
  await page.getByLabel("First name").fill(name[0]);
  await page.getByLabel("Last name").fill(name[1]);
  await page.getByLabel("Email").fill(`${name[0].toLowerCase()}@example.com`);
  await page.getByLabel("Phone number").fill("+1 (617) 555-0199");
  await page.getByRole("button", { name: "See my price" }).click();
}

/** On the screen and not under anything: the point in its middle belongs to it. */
export async function pressable(page: Page, name: string | RegExp) {
  const button = page.getByRole("button", { name }).first();
  await button.scrollIntoViewIfNeeded();
  // Clear of the bar fixed to the bottom of a phone, as a person would scroll it. What still covers it there is a fault.
  await button.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const covered = await button.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return !top ? `off the screen at ${Math.round(box.top)} of ${window.innerHeight}` : el === top || el.contains(top) ? null : `under ${top.tagName} "${(top.textContent ?? "").slice(0, 40)}"`;
  });
  expect(covered, `${String(name)} is covered`).toBeNull();
  return button;
}

/** Every home is asked its square feet, as a range. When nothing else is asked with it, that alone goes on to the services. */
export async function range(page: Page, n = 1) {
  await page.getByRole("radiogroup", { name: "Property size" }).getByRole("radio").nth(n).click();
}

export async function size(page: Page) {
  await range(page);
  await page.locator('[role=radio][aria-checked=true][data-selected=true]').waitFor();
  await page.getByRole("radiogroup", { name: "Bedrooms" }).getByRole("radio", { name: "2", exact: true }).click();
  await page.getByRole("radiogroup", { name: "Bathrooms" }).getByRole("radio", { name: "1", exact: true }).click();
  await (await pressable(page, /^(Continue|Next)/)).click();
}

/** Chooses a service. Nothing may be asked after it but the date and the time. */
export async function service(page: Page, name = "Standard clean") {
  await page.getByRole("button", { name: `Choose ${name}` }).click();
  await page.getByRole("button", { name: "Selected" }).waitFor();
  expect(await page.locator(".bk main, .bk").first().locator("input, select, textarea, [role=radio], [role=checkbox], [role=combobox]").filter({ visible: true }).count(), "fields after choosing a service").toBe(0);
}

export async function time(page: Page) {
  const day = page.getByRole("button", { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d+$/ }).and(page.locator("button:enabled"));
  // The calendar opens on a month with a day to press: nobody should have to look for it.
  await day.first().click();
  const slot = page.getByRole("button", { name: /^(Arrives|Starts)/ }).and(page.locator("button:enabled")).first();
  await slot.click();
  await page.locator('button[aria-pressed="true"][aria-label^="Arrives"]').waitFor();
}

export async function forward(page: Page) {
  const name = /^(Continue|Continue with this price)$/;
  await (await pressable(page, name)).click();
}

export async function details(page: Page, line1 = "12 Beacon St") {
  await page.locator("#bk-line1").fill(line1);
  await page.getByLabel("City").fill("Boston");
  await page.getByLabel("State").fill("MA");
  await page.locator("#bk-q-pets").click();
  await page.getByRole("option", { name: "No pets" }).click();
  const access = page.locator("#bk-q-access");
  await access.fill("Key under the mat, code 4471");
}

/** The field a mistake sends the person to. */
export async function focused(page: Page, id: string) {
  await page.waitForFunction((want) => document.activeElement?.id === want, id);
}

/** The heading a step opens with, once it has the page's focus. */
export async function heading(page: Page, name: string | RegExp) {
  await page.getByRole("heading", { level: 1, name }).waitFor();
}
