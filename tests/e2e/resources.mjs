/**
 * The free resources in a real browser, with no sign-in, backend or keys: each tool works, nothing typed leaves the page,
 * copy and print come out clean, and every page passes axe's WCAG A and AA rules at phone and desktop size.
 *
 *   npm run build && npx next start -p 3210 &
 *   RESOURCES_BASE=http://localhost:3210 node tests/e2e/resources.mjs [folder for screenshots]
 */
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const axe = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const BASE = (process.env.RESOURCES_BASE ?? "http://localhost:3210").replace(/\/+$/, "");
const out = process.argv[2] ?? null;
if (out) mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};
const PAGES = { hub: "/resources", calculator: "/resources/house-cleaning-price-calculator", checklists: "/resources/cleaning-checklists", plan: "/resources/cleaner-call-out-plan" };

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };

async function open(path, viewport, extra = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"], ...extra });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(BASE + path, { waitUntil: "load" });
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "OK", exact: true }).click({ timeout: 1500 }).catch(() => {});
  return { page, context, errors };
}
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

async function everyPage([name, path], size) {
  const viewport = size === "phone" ? phone : desktop;
  const { page, context, errors } = await open(path, viewport, { reducedMotion: "reduce" });
  await page.addScriptTag({ content: axe });
  const violations = await page.evaluate(() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }).then((result) => result.violations.map((v) => `${v.id} (${v.nodes.length}) ${v.nodes[0].target}`)));
  check(`${name} ${size}: no accessibility problems`, violations.length === 0, violations.join(" | "));
  const layout = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, answer: document.querySelector("[data-answer]")?.getBoundingClientRect().bottom ?? 0 }));
  check(`${name} ${size}: nothing wider than the screen`, layout.over <= 0, layout.over > 0 ? `${layout.over}px` : "");
  if (size === "phone" && name !== "hub") check(`${name}: the answer is on the first phone screen`, layout.answer > 0 && layout.answer < phone.height, `ends at ${Math.round(layout.answer)} of ${phone.height}`);
  check(`${name} ${size}: no errors`, errors.length === 0, errors.join(" | "));
  if (out) {
    await page.screenshot({ path: join(out, `${name}-${size}-first.png`) });
    // Portraits load as they come into view.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise((done) => setTimeout(done, 40));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(out, `${name}-${size}.png`), fullPage: true });
  }
  await context.close();
}

async function calculator() {
  const { page, context } = await open(PAGES.calculator, phone);
  const sent = [];
  const saw = (text) => sent.push(text);
  page.on("request", (request) => saw(`${request.url()} ${request.postData() ?? ""} ${JSON.stringify(request.headers())}`));
  const before = page.url();
  // Stands in for the analytics a visitor accepted: it keeps what the page would have reported.
  await page.evaluate(() => { window.counted = []; window.gtag = (...args) => window.counted.push(args); });
  const price = page.locator("[data-price]");
  check("calculator: the example is worked out", (await price.innerText()) === "$205");
  const values = { "People on the job": "3", "Hours at the home": "2.75", "Pay per person, per hour": "21.37", "Payroll costs on top of pay": "12.5", "Paid drive time, per person": "17", "Gas, tolls and parking": "7.77", "Supplies used": "8.88", "Share of your monthly bills": "31.13", "Profit you want to keep": "23", "What you charge now": "219.99" };
  for (const [label, value] of Object.entries(values)) await page.getByLabel(label, { exact: true }).fill(value);
  // 3 × 2.75 = 8.25 h × $24.04 = $198.33; drive 51 min = $20.43 + $7.77; + $8.88 + $31.13 = $266.54; ÷ 0.77 = $346.16.
  check("calculator: new numbers give the hand-worked price", (await price.innerText()) === "$350", await price.innerText());
  check("calculator: says today's price loses money", await page.getByText("you lose $46.55 on this visit").isVisible());
  await page.getByRole("button", { name: "Copy the math" }).click();
  const copied = await clipboard(page);
  check("calculator: copies the working", copied.startsWith("Estimated price: $350") && copied.includes("Total cost: $266.54"));
  const counted = await page.evaluate(() => window.counted);
  check("calculator: counts one use and one copy, and never a number", JSON.stringify(counted.map((row) => row[1])) === '["resource_used","resource_copied"]' && counted.every((row) => JSON.stringify(row[2]) === '{"resource":"house-cleaning-price-calculator"}'), JSON.stringify(counted));
  await page.getByLabel("Hours at the home", { exact: true }).fill("-1");
  check("calculator: an impossible number shows a message and no price", (await price.count()) === 0 && (await page.getByText("Type a number, like 2 or 2.5.").isVisible()));
  const body = await page.locator("#tool").innerText();
  check("calculator: never shows NaN or infinity", !/NaN|Infinity|undefined/.test(body));
  await page.waitForTimeout(800);
  const typed = ["21.37", "7.77", "8.88", "31.13", "219.99"];
  const leaked = sent.filter((line) => typed.some((value) => line.includes(value)));
  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  check("calculator: nothing typed is sent, stored or put in the address", leaked.length === 0 && page.url() === before && !typed.some((value) => kept.includes(value)), `${sent.length} requests looked at`);
  await context.close();
}

async function checklists() {
  const { page, context } = await open(`${PAGES.checklists}#deep`, desktop);
  check("checklists: a link opens its list", await page.getByRole("heading", { name: "Deep clean checklist" }).isVisible());
  // By keyboard alone: arrow to the next list, then tick its first task with the space bar.
  await page.getByRole("radio", { name: "Deep" }).focus();
  await page.keyboard.press("ArrowRight");
  check("checklists: the keyboard changes the list", await page.getByRole("heading", { name: "Move-out clean checklist" }).isVisible());
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  check("checklists: the keyboard ticks a task", (await page.getByRole("status").filter({ hasText: "done" }).innerText()).startsWith("1 of "));
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  const copied = await clipboard(page);
  check("checklists: copies the chosen list", copied.startsWith("Move-out clean checklist") && copied.includes("[ ] Inside the oven (take a photo). Done when:"));
  await page.emulateMedia({ media: "print" });
  const seen = await page.evaluate(() => [...document.querySelectorAll("header, footer, nav, button, [data-resource-hero], aside, [data-checklist]")].filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden").map((el) => el.getAttribute("data-checklist") ?? el.tagName));
  check("checklists: printing shows only the chosen list", JSON.stringify(seen) === '["move-out"]', seen.join(", "));
  const boxes = await page.evaluate(() => [...document.querySelectorAll("[data-checklist=move-out] li input + span")].map((el) => getComputedStyle(el)).filter((style) => style.borderTopWidth === "1px" && style.borderTopColor === "rgb(0, 0, 0)").length);
  check("checklists: every printed task has a box to tick", boxes === (await page.locator("[data-checklist=move-out] li").count()), String(boxes));
  if (out) await page.pdf({ path: join(out, "checklist.pdf"), format: "Letter" });
  await context.close();
}

async function plan() {
  const { page, context } = await open(PAGES.plan, desktop);
  const sent = [];
  page.on("request", (request) => sent.push(`${request.url()} ${request.postData() ?? ""}`));
  for (const [label, value] of Object.entries({ "Cleaner who’s out": "Zebedee", Backup: "Quinnly", Customer: "Marigold", "Job time": "10:47am", "Your company": "Fernhollow" })) await page.getByLabel(label, { exact: true }).fill(value);
  await page.locator("[data-message=covered] button").click();
  check("plan: copies a text with the names in it", (await clipboard(page)) === "Hi Marigold, it’s Fernhollow. Your clean is still on for 10:47am. Quinnly is coming today instead of Zebedee, and has your notes.");
  await page.waitForTimeout(800);
  check("plan: no name leaves the page", !sent.some((line) => /Zebedee|Quinnly|Marigold|Fernhollow|10:47/.test(line)), `${sent.length} requests looked at`);
  await page.emulateMedia({ media: "print" });
  const seen = await page.evaluate(() => [...document.querySelectorAll("header, footer, nav, button, input, [data-resource-hero]")].filter((el) => el.getClientRects().length).map((el) => el.tagName));
  check("plan: prints without menus, boxes or buttons", seen.length === 0, seen.join(", "));
  if (out) await page.pdf({ path: join(out, "plan.pdf"), format: "Letter" });
  await context.close();
}

await Promise.all([...Object.entries(PAGES).flatMap((entry) => ["phone", "desktop"].map((size) => everyPage(entry, size))), calculator(), checklists(), plan()]);
await browser.close();
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);
