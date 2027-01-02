/**
 * HQ › Sales, drawn for real: phone and desktop screenshots, light and dark, of every screen inside HQ's own shell,
 * from what the test backend answered (convex/growthScreens.test.ts: mock providers, example.com and 555 test
 * recipients; nothing reaches a real prospect or provider).
 *
 *   GROWTH_SCREENS_OUT=tests/fixtures/growthScreens.json npx vitest run convex/growthScreens.test.ts
 *   node tests/visual/growth.mjs docs/screenshots/growth [screen name, ...]
 *
 * The screens are bundled with Vite over the interaction harness's stand-ins for "convex/react" and "next/*"
 * (tests/interaction/mocks) and one for sign-in (./mocks/clerk.tsx), with the app's own stylesheet. The browser's
 * clock is the fixture's. It fails on a page error, a query the fixture has no answer for, a screen wider than the
 * phone, or a page the sidebar doesn't mark as open.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const mocks = path.join(root, "tests/interaction/mocks");
const require = createRequire(path.join(root, "package.json"));
const { chromium } = require("playwright");
const { build } = await import(require.resolve("vite"));
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");

const shots = process.argv[2];
if (!shots) throw new Error("Usage: node tests/visual/growth.mjs <screenshot-directory>");
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(path.join(tmpdir(), "growth-visual-"));

await build({
  root: here,
  logLevel: "warn",
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("development"), "process.env": "{}" },
  resolve: {
    alias: [
      { find: /^@\/app\/\(product\)\/sales\/search\/actions$/, replacement: path.join(here, "mocks/search-actions.ts") },
      { find: /^@\//, replacement: `${path.join(root, "src")}/` },
      { find: /^convex\/react$/, replacement: path.join(mocks, "convex-react.tsx") },
      { find: /^next\/navigation$/, replacement: path.join(mocks, "next-navigation.ts") },
      { find: /^next\/link$/, replacement: path.join(mocks, "next-link.tsx") },
      { find: /^next\/image$/, replacement: path.join(mocks, "next-image.tsx") },
      { find: /^@clerk\/nextjs$/, replacement: path.join(here, "mocks/clerk.tsx") },
    ],
  },
  build: { outDir: out, emptyOutDir: false, minify: false, sourcemap: false, rollupOptions: { input: path.join(here, "growth-entry.tsx"), output: { entryFileNames: "app.js", format: "es" } } },
});
const css = path.join(root, "src/app/globals.css");
writeFileSync(path.join(out, "app.css"), (await postcss([tailwind({ base: root })]).process(readFileSync(css, "utf8"), { from: css })).css);

const fixture = JSON.parse(readFileSync(path.join(root, "tests/fixtures/growthScreens.json"), "utf8"));
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css">
<style>@font-face { font-family: "Inter Display"; src: url("/font.woff2") format("woff2"); font-weight: 100 900; font-variation-settings: "opsz" 32; }
:root { --font-sans: "Inter Display"; --font-mono: ui-monospace, monospace; }</style><script>
window.__ids = ${JSON.stringify(fixture.ids)};
window.__answers = Object.assign(${JSON.stringify(fixture.answers)}, ${JSON.stringify(fixture.variants)}[new URLSearchParams(location.search).get("answers")]);
window.__calls = [];</script></head>
<body class="min-h-screen bg-background font-sans text-foreground antialiased"><div id="root"></div>
<script type="module" src="/app.js"></script></body></html>`;

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = createServer((request, response) => {
  const name = new URL(request.url ?? "/", "http://x").pathname;
  if (name === "/font.woff2") {
    response.writeHead(200, { "content-type": "font/woff2" });
    response.end(readFileSync(path.join(root, "src/fonts/InterVariable.woff2")));
    return;
  }
  const file = name.slice(1);
  // Built files and public files by name; every other address is the page (the screens read their own address).
  const built = path.join(out, path.normalize(file));
  const pub = path.join(root, "public", path.normalize(file));
  const found = file && existsSync(built) ? built : file && existsSync(pub) && path.extname(file) ? pub : null;
  if (found) {
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(found));
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end(html);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const ana = fixture.answers["growthInbox:threads"].find((row) => row.prospectId === fixture.ids.ana);
const SCREENS = [
  ["01-overview", "/sales", "overview"],
  ["02-contacts", "/sales/contacts", "contacts"],
  ["03-contact", `/sales/contacts/${fixture.ids.lena}`, "contact", "lena"],
  ["04-contact-checkout", `/sales/contacts/${fixture.ids.kai}`, "contact-kai", "kai"],
  ["05-scope", `/sales/contacts/${fixture.ids.kai}/scope`, "scope"],
  ["06-pipeline-sales", "/sales/pipeline", "pipeline"],
  ["07-pipeline-implementation", "/sales/pipeline?view=implementation", "pipeline", "implementation"],
  ["08-inbox", `/sales/inbox?thread=${ana.id}`, "inbox"],
  ["09-journeys", "/sales/journeys", "journeys"],
  ["10-journey", `/sales/journeys/${fixture.ids.journey}`, "journey"],
  ["11-import-review", `/sales/contacts/import?id=${fixture.ids.importId}`, "import"],
  ["12-campaigns", "/sales/campaigns", "campaigns"],
  ["13-revenue", "/sales/revenue", "revenue"],
  ["14-settings", "/sales/settings", "settings"],
  ["15-bookings", "/sales/settings/booking", "booking"],
  ["16-booked-calls", "/sales/demos", "demos"],
  ["17-booked-calls-refused", "/sales/demos", "demos", "refused"],
  ["18-tracking", "/sales/tracking", "tracking"],
  ["19-partners", "/sales/partners", "partners"],
  ["20-search", "/sales/search", "search"],
  ["22-search-untested", "/sales/search", "search", "untested"],
  ["21-data-rights", "/sales/data-rights", "data-rights"],
];
const only = process.argv.slice(3);
const wanted = only.length ? SCREENS.filter(([name]) => only.some((part) => name.includes(part))) : SCREENS;
const SIZES = [
  ["desktop", { width: 1440, height: 1000 }, 2, "light"],
  ["desktop-dark", { width: 1440, height: 1000 }, 2, "dark"],
  ["phone", { width: 390, height: 844 }, 2, "light"],
];

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const failures = [];
async function shoot([name, address, screen, answers]) {
  for (const [size, viewport, deviceScaleFactor, theme] of SIZES) {
    const context = await browser.newContext({ viewport, deviceScaleFactor });
    await context.addInitScript((choice) => localStorage.setItem("selestial.theme.v1", choice), theme);
    await context.clock.install({ time: fixture.now });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const url = new URL(`${base}${address}`);
    url.searchParams.set("screen", screen);
    if (answers) url.searchParams.set("answers", answers);
    await page.goto(url.href, { waitUntil: "networkidle" });
    await page.locator("h1").first().waitFor({ timeout: 10_000 }).catch(() => errors.push("No heading appeared"));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const unanswered = await page.evaluate(() => window.__unanswered ?? []);
    if (unanswered.length) errors.push(`No fixture answer for: ${unanswered.join(", ")}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) errors.push(`${wide}px wider than the screen`);
    const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    if (dark !== (theme === "dark")) errors.push(`The ${theme} theme wasn't applied`);
    if (size !== "phone" && (await page.locator('nav[aria-label="HQ"] [aria-current="page"]').count()) !== 1) errors.push("The sidebar marks no open page");
    await page.screenshot({ path: path.join(shots, `${name}-${size}.png`), fullPage: true });
    if (errors.length) failures.push(`${name} (${size}):\n  ${errors.join("\n  ")}`);
    else console.log(`ok   ${name} (${size})`);
    await context.close();
  }
}
/** What the shell does, beyond how it looks: the jump menu, the emergency stop, the phone's drawer, and the Growth role. */
async function checkShell() {
  const open = async (address, viewport = { width: 1440, height: 1000 }) => {
    const context = await browser.newContext({ viewport });
    await context.clock.install({ time: fixture.now });
    const page = await context.newPage();
    await page.goto(`${base}${address}`, { waitUntil: "networkidle" });
    return page;
  };
  const check = async (name, run) => {
    try {
      await run();
      console.log(`ok   ${name}`);
    } catch (error) {
      failures.push(`${name}:\n  ${String(error).split("\n")[0]}`);
    }
  };
  const must = (value, words) => {
    if (!value) throw new Error(words);
  };
  await check("⌘K finds a contact and opens it", async () => {
    const page = await open("/sales?screen=overview");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search pages and contacts" }).fill("lena");
    await page.getByRole("option", { name: /Sparkle & Co Cleaning/ }).click();
    must(new URL(page.url()).pathname === `/sales/contacts/${fixture.ids.lena}`, `Opened ${page.url()}`);
    await page.context().close();
  });
  await check("⌘K finds a page by what it is about", async () => {
    const page = await open("/sales?screen=overview");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("webhook secret");
    await page.keyboard.press("Enter");
    must(new URL(page.url()).pathname === "/sales/settings/booking", `Opened ${page.url()}`);
    await page.context().close();
  });
  await check("stopping every message asks why first, and sends it", async () => {
    const page = await open("/sales?screen=overview");
    await page.getByRole("button", { name: "Stop all sending" }).first().click();
    must((await page.evaluate(() => window.__calls.length)) === 0, "It stopped without asking");
    await page.getByLabel("Why (shown to everyone)").fill("Wrong link in a text");
    await page.getByRole("button", { name: "Stop now" }).click();
    const calls = await page.evaluate(() => window.__calls);
    must(calls.length === 1 && calls[0].name === "growthSettings:stopAll" && calls[0].args.reason === "Wrong link in a text", JSON.stringify(calls));
    await page.context().close();
  });
  await check("a phone reaches every page through the drawer", async () => {
    const page = await open("/sales?screen=overview", { width: 390, height: 844 });
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", { name: "HQ navigation" });
    await drawer.getByRole("link", { name: "Booked calls" }).waitFor();
    const links = await drawer.getByRole("link").evaluateAll((all) => all.map((link) => link.getAttribute("href")));
    for (const href of ["/sales", "/sales/demos", "/sales/inbox", "/sales/revenue", "/sales/settings/booking", "/staff"]) must(links.includes(href), `${href} is missing from the drawer`);
    await page.context().close();
  });
  await check("the Growth role sees its own pages, and no way into the admin console", async () => {
    const page = await open("/sales?screen=overview&role=growth");
    const nav = page.getByRole("complementary", { name: "HQ navigation" });
    for (const shown of ["Booked calls", "Contacts", "Inbox"]) must(await nav.getByRole("link", { name: shown, exact: true }).count(), `${shown} is missing`);
    for (const hidden of ["Ad tracking", "Revenue", "Partners", "Admin console"]) must(!(await nav.getByRole("link", { name: hidden, exact: true }).count()), `${hidden} is shown`);
    await page.goto(`${base}/sales/tracking?screen=tracking&role=growth`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Only an admin can open this" }).waitFor({ timeout: 5000 });
    await page.context().close();
  });
}

/** The AI recommendations section with a keyboard: importing a file, correcting a test, and what a reader can't do. */
async function checkRecommendations() {
  const open = async (query = "", viewport = { width: 1440, height: 1000 }) => {
    const context = await browser.newContext({ viewport });
    await context.clock.install({ time: fixture.now });
    const page = await context.newPage();
    await page.goto(`${base}/sales/search?screen=search${query}`, { waitUntil: "networkidle" });
    return page;
  };
  const check = async (name, run) => {
    try {
      await run();
      console.log(`ok   ${name}`);
    } catch (error) {
      failures.push(`${name}:\n  ${String(error).split("\n")[0]}`);
    }
  };
  const must = (value, words) => {
    if (!value) throw new Error(words);
  };
  const calls = (page, name) => page.evaluate((wanted) => window.__calls.filter((call) => call.name === wanted), name);
  for (const [size, viewport] of [["desktop", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]]) {
    await check(`an import asks before it corrects anything, and sends only what was ticked (${size})`, async () => {
      const page = await open("", viewport);
      await page.getByRole("button", { name: "Import CSV" }).focus();
      await page.keyboard.press("Enter");
      const sheet = page.getByRole("dialog", { name: "Import a CSV" });
      await sheet.getByLabel("File").setInputFiles({ name: "week-1.csv", mimeType: "text/csv", buffer: Buffer.from("\ufeffDate,Round\n") });
      const submit = sheet.getByRole("button", { name: "Record 1 test", exact: true });
      await submit.waitFor();
      must(await sheet.getByText("2 rows left out").count(), "The rows left out aren't counted");
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shots, `23-search-import-${size}.png`) });
      await sheet.getByRole("checkbox", { name: "Correct the recorded answer with the file’s" }).focus();
      await page.keyboard.press("Space");
      await sheet.getByRole("button", { name: "Record 1 test, correct 1" }).click();
      must((await calls(page, "aiRecommendations:importCsv")).length === 0, "It corrected an answer without a reason");
      await sheet.getByLabel("Why these answers are being corrected").fill("Read the answer again");
      await page.keyboard.press("Enter");
      const [sent] = await calls(page, "aiRecommendations:importCsv");
      must(sent && sent.args.corrections.length === 1 && sent.args.corrections[0].revision === 1 && sent.args.reason === "Read the answer again" && sent.args.file === "week-1.csv", JSON.stringify(sent));
      must((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1, "The page is wider than the screen");
      await page.context().close();
    });
    await check(`a test opens with its question, evidence and history, and closes back where it was (${size})`, async () => {
      const page = await open("", viewport);
      const opener = page.getByRole("button", { name: /Accept jobs by text/ }).first();
      await opener.focus();
      await page.keyboard.press("Enter");
      const sheet = page.getByRole("dialog", { name: "ChatGPT, Baseline" });
      await sheet.getByText("What tools let cleaners accept jobs by text").waitFor();
      must(await sheet.getByText("Why: The name in the answer was a different company.").count(), "The correction's reason isn't shown");
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shots, `24-search-test-${size}.png`) });
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "hidden" });
      must(await opener.evaluate((button) => button === document.activeElement), "Focus didn't return to the test");
      await page.context().close();
    });
  }
  await check("a completed test needs its result and citation chosen, not assumed", async () => {
    const page = await open();
    await page.getByRole("button", { name: "Record a test" }).click();
    const sheet = page.getByRole("dialog", { name: "Record a test" });
    await sheet.getByRole("button", { name: "Record this test" }).click();
    must((await page.evaluate(() => window.__calls.length)) === 0, "It recorded a test nobody scored");
    await sheet.getByLabel("Result for Selestial").selectOption("Mention only");
    await sheet.getByLabel("Direct citation").selectOption("no");
    await sheet.getByRole("button", { name: "Record this test" }).click();
    const [sent] = await calls(page, "aiRecommendations:save");
    must(sent && sent.args.result === "Mention only" && sent.args.directCitation === false && !("revision" in sent.args), JSON.stringify(sent));
    await page.context().close();
  });
  await check("nothing recorded says so, and claims no zero", async () => {
    const page = await open("&answers=untested");
    await page.getByText("Nothing recorded yet").waitFor();
    must(!(await page.getByText("0%").count()), "It shows 0% for something nobody measured");
    await page.context().close();
  });
}

// Three at a time: each screen has a browser context of its own.
const queue = [...wanted];
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await shoot(next);
}));
if (!only.length) await checkShell();
if (!only.length || only.some((part) => "search".includes(part))) await checkRecommendations();
await browser.close();
server.close();
if (failures.length) {
  console.error(`\n${failures.length} screen(s) failed:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
