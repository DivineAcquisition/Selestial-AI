/**
 * Presses every part of the Live Jobs design review and takes its pictures (./README.md):
 *
 *   node tests/visual/live-review/check.mjs <file.html> <screenshot-directory>
 *
 * It opens the built file itself, offline. A request to any other address, a page error, or a check that fails stops it.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../package.json"));
const [, , file, shots] = process.argv;
if (!file || !shots) throw new Error("Usage: node tests/visual/live-review/check.mjs <file.html> <screenshot-directory>");
mkdirSync(shots, { recursive: true });
const executablePath = existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined;
const browser = await require("playwright").chromium.launch(executablePath ? { executablePath } : {});
const href = pathToFileURL(path.resolve(file)).href;

const problems = [];
let passed = 0;
const ok = (what, value) => {
  if (value) passed += 1;
  else problems.push(what);
};
async function open(name, query, width, height, options = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, ...options });
  page.on("pageerror", (error) => problems.push(`${name}: ${error.message}`));
  page.on("request", (request) => !/^(file|data|blob|about):/.test(request.url()) && problems.push(`${name}: asked for ${request.url()}`));
  await page.goto(`${href}?${query}`);
  await page.waitForTimeout(900);
  return page;
}
const panel = { a: '[role="dialog"][data-open]', b: "[data-inspector]", c: "[data-timeline-card]" };
const title = (page, d) => page.locator(`${panel[d]} h2`).first().textContent();
const pin = (page, words) => page.locator(`button[aria-label*="${words}"]`).first();
const map = (page) => page.evaluate(() => ({ ...window.__town.center, zoom: window.__town.zoom }));
const settle = (page) => page.waitForTimeout(420);
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

const jobs = [];
const run = (name, work) => jobs.push([name, work]);

for (const d of ["a", "b", "c"]) {
  run(`${d} desktop`, async () => {
    const page = await open(d, `frame=${d}&job=`, 1440, 900);
    ok(`${d}: starts closed`, (await page.locator(panel[d]).count()) === 0);
    await page.screenshot({ path: `${shots}/closed-desktop.png` });
    const before = await map(page);
    // From a pin, then a shared address, which asks which of its two jobs.
    await pin(page, "Priya Raman").click();
    await settle(page);
    ok(`${d}: a pin opens its job`, (await title(page, d)) === "Priya Raman");
    await page.keyboard.press("Escape");
    await settle(page);
    ok(`${d}: Escape closes it`, (await page.locator(panel[d]).count()) === 0);
    ok(`${d}: the keyboard returns to the pin`, await page.evaluate(() => document.activeElement?.getAttribute("aria-label")?.includes("Priya Raman")));
    const after = await map(page);
    ok(`${d}: the map stayed where it was`, before.zoom === after.zoom && Math.abs(before.lat - after.lat) < 1e-9 && Math.abs(before.lng - after.lng) < 1e-9);
    await pin(page, "2 visits at one property").click();
    await page.getByRole("dialog", { name: "Visits at this property" }).getByRole("button", { name: /Common areas/ }).click();
    await settle(page);
    ok(`${d}: a shared address opens the job chosen from it`, (await page.locator(panel[d]).textContent()).includes("Common areas"));
    await page.keyboard.press("Escape");
    await settle(page);
    // The same job from the board and the list, filters kept.
    for (const view of ["Board", "List"]) {
      await page.getByRole("tab", { name: view }).click();
      await page.locator('[data-visit="job-okafor"] button').first().focus();
      await page.keyboard.press("Enter");
      await settle(page);
      ok(`${d}: ${view} opens the job from the keyboard`, (await title(page, d)) === "Maren Okafor");
      ok(`${d}: ${view} never scrolls sideways`, (await wide(page)) <= 0);
      await page.keyboard.press("Escape");
      await settle(page);
      ok(`${d}: ${view} stays after closing`, (await page.getByRole("tab", { name: view }).getAttribute("aria-selected")) === "true");
      ok(`${d}: ${view} gives the keyboard back to the card`, await page.evaluate(() => document.activeElement?.closest("[data-visit]")?.getAttribute("data-visit") === "job-okafor"));
    }
    await page.getByRole("tab", { name: "Map" }).click();
    await page.close();
  });

  run(`${d} live`, async () => {
    const page = await open(d, `frame=${d}`, 1440, 900);
    const box = page.locator(panel[d]);
    await page.screenshot({ path: `${shots}/${d}-desktop.png` });
    const words = await box.textContent();
    for (const said of ["Maren Okafor", "Deep clean", "10:00 AM", "1:00 PM", "10:25 AM", "10:40 AM", "3 of 12"]) ok(`${d}: says ${said} at once`, words.includes(said));
    ok(`${d}: says who is on site`, words.includes("1 of 2 on site"));
    // Text Jordan: confirmation first, then one call however often it is pressed.
    await box.getByRole("button", { name: "Text Jordan" }).click();
    await page.waitForTimeout(150);
    ok(`${d}: asks before it texts`, await page.getByRole("button", { name: "Send the text" }).isVisible());
    if (d === "b") await page.screenshot({ path: `${shots}/${d}-confirm.png` });
    await page.getByRole("button", { name: "Never mind" }).click();
    // Something said while the job is open arrives in place.
    const scroller = page.locator("[data-panel-scroll]").first();
    // What the person is reading must not move, whatever comes or goes above it.
    const reading = () => box.getByRole("heading", { name: "Crew", exact: true }).first().evaluate((element) => Math.round(element.getBoundingClientRect().top));
    if (d !== "c") await scroller.evaluate((element) => (element.scrollTop = 220));
    const top = d === "c" ? 0 : await reading();
    await page.evaluate(() => window.postMessage({ review: "receive", next: { scenario: { updated: true, acknowledged: false } } }, "*"));
    await settle(page);
    const later = await box.textContent();
    ok(`${d}: the update shows without reopening`, later.includes("2 of 2 on site") && !later.includes("Expected 10:25 AM"));
    if (d !== "c") ok(`${d}: the update keeps the place`, Math.abs((await reading()) - top) <= 1);
    else ok("c: the update adds its event", later.includes("Jordan checked in"));
    await page.screenshot({ path: `${shots}/${d}-updated.png` });
    // Next and previous follow the list.
    await box.getByRole("button", { name: "Next job" }).click();
    await settle(page);
    const moved = await title(page, d);
    ok(`${d}: Next moves on without closing`, moved !== "Maren Okafor" && (await box.count()) === 1);
    ok(`${d}: nothing of the last job is left`, !(await box.textContent()).includes("Jordan"));
    if (d === "b") {
      ok("b: the page beside it is live", await page.evaluate(() => !document.querySelector("[data-behind]").inert));
      await page.locator('[data-visit="job-brandt"] button').click();
      await settle(page);
      ok("b: another job replaces it in place", (await title(page, d)) === "Theo Brandt" && (await box.count()) === 1);
    }
    await page.close();
  });

  run(`${d} issue and roles`, async () => {
    const page = await open(d, `frame=${d}&job=job-halcyon`, 1440, 900);
    const box = page.locator(panel[d]);
    await box.getByRole("button", { name: "Answer the issue" }).click();
    await page.waitForTimeout(700);
    ok(`${d}: the issue's own answer has the keyboard`, await page.evaluate(() => document.activeElement?.textContent?.includes("Acknowledge")));
    await page.screenshot({ path: `${shots}/${d}-issue.png` });
    ok(`${d}: going to the issue keeps the header`, (await box.getByRole("button", { name: "Close the visit" }).boundingBox()).y >= 0);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    ok(`${d}: answering it clears the alarm`, !(await box.textContent()).includes("Crew needs an answer"));
    await page.close();
    const office = await open(d, `frame=${d}&role=office${d === "c" ? "&expanded=1" : ""}`, 1440, 900);
    const all = office.locator(panel[d]);
    if (d === "a") for (const name of [/Status, access/, /Tasks, photos/]) await all.getByRole("button", { name }).click();
    const seen = await all.textContent();
    for (const hidden of ["Lockbox", "Start upstairs", "555 0100", "Time records", "Payment", "customer’s visit link"]) ok(`${d}: Office is not given ${hidden}`, !seen.includes(hidden));
    ok(`${d}: Office has no button to text`, (await all.getByRole("button", { name: /^Text/ }).count()) === 0);
    await office.close();
  });

  for (const [size, w, h] of [["laptop", 1280, 800], ["tablet", 820, 1180], ["phone", 390, 844]])
    run(`${d} ${size}`, async () => {
      const page = await open(`${d} ${size}`, `frame=${d}`, w, h, size === "phone" ? { hasTouch: true, isMobile: true } : {});
      if (size === "phone" && d === "c") await page.locator("[data-workspace] .relative.overflow-hidden").first().evaluate((element) => scrollTo(0, element.getBoundingClientRect().top + scrollY - 72));
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${shots}/${d}-${size}.png` });
      ok(`${d} ${size}: nothing scrolls sideways`, (await wide(page)) <= 0);
      const close = await page.getByRole("button", { name: "Close the visit" }).boundingBox();
      ok(`${d} ${size}: Close is on screen`, close && close.x >= 0 && close.y >= 0 && close.x + close.width <= w && close.y + close.height <= h);
      const cut = await page.locator(panel[size === "phone" && d === "b" ? "a" : d]).evaluate((root) => [...root.querySelectorAll("button")].filter((b) => b.getClientRects().length && !b.closest('[role="tabpanel"]')).filter((b) => b.getBoundingClientRect().right > innerWidth + 1).map((b) => b.textContent || b.ariaLabel));
      if (size === "phone" && d === "c") {
        const grow = await page.getByRole("button", { name: "Expand details" }).last().boundingBox();
        ok("c phone: Expand details is whole", grow.y + grow.height <= h);
      }
      ok(`${d} ${size}: no control is cut off (${cut})`, cut.length === 0);
      if (size === "phone") {
        await page.getByRole("button", { name: "Close the visit" }).click();
        await settle(page);
        await page.getByRole("button", { name: /^List \(/ }).click();
        await settle(page);
        await page.locator('[role="dialog"] [data-visit="job-raman"] button').click();
        await page.waitForTimeout(700);
        ok(`${d} phone: the list gives way to the visit`, (await page.locator('[role="dialog"][data-open]').count()) === (d === "c" ? 0 : 1) && (await page.locator("body").textContent()).includes("Priya Raman"));
        await page.getByRole("button", { name: "Close the visit" }).click();
        await settle(page);
        ok(`${d} phone: closing leaves the map`, (await page.locator('[role="dialog"][data-open]').count()) === 0);
      }
      await page.close();
    });
}

run("a holds the keyboard", async () => {
  const page = await open("a", "frame=a", 1440, 900);
  for (let i = 0; i < 40; i += 1) await page.keyboard.press("Tab");
  ok("a: Tab stays in the sheet", await page.evaluate(() => Boolean(document.activeElement.closest('[role="dialog"]')) || document.activeElement.hasAttribute("data-base-ui-focus-guard")));
  ok("a: one dialog at a time", (await page.locator('[role="dialog"]').count()) === 1);
  await page.close();
});
run("c grows and goes back", async () => {
  const page = await open("c", "frame=c", 1440, 900);
  const before = await map(page);
  ok("c: small, it is not a dialog and the page is live", (await page.locator(panel.c).getAttribute("role")) === "complementary" && (await page.evaluate(() => !document.querySelector("[data-behind]").inert)));
  await page.getByRole("button", { name: "Expand details" }).click();
  await settle(page);
  ok("c: grown, it is a dialog and the page behind is inert", (await page.locator(panel.c).getAttribute("aria-modal")) === "true" && (await page.evaluate(() => document.querySelector("[data-behind]").inert)));
  await page.screenshot({ path: `${shots}/c-expanded.png` });
  for (let i = 0; i < 40; i += 1) await page.keyboard.press("Tab");
  ok("c: grown, Tab stays in it", await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement.closest("[data-timeline-card]"))));
  await page.locator(`${panel.c} [role="tab"]`).first().focus();
  await page.keyboard.press("Escape");
  await settle(page);
  const after = await map(page);
  ok("c: Escape makes it small again, same job", (await page.locator(panel.c).getAttribute("data-timeline-card")) === "compact" && (await title(page, "c")) === "Maren Okafor");
  ok("c: the map did not move", before.lat === after.lat && before.lng === after.lng && before.zoom === after.zoom);
  await page.close();
  const phone = await open("c", "frame=c", 390, 844, { hasTouch: true, isMobile: true });
  await phone.getByRole("button", { name: "Expand details" }).last().click();
  await settle(phone);
  await phone.screenshot({ path: `${shots}/c-phone-expanded.png` });
  await phone.close();
});
run("dark and reduced motion", async () => {
  for (const d of ["a", "b", "c"]) {
    const page = await open(d, `frame=${d}&dark=1&job=job-brandt`, 1440, 900, { reducedMotion: "reduce" });
    await page.screenshot({ path: `${shots}/${d}-dark.png` });
    ok(`${d}: nothing moves when motion is off`, await page.locator(panel[d]).evaluate((element) => getComputedStyle(element).transitionDuration.split(",").every((t) => parseFloat(t) < 0.01) || getComputedStyle(element).transitionProperty === "none"));
    await page.close();
  }
});
run("the review page", async () => {
  const page = await open("review", "", 1440, 900);
  await page.getByRole("button", { name: "Side by side" }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${shots}/side-by-side.png` });
  ok("review: three options at once", (await page.locator("iframe").count()) === 3);
  const frames = page.frames().slice(1);
  const said = () => Promise.all(frames.map((frame) => frame.locator("body").textContent()));
  await page.getByRole("button", { name: /Simulate update/ }).click();
  await page.waitForTimeout(600);
  ok("review: one update reaches all three", (await said()).every((words) => words.includes("2 of 2 on site")));
  await page.getByRole("combobox", { name: "Example" }).selectOption("job-ferreira");
  await page.waitForTimeout(600);
  ok("review: one choice reaches all three", (await said()).every((words) => words.includes("Waiting for review")));
  await page.getByRole("button", { name: "C · Live timeline", exact: true }).click();
  await page.waitForTimeout(1500);
  ok("review: changing option keeps the job", (await page.frames().at(-1).locator("[data-timeline-card] h2").first().textContent()) === "Walt Ferreira");
  await page.getByRole("button", { name: "Close the job" }).click();
  await page.waitForTimeout(500);
  ok("review: the job can be closed", (await page.frames().at(-1).locator("[data-timeline-card]").count()) === 0);
  await page.getByRole("button", { name: "Reopen the job" }).click();
  await page.waitForTimeout(500);
  ok("review: and reopened", (await page.frames().at(-1).locator("[data-timeline-card] h2").first().textContent()) === "Walt Ferreira");
  await page.getByRole("button", { name: "Phone" }).click();
  await page.getByRole("button", { name: "Side by side" }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${shots}/side-by-side-phone.png` });
  await page.close();
});
run("how much of the workspace is left", async () => {
  const table = {};
  for (const [size, w, h] of [["desktop", 1440, 900], ["laptop", 1280, 800], ["tablet", 820, 1180], ["phone", 390, 844]])
    for (const d of ["a", "b", "c"]) {
      const page = await open(d, `frame=${d}`, w, h);
      // The share of the page's own area (right of the navigation, under the header) that no panel or scrim covers, and of the pins.
      table[`${d} ${size}`] = await page.evaluate(() => {
        const left = document.querySelector("#root aside[data-rec=sidebar]")?.getBoundingClientRect().right ?? 0;
        const top = document.querySelector("header").getBoundingClientRect().bottom;
        let free = 0;
        let all = 0;
        for (let x = left + 8; x < innerWidth; x += 16)
          for (let y = top + 8; y < innerHeight; y += 16) {
            all += 1;
            const at = document.elementFromPoint(x, y);
            if (at?.closest("[data-behind]") && !at.closest("[data-inspector]")) free += 1;
          }
        return Math.round((free / all) * 100);
      });
      await page.close();
    }
  writeFileSync(`${shots}/workspace-visible.json`, JSON.stringify(table, null, 1));
  console.log("Workspace still usable, %:", JSON.stringify(table));
});

// Four at a time: enough to be quick, few enough that a slow frame is never the machine's fault.
const queue = [...jobs];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await next[1]().catch((error) => problems.push(`${next[0]}: ${error.message.split("\n").slice(0, 4).join(" | ")}`));
  }),
);
await browser.close();
console.log(`${passed} checks passed, ${problems.length} failed`);
for (const problem of problems) console.log(`  ✗ ${problem}`);
process.exitCode = problems.length ? 1 : 0;
