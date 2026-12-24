/**
 * Turnstile on the public forms in a real browser: the real pages and server actions, Selestial's real backend
 * functions on an isolated in-memory backend (turnstile-backend.ts), and Cloudflare's real script and Siteverify with
 * Cloudflare's published test keys. It needs the network for challenges.cloudflare.com, and reaches nothing else.
 *
 *   node tests/e2e/turnstile.mjs [--only off,observe,enforce,refuse,replay] [--grep words] [--start] [--shots directory]
 *
 * --start runs an existing production build (`next build` with the same TURNSTILE_ settings) instead of `next dev`:
 * the waitlist pages are built with their mode, so give the one group the build was made for.
 *
 * What it can't cover: a real widget on a real host name (test keys answer with neither the form nor the host; those
 * checks are in src/lib/turnstile/turnstile.test.ts), and Vercel itself.
 */
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { chromium } = createRequire(path.join(root, "package.json"))("playwright");
const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const only = value("--only")?.split(",") ?? null;
const matching = value("--grep");
const shots = value("--shots");
if (shots) mkdirSync(shots, { recursive: true });

const dir = mkdtempSync(path.join(tmpdir(), "turnstile-e2e-"));
const BACKEND = 4491;
const SITE = 4490;
const site = `http://localhost:${SITE}`;
const SECRET = "only-for-this-run-0123456789abcdef";
const PASS = { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA", TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA" };
const FAIL = { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "2x00000000000000000000AB", TURNSTILE_SECRET_KEY: "2x0000000000000000000000000000000AA" };
const REPLAY = { ...PASS, TURNSTILE_SECRET_KEY: "3x0000000000000000000000000000000AA" };
const ALL = "waitlist,texts,founding_claim";

execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${dir}/key.pem`, "-out", `${dir}/cert.pem`, "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"], { stdio: "ignore" });
// The web server trusts this run's own certificate as well as whatever this machine already adds.
writeFileSync(`${dir}/ca.pem`, `${process.env.NODE_EXTRA_CA_CERTS && existsSync(process.env.NODE_EXTRA_CA_CERTS) ? readFileSync(process.env.NODE_EXTRA_CA_CERTS, "utf8") : ""}\n${readFileSync(`${dir}/cert.pem`, "utf8")}`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, test, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return;
  throw new Error(`Timed out waiting for ${what}`);
}
function control(body) {
  return new Promise((resolve, reject) => {
    const call = request({ host: "localhost", port: BACKEND, path: "/__control", method: "POST", ca: readFileSync(`${dir}/cert.pem`) }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve(JSON.parse(text)));
    });
    call.on("error", reject);
    call.end(JSON.stringify(body));
  });
}

const children = [];
function run(command, argv, env, log) {
  const child = spawn(command, argv, { cwd: root, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (child.output += chunk));
  child.on("exit", () => writeFileSync(`${dir}/${log}.log`, child.output));
  children.push(child);
  return child;
}
const end = async (child) => {
  if (child.exitCode !== null) return;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  process.kill(-child.pid, "SIGTERM");
  await Promise.race([gone, sleep(5000)]);
};
process.on("exit", () => {
  for (const child of children) if (child.exitCode === null) try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ }
});

let passed = 0;
const failures = [];
async function check(name, work) {
  if (matching && !new RegExp(matching, "i").test(name)) return;
  // The first three all failing means the set-up is wrong, not the forms: stop instead of waiting out every check.
  if (passed === 0 && failures.length >= 3) return;
  await control({ op: "reset" });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const cloudflare = [];
  page.on("request", (sent) => sent.url().includes("challenges.cloudflare.com") && cloudflare.push(sent.url()));
  try {
    await work(page, { cloudflare, context });
    passed += 1;
    console.log(`  ok    ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FAIL  ${name}\n        ${String(error.message).split("\n").slice(0, 6).join("\n        ")}`);
    if (shots) await page.screenshot({ path: `${shots}/fail-${failures.length}.png`, fullPage: true }).catch(() => undefined);
  } finally {
    await context.close();
  }
}
function same(actual, expected, what) {
  if (!isDeepStrictEqual(actual, expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
/** The backend once it has counted `n` submissions (counting happens after the visitor is answered). */
async function counted(n) {
  let state;
  await until(`${n} counted`, async () => ((state = await control({ op: "state" })), state.counts.reduce((sum, row) => sum + row.count, 0) >= n), 8000).catch(() => undefined);
  return state;
}

const EMAIL = "dana@example.com";
async function fill(page, plan, email = EMAIL) {
  await page.goto(`${site}/waitlist/${plan}`);
  await page.getByRole("button", { name: "Continue" }).waitFor();
  await page.getByLabel("Full name").fill("Dana Rivera");
  await page.getByLabel("Business email").fill(email);
  await page.getByLabel("Cleaning company name").fill("Rivera Cleaning");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator('label:has(input[name="teamSize"][value="30_74"])').click();
  await page.locator('select[name="platform"]').selectOption("jobber");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator('label:has(input[name="reasons"][value="new_locations"])').click();
}
const send = (page) => page.locator('form button[type="submit"]');
const done = (page) => page.getByText(/confirmation is on its way|already on this list/).waitFor();
const VERIFY = /couldn.t verify your request/i;
const kept = async (page) => same(await page.evaluate(() => { const data = new FormData(document.querySelector("form")); return ["name", "email", "companyName", "teamSize", "platform", "reasons"].map((key) => data.get(key)); }), ["Dana Rivera", EMAIL, "Rivera Cleaning", "30_74", "jobber", "new_locations"], "answers kept");
const block = (page) => page.route("**://challenges.cloudflare.com/**", (route) => route.abort());
/** The alert a person sees, ignoring Next.js's own empty route announcer. */
const alert = (page) => page.locator('form [role="alert"]:visible').filter({ hasText: /\S/ });

const groups = {
  off: {
    env: { TURNSTILE_MODE: "off", ...PASS, TURNSTILE_FORMS: ALL },
    async checks() {
      for (const plan of ["expand", "enterprise"])
        await check(`${plan}: saves as before, with nothing from Cloudflare`, async (page, { cloudflare }) => {
          await fill(page, plan);
          await send(page).click();
          await done(page);
          const state = await control({ op: "state" });
          same(state.waitlist, [{ plan, email: EMAIL, submissions: 1 }], "saved");
          same([cloudflare.length, state.counts.length, await page.locator('script[src*="cloudflare"]').count()], [0, 0, 0], "Cloudflare requests, counts, scripts");
        });
    },
  },
  observe: {
    env: { TURNSTILE_MODE: "observe", TURNSTILE_FORMS: ALL, ...PASS },
    async checks() {
      for (const plan of ["expand", "enterprise"])
        await check(`${plan}: checked by Cloudflare, saved once, one email, one prospect`, async (page) => {
          await fill(page, plan);
          await send(page).click();
          await done(page);
          const state = await counted(1);
          await until("the email", async () => (await control({ op: "state" })).emails === 1, 5000);
          same([state.waitlist, state.prospects], [[{ plan, email: EMAIL, submissions: 1 }], 1], "saved");
          same(state.counts, [{ form: "waitlist", mode: "observe", outcome: "passed", reason: "ok", business: "saved", sample: "live", count: 1 }], "counted");
        });
      await check("a double click, Enter and a scripted second submit are one submission", async (page) => {
        await fill(page, "expand");
        await control({ op: "slow", path: "waitlist:join", ms: 600 });
        await page.evaluate(() => { const form = document.querySelector("form"); form.requestSubmit(); form.requestSubmit(); });
        await send(page).click({ force: true, timeout: 1000 }).catch(() => undefined);
        await done(page);
        const state = await counted(1);
        same([state.waitlist[0].submissions, state.calls.filter((call) => call === "waitlist:join").length], [1, 1], "submissions, saves");
      });
      await check("two tabs at once leave one entry and one email", async (page, { context }) => {
        const second = await context.newPage();
        await fill(page, "expand");
        await fill(second, "expand");
        await Promise.all([send(page).click(), send(second).click()]);
        await Promise.all([done(page), done(second)]);
        await sleep(800);
        const state = await counted(2);
        same([state.waitlist, state.emails, state.prospects], [[{ plan: "expand", email: EMAIL, submissions: 2 }], 1, 1], "entries, emails, prospects");
      });
      await check("Cloudflare blocked: still saved, recorded as no token", async (page) => {
        await block(page);
        await fill(page, "expand");
        await send(page).click();
        await done(page);
        const state = await counted(1);
        same([state.waitlist.length, state.counts[0].outcome, state.counts[0].business], [1, "missing", "saved"], "saved, outcome, result");
      });
      await check("Cloudflare's script never arrives: saved after the ten second limit, not stuck", async (page) => {
        await page.route("**://challenges.cloudflare.com/**", () => undefined);
        await fill(page, "expand");
        const started = Date.now();
        await send(page).click();
        await done(page);
        if (Date.now() - started > 16_000) throw new Error(`took ${Date.now() - started} ms`);
        same((await counted(1)).counts[0].outcome, "missing", "outcome");
      });
      await check("Cloudflare's script throws: still saved", async (page) => {
        await page.route("**://challenges.cloudflare.com/turnstile/**", (route) => route.fulfill({ contentType: "text/javascript", body: 'window.turnstile={render(){return "w"},execute(){throw new Error("broken")},reset(){},remove(){}}' }));
        await fill(page, "expand");
        await send(page).click();
        await done(page);
      });
      await check("Cloudflare blocked and the save fails: the visitor is told, answers stay, a retry saves", async (page) => {
        await block(page);
        await fill(page, "expand");
        await control({ op: "fail", path: "waitlist:join", times: 1 });
        await send(page).click();
        await alert(page).filter({ hasText: /didn.t go through/ }).waitFor();
        await kept(page);
        await send(page).click();
        await done(page);
        same((await control({ op: "state" })).waitlist.length, 1, "entries");
      });
      await check("a failed count costs nothing", async (page) => {
        await fill(page, "expand");
        await control({ op: "fail", path: "formVerification:record", times: 5 });
        await send(page).click();
        await done(page);
        same((await control({ op: "state" })).waitlist.length, 1, "entries");
      });
      await check("a hidden field filled in is counted as automation, not as saved", async (page) => {
        await fill(page, "expand");
        await page.evaluate(() => { document.querySelector('input[name="fax"]').value = "spam"; });
        await send(page).click();
        await done(page);
        const state = await counted(1);
        same([state.waitlist.length, state.emails, state.counts[0].business], [0, 0, "trapped"], "saved, emails, result");
      });
      await check("Selestial's labelled test is saved with no email and no prospect, and counted apart", async (page) => {
        await fill(page, "enterprise", "owner+turnstile-test@selestial.io");
        await send(page).click();
        await done(page);
        await sleep(500);
        const state = await counted(1);
        same([state.waitlist.length, state.emails, state.prospects, state.counts[0].sample], [1, 0, 0, "test"], "saved, emails, prospects, sample");
      });
      await check("without JavaScript the form still saves", async (_page, { context }) => {
        const plain = await context.browser().newContext({ javaScriptEnabled: false });
        const page = await plain.newPage();
        await page.goto(`${site}/waitlist/expand`);
        await page.locator('input[name="name"]').fill("Dana Rivera");
        await page.locator('input[name="email"]').fill(EMAIL);
        await page.locator('input[name="companyName"]').fill("Rivera Cleaning");
        await page.locator('label:has(input[name="teamSize"][value="30_74"])').click();
        await page.locator('select[name="platform"]').selectOption("jobber");
        await page.locator('label:has(input[name="reasons"][value="new_locations"])').click();
        await page.locator('form button[type="submit"]').click();
        await page.waitForLoadState();
        await plain.close();
        same((await control({ op: "state" })).waitlist.length, 1, "entries");
      });
      await check("moving between pages leaves one widget where a form is and none where it isn't", async (page, { cloudflare }) => {
        await page.goto(`${site}/`);
        await page.waitForLoadState("load");
        same(cloudflare.length, 0, "Cloudflare requests on the home page");
        await page.goto(`${site}/waitlist/expand`);
        const slot = page.locator("[data-turnstile-slot]");
        await until("the widget", async () => (await slot.locator("> *").count()) > 0);
        await page.evaluate(() => { const link = [...document.querySelectorAll("a")].find((one) => new URL(one.href).pathname === "/pricing"); link.click(); });
        await page.waitForURL("**/pricing");
        await until("the form to go", async () => (await slot.count()) === 0);
        same(await page.locator('[id^="cf-chl-widget"]').count(), 0, "widgets left behind");
        await page.goBack();
        await until("the widget again", async () => (await slot.locator("> *").count()) > 0);
        same([await slot.locator("> *").count(), await page.locator('script[data-turnstile="selestial"]').count()], [1, 1], "widgets, scripts");
      });
      await check("text sign-up: a passed check records the permission", async (page) => {
        await page.goto(`${site}/b/alpha-cleaning/texts`);
        await page.getByLabel("Your name").fill("Casey Park");
        await page.getByLabel("Mobile number").fill("(512) 555-0177");
        await page.getByText("Text messages (optional)").click();
        await page.getByRole("button", { name: "Save my choice" }).click();
        await page.getByText(/permission on record/).waitFor();
        const state = await counted(1);
        same([state.permissions > 0, state.counts[0].form, state.counts[0].outcome], [true, "texts", "passed"], "permission, form, outcome");
      });
      await check("founding claim: a passed check starts one claim and goes on to sign-up with no widget", async (page) => {
        await claim(page);
        await page.getByRole("button", { name: /claim|continue|create/i }).last().click().catch(() => undefined);
        await until("a claim", async () => (await control({ op: "state" })).claims === 1, 20_000);
        await page.waitForURL(/sign-?up/);
        same(await page.locator("[data-turnstile-slot]").count(), 0, "widgets on sign-up");
      });
    },
  },
  enforce: {
    env: { TURNSTILE_MODE: "enforce", TURNSTILE_FORMS: ALL, ...PASS },
    async checks() {
      for (const plan of ["expand", "enterprise"])
        await check(`${plan}: a passed check saves once`, async (page) => {
          await fill(page, plan);
          await send(page).click();
          await done(page);
          const state = await counted(1);
          same([state.waitlist, state.counts[0].mode, state.counts[0].outcome], [[{ plan, email: EMAIL, submissions: 1 }], "enforce", "passed"], "saved, mode, outcome");
        });
      await check("Cloudflare blocked: nothing is sent, answers stay, Try again works by keyboard once unblocked", async (page) => {
        await block(page);
        await fill(page, "expand");
        same(await alert(page).count(), 0, "alerts before submitting");
        await send(page).click();
        await alert(page).filter({ hasText: VERIFY }).waitFor();
        await kept(page);
        same((await control({ op: "state" })).calls.includes("waitlist:join"), false, "a save was asked for");
        await page.setViewportSize({ width: 320, height: 700 });
        if (shots) await page.screenshot({ path: `${shots}/enforce-blocked-320.png` });
        same(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "fits a 320 px phone");
        await page.unroute("**://challenges.cloudflare.com/**");
        await page.getByRole("button", { name: "Try again" }).focus();
        await page.keyboard.press("Enter");
        await done(page);
        same((await control({ op: "state" })).waitlist.length, 1, "entries");
      });
      await check("Cloudflare's script never arrives: the visitor is told within twenty seconds, not two minutes", async (page) => {
        await page.route("**://challenges.cloudflare.com/**", () => undefined);
        await fill(page, "expand");
        await send(page).click();
        await alert(page).filter({ hasText: VERIFY }).waitFor({ timeout: 20_000 });
        await kept(page);
        same((await control({ op: "state" })).waitlist.length, 0, "entries");
      });
      await check("the check passes but saving fails: no success shown, and a retry with a fresh token saves", async (page) => {
        await fill(page, "expand");
        await control({ op: "fail", path: "waitlist:join", times: 1 });
        await send(page).click();
        await alert(page).filter({ hasText: /didn.t go through/ }).waitFor();
        await kept(page);
        await send(page).click();
        await done(page);
        const state = await counted(2);
        same([state.waitlist.length, state.counts.map((row) => `${row.outcome}/${row.business}`).sort()], [1, ["passed/not_saved", "passed/saved"]], "entries, counts");
      });
      await check("without JavaScript the page says so, and a submission saves nothing", async (_page, { context }) => {
        const plain = await context.browser().newContext({ javaScriptEnabled: false });
        const page = await plain.newPage();
        await page.goto(`${site}/waitlist/expand`);
        // Playwright turns scripts off without showing <noscript>, so the words are looked for in the page itself.
        if (!/<noscript>.{0,200}This form needs JavaScript/s.test(await (await fetch(`${site}/waitlist/expand`)).text())) throw new Error("the page doesn't say it needs JavaScript");
        await page.locator('input[name="name"]').fill("Dana Rivera");
        await page.locator('input[name="email"]').fill(EMAIL);
        await page.locator('input[name="companyName"]').fill("Rivera Cleaning");
        await page.locator('label:has(input[name="teamSize"][value="30_74"])').click();
        await page.locator('select[name="platform"]').selectOption("jobber");
        await page.locator('form button[type="submit"]').click();
        await page.getByText(VERIFY).waitFor();
        await plain.close();
        const state = await counted(1);
        same([state.waitlist.length, state.counts[0].business], [0, "not_submitted"], "entries, result");
      });
      await check("text sign-up: blocked check records no permission and keeps what was typed", async (page) => {
        await block(page);
        await page.goto(`${site}/b/alpha-cleaning/texts`);
        await page.getByLabel("Your name").fill("Casey Park");
        await page.getByLabel("Mobile number").fill("(512) 555-0177");
        await page.getByText("Text messages (optional)").click();
        await page.getByRole("button", { name: "Save my choice" }).click();
        await alert(page).filter({ hasText: VERIFY }).waitFor();
        same([(await control({ op: "state" })).permissions, await page.getByLabel("Mobile number").inputValue()], [0, "(512) 555-0177"], "permissions, number");
      });
      await check("founding claim: blocked check starts no claim and keeps the answers", async (page) => {
        await block(page);
        await claim(page);
        await page.locator('form:has(input[name="companyName"]) button[type="submit"]').click();
        await alert(page).filter({ hasText: VERIFY }).first().waitFor();
        same([(await control({ op: "state" })).claims, await page.locator('input[name="companyName"]').inputValue()], [0, "Rivera Cleaning"], "claims, company");
      });
      await check("ordinary pages ask Cloudflare for nothing", async (page, { cloudflare }) => {
        for (const address of ["/", "/pricing", "/book-a-call", "/privacy"]) await page.goto(`${site}${address}`, { waitUntil: "load" });
        same(cloudflare.length, 0, "Cloudflare requests");
      });
    },
  },
  refuse: {
    env: { TURNSTILE_MODE: "enforce", TURNSTILE_FORMS: "waitlist", ...FAIL },
    async checks() {
      await check("a failed challenge: refused in the browser, nothing sent, answers stay", async (page) => {
        await fill(page, "enterprise");
        same(await alert(page).count(), 0, "alerts before submitting");
        await send(page).click();
        await alert(page).filter({ hasText: VERIFY }).waitFor();
        if (shots) await page.screenshot({ path: `${shots}/enforce-failed.png` });
        await kept(page);
        same((await control({ op: "state" })).calls.includes("waitlist:join"), false, "a save was asked for");
      });
    },
  },
  replay: {
    env: { TURNSTILE_MODE: "enforce", TURNSTILE_FORMS: "waitlist", ...REPLAY },
    async checks() {
      await check("a token Cloudflare calls used: refused by the server, nothing saved, answers stay", async (page) => {
        await fill(page, "expand");
        await send(page).click();
        await alert(page).filter({ hasText: VERIFY }).waitFor();
        await kept(page);
        const state = await counted(1);
        same([state.waitlist.length, state.emails, state.counts[0].outcome, state.counts[0].business], [0, 0, "expired", "not_submitted"], "entries, emails, outcome, result");
      });
    },
  },
};
async function claim(page) {
  await page.goto(`${site}/founding`);
  await page.locator('input[name="companyName"]').fill("Rivera Cleaning");
  for (const name of ["currentSoftware", "teamSize"]) await page.locator(`select[name="${name}"]`).selectOption({ index: 1 });
  await page.locator('label:has(input[name="priority"])').first().click();
}

const backend = run("npx", ["vitest", "run", "--config", "tests/e2e/turnstile-backend.config.ts"], { TURNSTILE_E2E_DIR: dir, TURNSTILE_E2E_SECRET: SECRET, TURNSTILE_E2E_BACKEND_PORT: String(BACKEND) }, "backend");
await until("the backend", () => existsSync(`${dir}/ready`) || backend.exitCode !== null);
if (backend.exitCode !== null) throw new Error(backend.output);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch(executablePath ? { executablePath } : {});

for (const [name, group] of Object.entries(groups)) {
  if (only && !only.includes(name)) continue;
  console.log(name);
  if (await fetch(site).then(() => true, () => false)) throw new Error(`Something else is already answering on ${site}.`);
  const server = run("npx", ["next", args.includes("--start") ? "start" : "dev", "-p", String(SITE)], { NEXT_PUBLIC_CONVEX_URL: `https://localhost:${BACKEND}`, PUBLIC_FORM_SECRET: SECRET, NODE_EXTRA_CA_CERTS: `${dir}/ca.pem`, NODE_USE_ENV_PROXY: "1", ...group.env }, `site-${name}`);
  try {
    // The first page also compiles everything the checks open.
    for (const address of ["/waitlist/expand", "/founding", "/b/alpha-cleaning/texts"]) await until(address, async () => (await fetch(`${site}${address}`).catch(() => null))?.ok || server.exitCode !== null, 120_000);
    if (server.exitCode !== null) throw new Error(`The site didn't start:\n${server.output.slice(-600)}`);
    await group.checks();
    const lines = server.output.split("\n").filter((line) => line.includes('"event":"turnstile"'));
    if (lines.some((line) => /@example|selestial\.io|Dana|Casey|555|DUMMY/.test(line))) failures.push(`${name}: a log line holds something a visitor typed`);
    if (lines.length) console.log(`  log   ${lines[0].trim().slice(lines[0].trim().indexOf("{"))}`);
  } finally {
    await end(server);
  }
}
await browser.close();
await control({ op: "stop" }).catch(() => undefined);
console.log(`${passed} passed, ${failures.length} failed. Logs: ${dir}`);
process.exit(failures.length ? 1 : 0);
