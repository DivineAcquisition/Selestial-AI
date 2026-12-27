/**
 * The pages for each kind of cleaning (/commercial, /residential, /short-term-rentals) and the bid calculator's
 * "Continue" button, in a real browser. Needs no backend and no sign-in:
 *
 *   npm run build && npx next start -p 3210 &
 *   HOME_BASE=http://localhost:3210 node tests/e2e/service-pages.mjs [screenshot-directory]
 */
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = (process.env.HOME_BASE ?? "http://localhost:3210").replace(/\/+$/, "");
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
let axe = null;
try {
  axe = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
} catch {
  console.log("note axe-core isn't installed, so accessibility rules are not checked here");
}
const PAGES = { commercial: "commercial", residential: "residential", "short-term-rentals": "short_term_rental" };
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
};
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });

async function servicePage([id, kind]) {
  for (const width of [320, 390, 768, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
    await page.goto(`${BASE}/${id}`, { waitUntil: "load" });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${id} ${width}: nothing wider than the screen`, over <= 0, `${over}px`);
    check(`${id} ${width}: no errors`, errors.length === 0, errors.join(" | "));
    if (width === 390 || width === 1440) {
      if (axe) {
        await page.addScriptTag({ content: axe });
        const found = await page.evaluate(() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes[0].target}`)));
        check(`${id} ${width}: no accessibility problems`, found.length === 0, found.join(" | "));
      }
      if (out) await page.screenshot({ path: join(out, `${id}-${width}.png`), fullPage: true });
    }
    if (width === 1440) {
      check(`${id}: one main heading`, (await page.locator("h1").count()) === 1);
      const href = await page.locator(`[data-cta-position="${id}-hero"]`).getAttribute("href");
      check(`${id}: sign-up remembers what they clean`, decodeURIComponent(href ?? "").endsWith(`?clean=${kind}`), href ?? "no link");
      const links = await page.locator("main a[href^='/']").evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute("href")))]);
      for (const link of links.filter((l) => !l.startsWith("/signup"))) check(`${id}: ${link} opens`, (await context.request.get(`${BASE}${link}`)).ok());
      const text = await page.locator("main").innerText();
      check(`${id}: says nothing about Expand's price`, !/699|\bExpand\b/.test(text));
      // 200% zoom: half the room for the same page.
      await page.setViewportSize({ width: 720, height: 450 });
      check(`${id}: fits at 200% zoom`, (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
    }
    await context.close();
  }
}

async function calculator() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const posts = [];
  page.on("request", (request) => request.method() === "POST" && posts.push(`${request.url()} ${request.postData() ?? ""}`));
  await page.goto(`${BASE}/resources/commercial-cleaning-bid-calculator`, { waitUntil: "load" });
  const button = page.getByRole("button", { name: "Continue this bid in Selestial" });
  check("calculator: the example isn't offered to continue", (await button.count()) === 0);
  await page.getByLabel(/People each visit/).fill("4");
  await button.waitFor();
  check("calculator: typing sends no numbers", !posts.some((post) => /overhead|supplies|"pay"/.test(post)), posts.join(" | ").slice(0, 200));
  check("calculator: says what pressing it does", (await page.getByText("This sends the numbers above to Selestial").count()) === 1);
  await button.click();
  // This server has no backend, so it must say so, keep the numbers and stay here.
  await page.getByRole("alert").filter({ hasText: "Your numbers are still here" }).waitFor();
  check("calculator: a failure keeps the numbers", (await page.getByLabel(/People each visit/).inputValue()) === "4");
  check("calculator: no numbers in the address", new URL(page.url()).search === "" && new URL(page.url()).hash === "");
  if (out) await page.screenshot({ path: join(out, "calculator-390.png"), fullPage: true });
  await context.close();
}

await Promise.all([...Object.entries(PAGES).map(servicePage), calculator()].map((run) => run.catch((error) => check("ran to the end", false, String(error).slice(0, 300)))));
await browser.close();
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);
