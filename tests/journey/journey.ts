/** What every journey shares: a browser over the bridge, the stand-in payment page, and what must be true of any page. */
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, vi } from "vitest";
import type { Browser, BrowserContext, BrowserContextOptions, Page } from "playwright";

import { setStripeTransportForTests } from "../../convex/lib/finance/stripe";
import { fakeStripe } from "../fakeStripe";
import { start, type T } from "../harness";
import { launchOnSale } from "../onboardingHarness";
import { billing } from "../setupBilling";
import { startBridge, type Bridge } from "./bridge";

const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright") as typeof import("playwright");
export const SHOTS = process.env.JOURNEY_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

export type Journey = { t: T; bridge: Bridge; browser: Browser; stripe: ReturnType<typeof fakeStripe>; problems: string[]; open: (person: string, options?: BrowserContextOptions & { payment?: Payment; welcome?: boolean }) => Promise<{ page: Page; context: BrowserContext }>; close: () => Promise<void> };
type Payment = "pay" | "cancel" | "close";

/** A deployment as it is live today: Launch and Operate on sale, plans required, cards checked with Stripe. */
export async function begin(): Promise<Journey> {
  vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_key");
  vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_test_only_key");
  vi.stubEnv("EARLY_OFFER", "off");
  const stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const t = start();
  await launchOnSale(t);
  const bridge = await startBridge(t);
  // The browser Playwright installed for this repository, or the one the machine already has.
  const executablePath = process.env.JOURNEY_CHROMIUM ?? (existsSync(chromium.executablePath()) ? undefined : "/opt/pw-browsers/chromium");
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const problems: string[] = [];
  const open: Journey["open"] = async (person, { payment = "pay", welcome = false, ...options } = {}) => {
    const context = await browser.newContext({ baseURL: bridge.url, viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.JOURNEY_SCALE ?? (SHOTS ? 2 : 1)), ...options });
    context.setDefaultTimeout(8_000);
    // The getting-started video opens by itself once for a new Owner. A journey about something else has already closed it.
    if (!welcome)
      await context.addInitScript(() => {
        const read = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key: string) {
          return key.startsWith("selestial:welcome-tutorial:") ? "1" : read.call(this, key);
        };
      });
    await context.addCookies([{ name: "journey", value: person, url: bridge.url }]);
    context.on("page", (page) => {
      page.on("pageerror", (error) => problems.push(`page error at ${page.url()}: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() === "error" && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(message.text())) problems.push(`console at ${page.url()}: ${message.text().slice(0, 400)}`);
      });
      page.on("response", (response) => {
        if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
      });
    });
    // Stripe's own page, stood in for: the card is entered here and nowhere in Selestial.
    await context.route(/^https:\/\/(checkout|billing|invoice)\.stripe\.test\//, async (route) => {
      await route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Stripe (stand-in)</title><main style="font:16px system-ui;max-width:28rem;margin:4rem auto"><h1>Stripe checkout (stand-in)</h1><p>Test payment page. No card is asked for here.</p><button id="pay">${payment === "pay" ? "Save test card" : "Go back"}</button></main>` });
    });
    // The payment partner's page and Stripe's real address, for hosted checkout: answered here, never reached.
    await context.route(/^https:\/\/(checkout\.useautumn\.com|checkout\.stripe\.com)\//, async (route) => {
      await route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Secure checkout (stand-in)</title><main style="font:16px system-ui;max-width:28rem;margin:4rem auto"><h1>Secure checkout (stand-in)</h1><button>Confirm and pay</button></main>` });
    });
    // Anywhere else is outside this machine: refused, and reported.
    await context.route((url) => !/^http:\/\/127\.0\.0\.1:/.test(url.href) && !/^(data|blob|about):/.test(url.href) && !/\.stripe\.test$/.test(url.hostname) && url.hostname !== "checkout.useautumn.com" && url.hostname !== "checkout.stripe.com", (route) => {
      problems.push(`a page asked for ${route.request().url()}`);
      return route.abort();
    });
    return { page: await context.newPage(), context };
  };
  return {
    t, bridge, browser, stripe, problems, open,
    close: async () => {
      await browser.close();
      await bridge.close();
      await t.finishInProgressScheduledFunctions();
      setStripeTransportForTests(null);
      vi.unstubAllEnvs();
    },
  };
}

export async function shot(page: Page, name: string, fullPage = true) {
  if (!SHOTS) return;
  await page.waitForTimeout(200);
  const size = page.viewportSize()!;
  // The whole page as one tall window, so the action bar sits at the bottom of it instead of across the middle.
  if (fullPage) await page.setViewportSize({ width: size.width, height: Math.min(6000, Math.max(size.height, await page.evaluate(() => document.documentElement.scrollHeight))) });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  if (fullPage) await page.setViewportSize(size);
}

/** No page is wider than its screen, and no part of the app gave up drawing. */
export async function sound(page: Page, where: string) {
  const state = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth - window.innerWidth, crash: (window as unknown as { __crash?: string[] }).__crash ?? [], missing: document.querySelector("[data-missing]")?.textContent ?? null,
    // The top bar hides what runs over its edge, so the page is no wider for it: each thing to press has to be on the screen itself.
    cut: [...document.querySelectorAll("[data-app-chrome] header :is(a, button)")].filter((each) => each.getClientRects().length > 0 && (each.getBoundingClientRect().right > window.innerWidth || each.getBoundingClientRect().left < 0)).map((each) => each.getAttribute("aria-label") ?? each.textContent) }));
  expect(state.crash, `${where} drew without failing`).toEqual([]);
  expect(state.missing, where).toBeNull();
  expect(state.cut, `${where}: everything in the top bar is on the screen`).toEqual([]);
  expect(state.wide, `${where} is no wider than the screen`).toBeLessThanOrEqual(0);
}

export const seeded = () => billing;

export async function companyOf(j: Journey, name: string) {
  const row = await j.t.run(async (ctx) => (await ctx.db.query("companies").collect()).find((item) => item.name === name));
  if (!row) throw new Error(`No company named ${name}`);
  return row._id;
}
/** The one Stripe customer Autumn keeps for a company. */
function customerOf(j: Journey, companyId: string) {
  const known = [...j.stripe.state.platform.customers.values()].find((row) => row.metadata.autumn_id === `company_${companyId}`);
  return known?.id ?? j.stripe.platformCustomer(companyId);
}
/** Whether Stripe has a card for this company yet. A new company has none: it is entered on Stripe's own page. */
export function card(j: Journey, companyId: string, onFile: boolean) {
  customerOf(j, companyId);
  billing.seed(companyId, { plan: null, grant: 0, cardOnFile: onFile });
}

/**
 * The Owner saves a test card on Stripe's own page (stood in for) and comes back, the way Stripe sends them: to the
 * address the purchase named. Nothing here tells Selestial it was paid; it has to ask.
 */
export async function saveCardOnStripe(j: Journey, page: Page, companyId: string, { last4 = "4242", comeBack = true }: { last4?: string; comeBack?: boolean } = {}) {
  await page.waitForURL(/checkout\.stripe\.test/);
  await page.getByRole("button", { name: "Save test card" }).waitFor();
  const customer = customerOf(j, companyId);
  const paymentMethod = j.stripe.addCard(customer, { last4, expMonth: 8, expYear: 2031 });
  billing.state.customers.get(`company_${companyId}`)!.cardOnFile = true;
  if (billing.state.checkouts.has(`company_${companyId}`)) billing.payCheckout(companyId);
  if (comeBack) await comeBackFromPayment(page);
  return paymentMethod;
}
/** Back to the address the purchase itself named, as a payment page sends people. */
export async function comeBackFromPayment(page: Page) {
  const asked = [...billing.state.calls].reverse().find((call) => (call.body as { success_url?: string } | null)?.success_url);
  const back = new URL((asked!.body as { success_url: string }).success_url);
  await page.goto(`${back.pathname}${back.search}`);
}

/** "Your company", its three screens: no website, where they are, and what they clean. Leaves the last one open. */
export async function company(page: Page, { location = "Baltimore, MD", kinds = ["Homes"] }: { location?: string; kinds?: string[] } = {}) {
  await page.getByRole("heading", { name: "What’s your website?" }).waitFor();
  await page.getByRole("checkbox", { name: "I don’t have a website" }).click();
  await page.getByText("No problem. We’ll ask you a few things instead.").waitFor();
  await sound(page, "website");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("heading", { name: "Where are you based?" }).waitFor();
  await page.getByLabel(/City and state/).fill(location);
  await sound(page, "place");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("heading", { name: "What do you clean?" }).waitFor();
  for (const kind of kinds) await page.getByRole("checkbox", { name: kind, exact: true }).click();
}
