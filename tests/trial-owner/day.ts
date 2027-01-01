/**
 * The day itself, on the real stack that tests/trial-owner/stack.mjs starts (run it from there). Answers for billing and
 * Stripe on this machine, opens the marketing site in a browser, signs up, and goes through every step in steps.mjs.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createPlainServer } from "node:http";
import { createServer } from "node:https";
import path from "node:path";
import { createRequire } from "node:module";

import type { BrowserContext, BrowserContextOptions, Page } from "playwright";

import { BASE, CODE, api, passBotCheck, skipWelcomeVideo, testNumber } from "../e2e/auth-lib.mjs";
import { fakeAutumn } from "../fakeAutumn";
import { fakeStripe } from "../fakeStripe";
import * as steps from "./steps.mjs";

const { chromium } = createRequire(path.join(process.cwd(), "package.json"))("playwright") as typeof import("playwright");
const shots = process.env.STACK_SHOTS!;
/** A one-time link that signs a test person in, for a machine without the key. Signing up is then NOT tried. */
const signedInBy = process.env.STACK_SIGN_IN_LINK;
/** Where to write what was gone through, for scripts/journey-evidence.mjs to check against the commit. */
const report = process.env.FIRST_DAY_REPORT;
const run = Date.now().toString(36);
const COMPANY = "Harbor Home Cleaning";
const CLIENT = { name: "Dana Whitfield", email: "dana@example.test", phone: "4105550199" };
const CLEANER = { name: "Jordan Sample", email: "jordan@example.test" };
const OWNER = { name: "Rosa Harbor", email: `sel-first-day-${run}+clerk_test@example.com`, password: `Tidy-first-day-Harbor-${run}-91` };
const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 900 }, timezoneId: "America/New_York" };
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, timezoneId: "America/New_York" };

// ── Billing and Stripe, answered here under their own names ─────────────────────────────────────────

const billing = fakeAutumn();
const stripe = fakeStripe();
const unanswered: string[] = [];
/** Billing's customer for the new company. It starts with no plan and no card, as every new company does. */
let customer: { companyId: string; stripeId: string } | null = null;
const behindProxy = process.env.STACK_RELAY_SIGN_IN;

async function answer(host: string, url: string, method: string, headers: Record<string, string>, body: string): Promise<Response> {
  const name = host.replace(/:\d+$/, "");
  if (name === "api.stripe.com") return stripe.fetch(`https://${name}${url}`, { method, headers, ...(method === "GET" ? {} : { body }) });
  if (name === "api.useautumn.com") {
    const companyId = /"company_([a-z0-9]+)"/.exec(body)?.[1];
    if (companyId && !customer) {
      customer = { companyId, stripeId: stripe.platformCustomer(companyId) };
      billing.seed(companyId, { plan: null, grant: 0, cardOnFile: false });
    }
    return billing.fetch(`https://${name}${url}`, { method, headers, body });
  }
  // Where the container can't reach the sign-in service itself, its public keys are passed on. Nothing else is.
  if (behindProxy && name === behindProxy && url.startsWith("/.well-known/")) return fetch(`https://${name}${url}`);
  throw new Error(`Nobody here answers for ${name}${url}`);
}
const server = createServer({ key: readFileSync(process.env.STACK_TLS_KEY!), cert: readFileSync(process.env.STACK_TLS_CERT!) }, (request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", async () => {
    try {
      const out = await answer(String(request.headers.host ?? ""), request.url ?? "/", request.method ?? "GET", request.headers as Record<string, string>, Buffer.concat(chunks).toString("utf8"));
      const text = await out.text();
      response.writeHead(out.status, { "content-type": out.headers.get("content-type") ?? "application/json" }).end(text);
    } catch (error) {
      unanswered.push(String(error instanceof Error ? error.message : error).slice(0, 300));
      response.writeHead(500, { "content-type": "application/json" }).end("{}");
    }
  });
});

/** For a run by link: the app's server asks here for the sign-in service's public keys (stack.mjs, CLERK_API_URL). */
const keys = createPlainServer(async (request, response) => {
  if (request.url !== "/v1/jwks") unanswered.push(`the app asked the sign-in service for ${request.method} ${request.url}`);
  const out = await fetch(`${process.env.STACK_ISSUER}/.well-known/jwks.json`);
  response.writeHead(request.url === "/v1/jwks" ? out.status : 501, { "content-type": "application/json" }).end(await out.text());
});

// ── The browser ─────────────────────────────────────────────────────────────────────────────────────

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "<-loopback>,localhost,127.0.0.1" } : undefined;
// The browser Playwright installed for this repository, or the one the machine already has.
const executablePath = process.env.JOURNEY_CHROMIUM ?? (existsSync(chromium.executablePath()) ? undefined : "/opt/pw-browsers/chromium");
const browser = await chromium.launch({ proxy, executablePath });
/** Addresses can carry one-time sign-in tokens after the "?", and this is printed where others can read it. */
const bare = (words: string) => words.replace(/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, "$1");
const problems: string[] = [];
/** Reads the backend was too busy to answer in its one second, on a machine that runs everything at once. Said, and not held against the day: a step that didn't get over it fails. */
const busy: string[] = [];
const TOO_BUSY = "Function execution timed out";
const pages: Page[] = [];
async function open(options: BrowserContextOptions): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: Boolean(proxy), ...options });
  context.setDefaultTimeout(steps.LONG);
  await skipWelcomeVideo(context);
  context.on("page", (page) => {
    pages.push(page);
    page.on("pageerror", (error) => problems.push(`page error at ${page.url()}: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error" && !/Failed to load resource/.test(message.text())) (message.text().includes(TOO_BUSY) ? busy : problems).push(`console at ${page.url()}: ${message.text().slice(0, 500)}`);
    });
    page.on("response", (response) => {
      if (response.status() >= 400 && response.url().startsWith(BASE)) problems.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    });
  });
  // Stripe's own pages, stood in for: the card and the business details are entered there and nowhere in Selestial. Its script is its own.
  await context.route(/^https:\/\/((?!js\.)[a-z]+\.stripe\.(test|com))\//, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Stripe (stand-in)</title><h1>Stripe (stand-in)</h1>" }));
  return context;
}

/** From the marketing site's own button to the end of sign-up. */
async function signUp(page: Page) {
  await page.goto("/");
  await page.getByRole("link", { name: "Start free trial" }).first().click();
  await page.waitForURL((url) => url.pathname === "/signup");
  await page.getByLabel("Work email").fill(OWNER.email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Full name").fill(OWNER.name);
  await page.getByLabel("Date of birth").fill("1985-04-02");
  await page.getByRole("checkbox", { name: /I agree to Selestial/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL((url) => url.pathname === "/auth/check-email");
  await page.getByLabel("Code").fill(CODE);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await page.waitForURL((url) => url.pathname === "/auth/phone");
  await page.getByLabel("Mobile number").fill(testNumber(run, 1));
  await page.getByRole("button", { name: "Text me a code" }).click();
  await page.getByLabel("Code").fill(CODE);
  await page.getByRole("button", { name: "Confirm phone" }).click();
  await page.getByRole("button", { name: "Set up my workspace" }).click();
}

/** What the Owner does on Stripe's card page, and the way back that the purchase itself named. */
async function saveCard(page: Page) {
  await page.waitForURL(/\.stripe\.(test|com)\//);
  stripe.addCard(customer!.stripeId, { last4: "4242", expMonth: 8, expYear: 2031 });
  billing.state.customers.get(`company_${customer!.companyId}`)!.cardOnFile = true;
  if (billing.state.checkouts.has(`company_${customer!.companyId}`)) billing.payCheckout(customer!.companyId);
  const asked = [...billing.state.calls].reverse().find((call) => (call.body as { success_url?: string } | null)?.success_url);
  await page.goto((asked!.body as { success_url: string }).success_url);
}

/** Answers the first asking of each of these reads the way the backend does when it is too busy. Gives back those that haven't been asked again and answered since. */
async function tooBusyAtFirst(page: Page, reads: string[]) {
  const [first, left] = [new Set(reads), new Set(reads)];
  await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
    const backend = socket.connectToServer();
    const asked = new Map<number, string>();
    socket.onMessage((text) => {
      for (const change of (JSON.parse(String(text)) as { modifications?: { type: string; queryId: number; udfPath?: string }[] }).modifications ?? []) if (change.type === "Add") asked.set(change.queryId, change.udfPath!);
      backend.send(text);
    });
    backend.onMessage((text) => {
      const said = JSON.parse(String(text)) as { type: string; modifications?: { type: string; queryId: number; journal?: string | null }[] };
      if (said.type !== "Transition") return socket.send(text);
      const modifications = said.modifications!.map((change) => {
        const name = asked.get(change.queryId) ?? "";
        const fails = change.type === "QueryUpdated" && first.delete(name);
        if (change.type === "QueryUpdated" && !fails) left.delete(name);
        return fails ? { type: "QueryFailed", queryId: change.queryId, errorMessage: `[Request ID: 0] Server Error\n${TOO_BUSY} (maximum duration: 1s)`, logLines: [], journal: change.journal ?? null } : change;
      });
      socket.send(JSON.stringify({ ...said, modifications }));
    });
  });
  return left;
}

let failed: string | null = null;
let photo = 0;
const results: { name: string; ok: boolean; ms: number }[] = [];
async function step(name: string, work: () => Promise<unknown>, page?: Page) {
  if (failed) return void console.log(`  not run  ${name}`);
  const started = Date.now();
  try {
    await work();
    if (page) await page.screenshot({ path: path.join(shots, `${String(++photo).padStart(2, "0")}-${name.replace(/[^a-z]+/gi, "-").toLowerCase()}.png`) });
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`  ok       ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (error) {
    failed = name;
    results.push({ name, ok: false, ms: Date.now() - started });
    console.log(`  FAILED   ${name}\n${bare(String(error instanceof Error ? error.message : error)).slice(0, 1500)}`);
    for (const [index, each] of pages.entries()) if (!each.isClosed()) {
      console.log(`           page ${index} was at ${bare(each.url())}`);
      await each.screenshot({ path: path.join(shots, `failed-page-${index}.png`), fullPage: true }).catch((why: Error) => console.log(`           (no picture: ${why.message.split("\n")[0]})`));
    }
  }
}

await new Promise<void>((resolve, reject) => server.once("error", reject).listen(Number(process.env.STACK_STAND_INS), "0.0.0.0", resolve));
if (signedInBy) keys.listen(3231, "127.0.0.1");
try {
  const context = await open(DESK);
  if (!signedInBy) await passBotCheck(context);
  const page = await context.newPage();
  const tomorrow = steps.dayFrom(1);
  let job = "";

  if (signedInBy) {
    console.log("  NOT THE WHOLE DAY: signed in by a one-time link, so the marketing site and signing up were not tried.");
    await step("sign in by link", async () => {
      await page.goto(signedInBy);
      await page.waitForURL((url) => url.pathname === "/app");
      // Where "Start free trial" takes somebody who has just signed up.
      await page.goto("/app/settings/billing");
    }, page);
  } else await step("marketing site, start free trial, sign up", () => signUp(page), page);
  // They asked for the trial, so the plans come first and setup after.
  await step("create the company", async () => {
    await steps.createCompany(page, COMPANY, "No active plan yet");
    if (await page.locator("chat-widget").first().isVisible()) throw new Error("The marketing site's chat followed them into the app.");
  }, page);
  await step("start the trial", () => steps.startTrial(page, () => saveCard(page)), page);
  await step("finish setup", async () => {
    await steps.returnToSetup(page);
    await steps.finishSetup(page);
  }, page);
  await step("create a service", () => steps.publishService(page), page);
  await step("add a client", () => steps.addClient(page, CLIENT), page);
  await step("take a booking", () => steps.bookVisit(page, { client: CLIENT.name, service: /Standard clean/, day: tomorrow }), page);
  await step("see it on the calendar", () => steps.seeVisit(page, { client: CLIENT.name, day: tomorrow }), page);
  await step("see it on a phone", async () => {
    const phone = await (await open({ ...PHONE, storageState: await context.storageState() })).newPage();
    await steps.seeVisit(phone, { client: CLIENT.name, day: tomorrow });
    await phone.screenshot({ path: path.join(shots, "phone-calendar.png") });
    await phone.close();
  });
  await step("post a job", async () => {
    await steps.postJob(page, { title: "House Cleaner" });
    job = new URL((await steps.publishJob(page, { title: "House Cleaner" }))!, BASE).pathname;
  }, page);
  await step("a cleaner applies", async () => {
    const theirs = await (await open(PHONE)).newPage();
    await steps.applyForJob(theirs, { url: job, ...CLEANER });
    await theirs.screenshot({ path: path.join(shots, "phone-applied.png") });
    await theirs.close();
  });
  await step("receive the applicant", () => steps.openApplicant(page, CLEANER), page);
  await step("schedule an interview", () => steps.bookInterview(page, { name: CLEANER.name, day: steps.dayFrom(2) }), page);
  await step("prepare and send the offer", () => steps.makeOffer(page, { ...CLEANER, reminder: "planned" }), page);
  await step("connect Stripe", () => steps.connectStripe(page, async () => {
    await page.waitForURL(/connect\.stripe\.com/);
    for (const id of stripe.state.accounts.keys()) stripe.activate(id);
    await page.goto("/app/finance/setup?stripe=returned");
  }), page);
  await step("send an invoice", () => steps.sendInvoice(page, { client: CLIENT.name }), page);
  await step("it is all still there after coming back", async () => {
    await page.goto("/app/finance");
    await page.getByText("INV-1001").first().waitFor();
    await steps.seeVisit(page, { client: CLIENT.name, day: tomorrow });
  }, page);
  await step("the addresses Chat had before go straight to it", async () => {
    for (const [from, to] of [["/app/chats?return=%2Fapp%2Fclients", "/app/chat?view=history&from=%2Fapp%2Fclients"], ["/app/agents/chat?agent=recruiter", "/app/chat?to=recruiter"]]) {
      const answer = await page.goto(from!);
      const at = (address?: string) => { const url = new URL(address ?? "about:blank"); return url.pathname + url.search; };
      // The server's own answer, before a page is drawn: not a page that opens and then moves on.
      if (at(answer?.url()) !== to || at(answer?.request().redirectedFrom()?.url()) !== from) throw new Error(`${from} was answered at ${at(answer?.url())}, and not by the server's redirect`);
      await page.locator("[data-chat-hub]").waitFor();
    }
  }, page);
  await step("a busy moment at the backend passes by itself", async () => {
    const again = await context.newPage();
    // One of the page's own, which the page says; and two of the workspace's around it, which only go missing until they are asked again.
    const left = await tooBusyAtFirst(again, ["billing:planAndUsage", "billing:entitlements", "agentChat:unread"]);
    await again.goto("/app/settings/billing");
    await again.getByText("This is taking longer than usual").waitFor();
    await again.getByRole("button", { name: "Cancel subscription" }).waitFor();
    await again.getByRole("link", { name: "Open Chat" }).waitFor();
    for (let tries = 0; left.size && tries < 50; tries += 1) await again.waitForTimeout(200);
    if (left.size) throw new Error(`These stayed missing: ${[...left].join(", ")}`);
  });
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
  keys.close();
  // The person this run made, and nobody else.
  if (!signedInBy) {
    const found = (await api("GET", `/users?email_address=${encodeURIComponent(OWNER.email)}`)) as { id: string }[];
    for (const person of found) await api("DELETE", `/users/${person.id}`);
  }
}
if (busy.length) console.log(`\nThe backend was too busy for a moment, and the page asked again:\n${[...new Set(busy.map((row) => bare(row).split("\n")[0]!))].map((row) => `  - ${row}`).join("\n")}`);
const wrong = [...problems, ...unanswered.map((words) => `a stand-in could not answer: ${words}`)];
if (wrong.length) console.log(`\nWent wrong along the way:\n${[...new Set(wrong.map(bare))].slice(0, 30).map((row) => `  - ${row}`).join("\n")}`);
if (wrong.length && !failed) results.push({ name: "nothing went wrong along the way", ok: false, ms: 0 });
if (report && !signedInBy) writeFileSync(report, JSON.stringify({ kind: "first-day", sha: process.env.FIRST_DAY_SHA, at: new Date().toISOString(), complete: !failed, results }, null, 2));
process.exit(failed || wrong.length ? 1 : 0);
