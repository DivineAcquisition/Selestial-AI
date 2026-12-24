/**
 * Performance's browser checks, run by the operator visual harness: `node tests/visual/app.mjs <dir> performance-checks`.
 * Everything answers from tests/fixtures/performanceScreens.json (the Convex test backend's answers) through the
 * harness's stand-in for "convex/react": a save is only recorded in window.__calls, and nothing reaches a provider.
 *
 * It checks the keyboard (tabs, tiles, the chart's crosshair), touch, reduced motion, 200% zoom, Customize (a save
 * sends only the person's own view), the evidence drawer's export (metadata first, formulas neutralised), Ask
 * Selestial (opens Chat with a question, sends nothing) and the printed review. Screenshots go beside the others.
 */
import path from "node:path";

const ADDRESS = "/app/reports?screen=performance&period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period";
/** What viewing may cause: saving a layout is the only write, and only of the person's own view. */
const ALLOWED_CALLS = new Set(["performance:saveView", "performance:resetView"]);

export async function run({ browser, base, shots, failures, now }) {
  const problems = [];
  const fail = (what) => problems.push(what);

  async function open(extra = "", { width = 1440, height = 900, theme = "light", reducedMotion = "no-preference", hasTouch = false, scale = 1 } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, timezoneId: "America/New_York", reducedMotion, hasTouch, acceptDownloads: true });
    await context.clock.install({ time: now });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${base}${ADDRESS}${extra}${theme === "dark" ? "&theme=dark" : ""}`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    return { context, page, errors };
  }
  const outbound = (page) => page.evaluate((allowed) => (window.__calls ?? []).map((c) => c.name).filter((name) => !allowed.includes(name)), [...ALLOWED_CALLS]);

  // ── Keyboard: tabs move with the arrow keys, a tile selects with Enter, the chart reads out by arrow key ──
  {
    const { context, page, errors } = await open();
    const tab = page.getByRole("tab", { name: "Overview" });
    await tab.focus();
    await page.keyboard.press("ArrowRight");
    if (!(await page.evaluate(() => new URL(location.href).searchParams.get("view") === "revenue"))) fail("ArrowRight on the tabs did not open Revenue");
    if ((await page.evaluate(() => document.activeElement?.id)) !== "pf-tab-revenue") fail("focus did not follow the selected tab");
    await page.keyboard.press("Home");
    const tile = page.locator('[data-metric="inquiry_conversion"] button[aria-pressed]');
    await tile.focus();
    await page.keyboard.press("Enter");
    if ((await tile.getAttribute("aria-pressed")) !== "true") fail("Enter on the conversion tile did not select it");
    if (!(await page.evaluate(() => new URL(location.href).searchParams.get("metric") === "inquiry_conversion"))) fail("the selected headline is not in the address");
    const name = await tile.getAttribute("aria-label");
    if (!/percentage points/.test(name ?? "")) fail(`the conversion tile's name does not say percentage points: ${name}`);
    const chart = page.locator("section[aria-labelledby='pf-main-chart'] [role='img']").first();
    await chart.focus();
    await page.keyboard.press("End");
    await page.waitForTimeout(100);
    const reading = await page.evaluate(() => document.querySelector("section[aria-labelledby='pf-main-chart'] [aria-live='polite']")?.textContent ?? "");
    if (!/32\.0%|32%/.test(reading)) fail(`the chart's reading at the last day was "${reading}"`);
    await page.screenshot({ path: path.join(shots, "performance-keyboard.png") });
    const sent = await outbound(page);
    if (sent.length) fail(`viewing sent ${sent.join(", ")}`);
    if (errors.length) fail(`keyboard: ${errors.join("; ")}`);
    await context.close();
  }

  // ── Touch: a tap on a tile selects it, a tap on the chart shows its tooltip ──
  {
    const { context, page, errors } = await open("", { width: 390, height: 844, hasTouch: true });
    await page.locator('[data-metric="client_retention"] button[aria-pressed]').tap();
    if ((await page.locator('[data-metric="client_retention"] button[aria-pressed]').getAttribute("aria-pressed")) !== "true") fail("tapping the retention tile did not select it");
    const chart = page.locator("section[aria-labelledby='pf-main-chart'] [role='img']").first();
    await chart.scrollIntoViewIfNeeded();
    const box = await chart.boundingBox();
    if (box) await page.touchscreen.tap(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await page.waitForTimeout(150);
    if (!(await page.locator("section[aria-labelledby='pf-main-chart'] [role='tooltip'], section[aria-labelledby='pf-main-chart'] [data-tooltip]").count())) fail("a tap on the chart showed no reading");
    await page.screenshot({ path: path.join(shots, "performance-touch-390.png"), fullPage: true });
    if (errors.length) fail(`touch: ${errors.join("; ")}`);
    await context.close();
  }

  // ── Reduced motion: nothing on the page animates ──
  {
    const { context, page, errors } = await open("", { reducedMotion: "reduce" });
    const moving = await page.evaluate(() => [...document.querySelectorAll("main *")].filter((el) => { const s = getComputedStyle(el); return (parseFloat(s.transitionDuration) > 0 && s.transitionProperty !== "none") || (s.animationName !== "none" && parseFloat(s.animationDuration) > 0); }).map((el) => el.tagName.toLowerCase() + "." + String(el.className).split(/\s+/).slice(0, 2).join(".")).slice(0, 5));
    if (moving.length) fail(`with reduced motion these still move: ${moving.join(", ")}`);
    if (errors.length) fail(`reduced motion: ${errors.join("; ")}`);
    await context.close();
  }

  // ── 200% zoom: the 1440 page at twice the size, nothing wider than the screen ──
  {
    const { context, page, errors } = await open("", { width: 720, height: 450, scale: 2 });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) fail(`at 200% zoom the page is ${wide}px wider than the screen`);
    await page.screenshot({ path: path.join(shots, "performance-zoom-200.png"), fullPage: true });
    if (errors.length) fail(`zoom: ${errors.join("; ")}`);
    await context.close();
  }

  // ── Customize: a save sends the person's own view only ──
  {
    const { context, page, errors } = await open();
    await page.getByRole("button", { name: "Customize" }).click();
    await page.waitForTimeout(200);
    await page.getByRole("button", { name: /Move Inquiry conversion up/ }).click();
    await page.getByRole("dialog").locator("label", { hasText: /^Daily$/ }).first().click();
    await page.screenshot({ path: path.join(shots, "performance-customize.png") });
    await page.getByRole("button", { name: "Save view" }).click();
    await page.waitForTimeout(150);
    const calls = await page.evaluate(() => window.__calls ?? []);
    const save = calls.find((c) => c.name === "performance:saveView");
    if (!save) fail("Save view sent nothing");
    else {
      if (save.args.headlines.join() !== "inquiry_conversion,completed_revenue,client_retention,capacity_committed") fail(`saved headlines: ${save.args.headlines.join()}`);
      if (save.args.chart !== "daily") fail(`saved chart: ${save.args.chart}`);
    }
    const sent = await outbound(page);
    if (sent.length) fail(`customizing sent ${sent.join(", ")}`);
    if (errors.length) fail(`customize: ${errors.join("; ")}`);
    await context.close();
  }

  // ── The evidence drawer: export with its metadata, formulas neutralised; Ask Selestial sends nothing ──
  {
    const { context, page, errors } = await open("&records=inquiry_conversion");
    await page.waitForTimeout(200);
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }).catch(() => null), page.getByRole("button", { name: "Export CSV" }).click()]);
    if (!download) fail("Export CSV downloaded nothing");
    else {
      const file = await download.path();
      const { readFileSync } = await import("node:fs");
      const text = readFileSync(file, "utf8");
      if (!text.startsWith("\uFEFF")) fail("the export has no byte-order mark");
      for (const words of ["Inquiry conversion", "Nov 1 – Nov 30, 2026", "America/New_York"]) if (!text.includes(words)) fail(`the export's metadata lacks "${words}"`);
      if (/(^|,)[=+\-@]/m.test(text.split("\n").slice(1).join("\n").replace(/(^|,)-?\d/g, ""))) fail("a cell in the export starts with a formula character");
    }
    await page.getByRole("button", { name: "Ask Selestial" }).click();
    await page.waitForTimeout(250);
    const sent = await outbound(page);
    if (sent.length) fail(`the drawer sent ${sent.join(", ")}`);
    await page.screenshot({ path: path.join(shots, "performance-ask.png") });
    if (errors.length) fail(`drawer: ${errors.join("; ")}`);
    await context.close();
  }

  // ── The printed monthly review ──
  {
    const { context, page, errors } = await open();
    await page.emulateMedia({ media: "print" });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(shots, "performance-print.png"), fullPage: true });
    if (errors.length) fail(`print: ${errors.join("; ")}`);
    await context.close();
  }

  if (problems.length) failures.push(`performance checks:\n  ${problems.join("\n  ")}`);
  console.log(`${problems.length ? "FAIL" : "ok  "} performance checks${problems.length ? `: ${problems.length}` : ""}`);
}
