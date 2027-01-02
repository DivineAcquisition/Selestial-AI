/**
 * The three pilot record lists in the real shell, with the sidebar every way it can be: `node tests/visual/records-shots.mjs <dir> [part]`.
 * The same made-up records each time, so two revisions can be compared picture by picture. Also writes sidebar.json: the sidebar's
 * own markup, size and place, for docs/ux/layout-system.md, "The sidebar".
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { base, browser, close } from "./app-server.mjs";

const out = process.argv[2];
if (!out) throw new Error("Usage: node tests/visual/records-shots.mjs <directory> [part of a name]");
mkdirSync(out, { recursive: true });
const clients = JSON.parse(readFileSync(new URL("../fixtures/clientScreens.json", import.meta.url), "utf8"));
const LIVE_NOW = JSON.parse(readFileSync(new URL("../fixtures/fieldScreens.json", import.meta.url), "utf8")).now;
const NOW = Date.UTC(2026, 11, 14, 15);
const visit = (n) => `visit${String(n + 1).padStart(27, "0")}`;
const applicant = (n) => `applicant${String(n + 1).padStart(15, "0")}`;
const PAGES = {
  clients: ["/app/clients?screen=clients", clients.now, `open=${clients.ids.hannah}`],
  applicants: ["/app/agents/recruiter/applicants?screen=recruiter-applicants&rules=1", NOW, `peek=${applicant(0)}`],
  "applicants-newest": ["/app/agents/recruiter/applicants?screen=recruiter-applicants", NOW, null],
  "applicants-board": ["/app/agents/recruiter/applicants?screen=recruiter-applicants&rules=1&layout=board", NOW, null],
  live: ["/app/agents/dispatch/live-jobs?screen=live-jobs", LIVE_NOW, `visit=${visit(2)}`],
  "live-list": ["/app/agents/dispatch/live-jobs?screen=live-jobs&view=list", LIVE_NOW, `visit=${visit(2)}`],
  "live-board": ["/app/agents/dispatch/live-jobs?screen=live-jobs&view=board", LIVE_NOW, `visit=${visit(2)}`],
};
const LOOKS = [
  ["1440", { width: 1440, height: 900 }],
  ["1440-folded", { width: 1440, height: 900 }, { folded: true }],
  ["1440-open", { width: 1440, height: 900 }, { open: true }],
  ["1440-open-dark", { width: 1440, height: 900 }, { open: true, dark: true }],
  ["1024", { width: 1024, height: 768 }],
  ["768", { width: 768, height: 1024 }],
  ["390", { width: 390, height: 844 }, { phone: true }],
  ["390-open", { width: 390, height: 844 }, { phone: true, open: true }],
  ["390-menu", { width: 390, height: 844 }, { phone: true, menu: true }],
];
const only = process.argv[3];
const jobs = Object.entries(PAGES).flatMap(([name, page]) => LOOKS.filter(([look, , how = {}]) => (!how.open || page[2]) && (!/applicants-|live-board/.test(name) || /^(1440|390|1440-open)$/.test(look)) && (!only || `${name}-${look}`.includes(only))).map((look) => [name, page, look]));
const sidebars = {};
await Promise.all([0, 1, 2].map(async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const [name, [address, now, opened], [look, viewport, how = {}]] = job;
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, timezoneId: "America/Chicago", reducedMotion: "reduce", hasTouch: Boolean(how.phone), isMobile: Boolean(how.phone) });
    await context.clock.install({ time: now });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${base}${address}${how.open ? `&${opened}` : ""}${how.dark ? "&theme=dark" : ""}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.clock.runFor(2000);
    if (how.folded) await page.getByRole("button", { name: /collapse|hide the sidebar|fold/i }).first().click();
    if (how.menu) await page.getByRole("button", { name: /menu/i }).first().click();
    await page.clock.runFor(1500);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/${name}-${look}.png` });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 0) console.log(`WIDE ${name}-${look}: ${wide}px past the screen`);
    for (const error of errors) console.log(`ERROR ${name}-${look}: ${error.slice(0, 300)}`);
    sidebars[`${name}-${look}`] = await page.evaluate(() => [...document.querySelectorAll('nav[aria-label], aside')].filter((el) => el.closest("main") === null && el.getClientRects().length).map((el) => ({ label: el.getAttribute("aria-label"), box: (({ x, y, width, height }) => [x, y, width, height].map(Math.round))(el.getBoundingClientRect()), html: el.outerHTML.replace(/(id|aria-labelledby|aria-controls|aria-describedby|for)="[^"]*"/g, "").replace(/_r_\w+_/g, "") })));
    await context.close();
  }
}));
writeFileSync(`${out}/sidebar${only ? `-${only}` : ""}.json`, JSON.stringify(Object.fromEntries(Object.entries(sidebars).sort()), null, 1));
await close();
process.exit(0);
