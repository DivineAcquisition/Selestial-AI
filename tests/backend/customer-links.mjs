#!/usr/bin/env node
/**
 * What a customer meets when a link breaks, and what Selestial hears of it: the built website in a real browser, against a real
 * Convex backend whose functions really fail (links/seed.ts). Quote, pay, sign and portal, each opened, broken, retried and
 * mended, with everything sent to error tracking read here. It has to say which link and which call failed, and hold nobody's
 * name, address, email, phone, typed words or link.
 *
 * The backend must be throwaway and on this machine. This checkout is deployed to it again, with the seed beside its functions:
 *   CONVEX_SELF_HOSTED_URL, CONVEX_SELF_HOSTED_ADMIN_KEY
 *   CUSTOMER_LINKS_REPORT   optional path for a JSON record of every check
 *   LINKS_SHOTS=<directory>  keeps screenshots
 *   LINKS_KEEP_BUILD=1      uses the site as it was last built here
 *
 * Run:  node tests/backend/customer-links.mjs      (CI: the "Backend journeys" job)
 * Stood in for: Sentry (a server here) and Stripe's script, which is refused, as a blocker would. Nothing leaves this machine.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { ConvexHttpClient } from "convex/browser";
import { chromium } from "playwright";

import { testedSha } from "../../scripts/journey-evidence.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BACKEND = process.env.CONVEX_SELF_HOSTED_URL?.trim() ?? "";
const KEY = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY?.trim() ?? "";
if (!["127.0.0.1", "localhost"].includes(new URL(BACKEND || "http://invalid").hostname) || !KEY) throw new Error("Set CONVEX_SELF_HOSTED_URL and CONVEX_SELF_HOSTED_ADMIN_KEY to a throwaway backend on this machine.");
const SITE_PORT = 3402;
const SENTRY_PORT = 3403;
const SITE = `http://127.0.0.1:${SITE_PORT}`;
const PERSON = { customer: "Wilhelmina Featherstone", email: "wilhelmina@featherstone.test", phone: "+15125550147", street: "4821 Quillfeather Lane" };
const TYPED = "Please ring Bartholomew at the side gate";

const SHOTS = process.env.LINKS_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
let browser = null;
const results = [];
async function check(name, work) {
  const started = Date.now();
  try {
    await work();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`  ok    ${name}`);
  } catch (error) {
    for (const [at, page] of (browser?.contexts() ?? []).flatMap((context) => context.pages()).entries()) await shot(page, `failed-${results.length}-${at}`);
    results.push({ name, ok: false, ms: Date.now() - started, detail: String(error?.message ?? error) });
    console.log(`  FAIL  ${name}\n        ${String(error?.message ?? error)}`);
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
async function until(what, ready, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) if (await ready()) return;
  throw new Error(`Waited ${ms / 1000} seconds for ${what}.`);
}

/** Nothing of this machine's own settings: no deploy key, no address, no provider's key. */
const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX|VERCEL|CLERK|STRIPE|SQUARE|AUTUMN|OPENROUTER|ANTHROPIC|OPENAI|TELNYX|RESEND|NEXT_PUBLIC)/.test(name)));
const run = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], ...options });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} ended with ${code}\n${out.slice(-3000)}`))));
  });

const work = mkdtempSync(path.join(tmpdir(), "customer-links-"));
/** This checkout with the seed beside its functions. The repository itself is never written to. */
async function deploy() {
  const settings = { ACTION_LINK_SECRET: "customer-links-only-secret-0123456789", STRIPE_SECRET_KEY: "sk_test_only_key", STRIPE_PUBLISHABLE_KEY: "pk_test_only_key" };
  const set = await fetch(`${BACKEND}/api/v1/update_environment_variables`, { method: "POST", headers: { authorization: `Convex ${KEY}`, "content-type": "application/json" }, body: JSON.stringify({ changes: Object.entries(settings).map(([name, value]) => ({ name, value })) }) });
  if (!set.ok) throw new Error(`The backend refused its settings: ${set.status} ${await set.text()}`);
  const app = path.join(work, "app");
  mkdirSync(app);
  const skip = new Set(["node_modules", ".git", ".next", ".cache", "public", "docs", ".env", ".env.local"]);
  for (const name of readdirSync(root)) if (!skip.has(name)) cpSync(path.join(root, name), path.join(app, name), { recursive: true });
  symlinkSync(path.join(root, "node_modules"), path.join(app, "node_modules"));
  writeFileSync(path.join(app, "convex/customerLinksSeed.ts"), readFileSync(path.join(root, "tests/backend/links/seed.ts"), "utf8").replaceAll('"../../../convex/', '"./'));
  await run("npx", ["convex", "deploy", "--yes", "--codegen", "disable", "--typecheck", "disable"], { cwd: app, env: { ...bare, CONVEX_SELF_HOSTED_URL: BACKEND, CONVEX_SELF_HOSTED_ADMIN_KEY: KEY } });
}

/** Sentry, stood in for: everything that arrives, as text. */
const sent = [];
const sentry = createServer((request, response) => {
  const parts = [];
  request.on("data", (part) => parts.push(part));
  request.on("end", () => {
    const body = Buffer.concat(parts);
    if (body.length) sent.push(`${request.url} ${JSON.stringify(request.headers)}\n${(request.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body).toString("utf8")}`);
    response.writeHead(200, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" }).end("{}");
  });
});
const events = () => sent.flatMap((text) => text.split("\n").slice(1)).flatMap((line) => (line.startsWith("{") && line.includes('"exception"') ? [JSON.parse(line)] : []));
/** The one report of this failure: which link, which step, and nothing of the words. */
async function heard(area, words) {
  await until(`a report from ${area}`, () => events().some((event) => event.tags?.area === area));
  const [event, ...more] = events().filter((row) => row.tags?.area === area);
  expect(more.length === 0, `${area} was reported ${more.length + 1} times`);
  expect(event.tags.route === `/c/${area.split(".")[1]}/:id`, `the page is given as ${event.tags.route}`);
  const said = event.exception.values.map((row) => row.value);
  expect(said.every((value) => value === words), `the error's words were sent: ${JSON.stringify(said)}`);
  expect(event.exception.values.some((row) => row.stacktrace?.frames?.length), "nothing says where in the code it was");
}

let site = null;
let complete = false;
try {
  await new Promise((resolve) => sentry.listen(SENTRY_PORT, "127.0.0.1", resolve));
  const env = { ...bare, NODE_ENV: "production", NEXT_PUBLIC_CONVEX_URL: BACKEND, NEXT_PUBLIC_SITE_ORIGIN: "https://selestial.example", NEXT_PUBLIC_SENTRY_DSN: `http://key@127.0.0.1:${SENTRY_PORT}/1`, NEXT_TELEMETRY_DISABLED: "1", SELESTIAL_BUILD_TYPECHECK: "skip" };
  await Promise.all([deploy(), process.env.LINKS_KEEP_BUILD && existsSync(path.join(root, ".next/BUILD_ID")) ? null : run("npx", ["next", "build"], { env })]);
  const admin = new ConvexHttpClient(BACKEND);
  admin.setAdminAuth(KEY);
  const seed = (name, args) => admin.mutation(`customerLinksSeed:${name}`, args);
  const made = await seed("make", PERSON);

  if (await fetch(SITE).then(() => true, () => false)) throw new Error(`Something is already serving ${SITE}.`);
  site = spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", String(SITE_PORT)], { cwd: root, env, stdio: "ignore", detached: true });
  await until("the site", () => fetch(`${SITE}/robots.txt`).then((answer) => answer.ok, () => false), 60_000);
  browser = await chromium.launch(process.env.JOURNEY_CHROMIUM ? { executablePath: process.env.JOURNEY_CHROMIUM } : {});
  const open = async (address, { answered = true } = {}) => {
    const context = await browser.newContext({ baseURL: SITE, viewport: { width: 390, height: 844 } });
    context.setDefaultTimeout(15_000);
    await context.route((url) => !["127.0.0.1", "localhost"].includes(url.hostname), (route) => route.abort());
    if (!answered) await context.routeWebSocket(/\/sync$/, () => undefined);
    const page = await context.newPage();
    await page.goto(address);
    return page;
  };
  const LINKS = {
    quote: {
      shows: "Accept this quote", call: "ask", fn: "quotePage:ask", view: "quotePage:view", done: /We'll reply shortly/,
      fill: async (page) => {
        await page.getByRole("button", { name: "Ask a question" }).click();
        await page.getByLabel("Your question").fill(TYPED);
      },
      press: (page) => page.getByRole("button", { name: "Send my question" }),
    },
    // Pressed once only: a second press that worked would ask Stripe for a payment.
    pay: { shows: "Pay by card or bank", call: "start", fn: "pay:start", view: "pay:view", press: (page) => page.getByRole("button", { name: /Continue to pay/ }) },
    sign: {
      shows: "Type your full name", call: "signnow", fn: "sign:signNow", view: "sign:view", done: "You signed it.",
      fill: async (page) => {
        await page.getByRole("checkbox").click();
        await page.getByLabel("Type your full name").fill(PERSON.customer);
      },
      press: (page) => page.getByRole("button", { name: "Sign", exact: true }),
    },
    portal: {
      shows: `Hi ${PERSON.customer.split(" ")[0]}`, call: "askforhelp", fn: "portal:askForHelp", view: "portal:view", done: "Sent to the office",
      fill: (page) => page.getByLabel("Your question").fill(TYPED),
      press: (page) => page.getByRole("button", { name: "Send", exact: true }),
    },
  };

  await check("links that work open, and nothing is sent", async () => {
    for (const [kind, link] of Object.entries(LINKS)) {
      const page = await open(`/c/${kind}/${made[kind].token}`);
      await page.getByText(link.shows).first().waitFor();
      await page.waitForLoadState("networkidle");
      await page.context().close();
    }
    expect(sent.length === 0, `sent ${sent.length} while nothing was wrong`);
  });

  for (const [kind, link] of Object.entries(LINKS)) {
    const { token, row, full, count } = made[kind];
    await check(`${kind}: a page that breaks says so, is reported once, and Retry opens it when it is mended`, async () => {
      const broken = await seed("breakPage", { row });
      const page = await open(`/c/${kind}/${token}?from=${encodeURIComponent(PERSON.email)}`);
      await page.getByTestId("state-failed").waitFor();
      await heard(`link.${kind}.open`, `[CONVEX Q(${link.view})]`);
      await shot(page, `${kind}-open`);
      // Retry while it is still broken: the message goes and comes back. Without the mark, the one already there would count.
      await page.getByTestId("state-failed").evaluate((element) => element.setAttribute("data-seen", ""));
      await page.getByRole("button", { name: "Retry" }).click();
      await page.locator('[data-testid="state-failed"]:not([data-seen])').waitFor();
      await seed("mend", { made: broken });
      await page.getByRole("button", { name: "Retry" }).click();
      await page.getByText(link.shows).first().waitFor();
      await page.context().close();
    });
    await check(`${kind}: a press that fails says so beside it, is reported once, and can be pressed again`, async () => {
      await seed("breakPress", { full, count });
      const page = await open(`/c/${kind}/${token}`);
      await page.getByText(link.shows).first().waitFor();
      await link.fill?.(page);
      await link.press(page).click();
      await page.getByRole("alert").filter({ hasText: "Something went wrong on our side" }).waitFor();
      await heard(`link.${kind}.${link.call}`, `[CONVEX M(${link.fn})]`);
      await shot(page, `${kind}-press`);
      await seed("mend", { full, count });
      expect(await link.press(page).isEnabled(), "the button can't be pressed again");
      if (link.done) {
        await link.press(page).click();
        await page.getByText(link.done).first().waitFor();
      }
      await page.context().close();
    });
  }

  await check("pay: a card form that can't load says nothing was charged, with Retry, and is reported", async () => {
    const page = await open(`/c/pay/${made.pay.token}?payment=${made.paymentId}`);
    await page.getByRole("alert").filter({ hasText: "The payment form didn’t load" }).waitFor();
    await page.getByRole("button", { name: "Retry" }).waitFor();
    await heard("link.pay.card_form", "[left out]");
    await shot(page, "pay-card");
    await page.context().close();
  });

  await check("a page that is never answered stops waiting and offers Retry", async () => {
    await Promise.all(
      Object.keys(LINKS).map(async (kind) => {
        const page = await open(`/c/${kind}/${made[kind].token}`, { answered: false });
        await page.getByRole("button", { name: "Retry" }).waitFor();
        await shot(page, `${kind}-waiting`);
        await page.context().close();
      }),
    );
  });

  await check("a link that names nothing is refused as before, and isn't reported", async () => {
    const before = events().length;
    const page = await open(`/c/portal/${made.portal.token.slice(0, -4)}AAAA`);
    await page.getByTestId("state-invalid").waitFor();
    await page.waitForLoadState("networkidle");
    await page.context().close();
    expect(events().length === before, "a refusal was reported as a failure");
  });

  await check("nothing sent holds a name, a contact detail, typed words or any part of a link, and no page was recorded", async () => {
    const all = sent.join("\n");
    expect(events().length === 9, `${events().length} reports, not 9: ${events().map((event) => event.tags?.area).join(", ")}`);
    const secrets = [...Object.values(PERSON), ...PERSON.customer.split(" "), encodeURIComponent(PERSON.email), "5550147", TYPED, "Bartholomew", "Juniper", made.paymentId, "pi_standin", ...Object.keys(LINKS).flatMap((kind) => [...made[kind].token.split("."), made[kind].row])];
    const found = secrets.filter((secret) => all.toLowerCase().includes(secret.toLowerCase()));
    expect(found.length === 0, `sent: ${found.join(", ")}`);
    expect(!/replay_(event|recording)/.test(all), "a customer's page was recorded");
  });
  complete = true;
} catch (error) {
  console.error(String(error?.stack ?? error).slice(-4000));
} finally {
  await browser?.close();
  if (site) try { process.kill(-site.pid); } catch { /* It had already ended. */ }
  sentry.closeAllConnections();
  sentry.close();
  rmSync(work, { recursive: true, force: true });
}
const failed = results.filter((row) => !row.ok).length;
if (process.env.CUSTOMER_LINKS_REPORT) writeFileSync(process.env.CUSTOMER_LINKS_REPORT, JSON.stringify({ kind: "customer-links", sha: testedSha(process.env, () => execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" })), at: new Date().toISOString(), complete, results }, null, 2));
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exitCode = complete && failed === 0 ? 0 : 1;
