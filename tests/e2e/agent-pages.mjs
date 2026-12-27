/**
 * The public agent pages in a real browser: each preview works by finger, mouse and keyboard, its words are there without
 * JavaScript, and nothing scrolls sideways from 320 to 1440 pixels. Needs no backend and no sign-in:
 *
 *   npm run build && npx next start -p 3210 &
 *   HOME_BASE=http://localhost:3210 node tests/e2e/agent-pages.mjs
 */
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = (process.env.HOME_BASE ?? "http://localhost:3210").replace(/\/+$/, "");
const DRAG = ["dispatch", "prospector", "quality"];
const SIDES = ["sales", "retention", "marketing"];
const WAYS = ["customer-care", "recruiter"];

let failed = 0;
let checked = 0;
const check = (name, ok, detail = "") => {
  checked += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
};
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const errors = [];
async function open(agent, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${agent}: ${String(error).slice(0, 200)}`));
  await page.goto(`${BASE}/agents/${agent}`, { waitUntil: "load", timeout: 60_000 });
  await page.waitForTimeout(500);
  return { context, page };
}

async function agentChecks(agent) {
  {
    const { context, page } = await open(agent, { javaScriptEnabled: false });
    const html = (await page.locator("main").textContent()) ?? "";
    check(`${agent}: without JavaScript the preview and its screens are there`, (await page.locator("#watch h2").count()) === 1 && (await page.locator("[data-big-screens] > li").count()) >= 4 && html.includes("An example. Names and numbers are made up."));
    check(`${agent}: one main heading`, (await page.locator("h1").count()) === 1);
    await context.close();
  }
  const { context, page } = await open(agent);
  if (DRAG.includes(agent)) {
    const drag = page.locator("[data-drag-time]");
    const slider = drag.getByRole("slider");
    const card = () => drag.locator('[data-stop]:not([aria-hidden="true"])').innerText();
    const seen = new Set();
    await slider.focus();
    await page.keyboard.press("Home");
    for (let i = 0; i < 4; i += 1) {
      seen.add(await card());
      await page.keyboard.press("ArrowRight");
    }
    check(`${agent}: the arrow keys walk through four different moments`, seen.size === 4);
    const box = await slider.boundingBox();
    await page.mouse.move(box.x + box.width - box.height / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.height / 2, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    check(`${agent}: a drag goes back to the first`, (await slider.inputValue()) === "0");
  } else if (SIDES.includes(agent)) {
    const sides = page.locator("[data-two-sides]");
    const buttons = sides.getByRole("group", { name: "Moments" }).getByRole("button");
    const states = [];
    for (let i = 0; i < 3; i += 1) {
      await buttons.nth(i).click();
      states.push(await sides.getAttribute("data-two-sides"));
    }
    check(`${agent}: three moments, one press each`, new Set(states).size === 3 && (await buttons.nth(2).getAttribute("aria-pressed")) === "true");
  } else {
    const ways = page.locator("[data-both-ways]");
    const slider = ways.getByRole("slider");
    await slider.focus();
    await page.keyboard.press("Home");
    const first = await slider.getAttribute("aria-valuetext");
    await page.keyboard.press("End");
    const last = await slider.getAttribute("aria-valuetext");
    check(`${agent}: the handle goes from one evening to the other`, Boolean(first) && Boolean(last) && first !== last, `${first} / ${last}`);
  }
  await context.close();
  for (const width of [320, 390, 768, 1024, 1440]) {
    const view = await open(agent, { viewport: { width, height: 900 } });
    const over = await view.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const small = await view.page.locator("#watch button, #watch input").evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length && node.getBoundingClientRect().height < 44).length);
    // A tile's own words stay inside it.
    const cut = await view.page.locator("[data-big-screens] > li").evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth + 2).length);
    check(`${agent} at ${width}: fits, with finger-sized controls`, over <= 0 && small === 0 && cut === 0, `over ${over}, small ${small}, cut ${cut}`);
    await view.context.close();
  }
}

const queue = [...DRAG, ...SIDES, ...WAYS];
await Promise.all([0, 1, 2].map(async () => { for (let agent = queue.shift(); agent; agent = queue.shift()) await agentChecks(agent); }));
check("no script errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(failed ? `\n${failed} of ${checked} agent page checks failed.` : `\nAll ${checked} agent page checks passed.`);
process.exit(failed ? 1 : 0);
