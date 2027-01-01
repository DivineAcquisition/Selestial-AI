/** Real screens of the app, on the made-up company the visual checks use: `node videos/google-display/screens.mjs`. Writes screens/*.png. */
import { mkdirSync } from "node:fs";
import { base, browser, close } from "../../tests/visual/app-server.mjs";

const OUT = `${import.meta.dirname}/screens`;
mkdirSync(OUT, { recursive: true });
const SCREENS = {
  home: "/app?screen=home",
  approvals: "/app/approvals?screen=approvals&state=desk",
  dispatch: "/app/agents/dispatch/dispatch-board?screen=dispatch-board",
  sales: "/app/agents/sales?screen=sales-home",
  prospector: "/app/agents/prospector?screen=prospector-today",
  recruiter: "/app/agents/recruiter/applicants?screen=recruiter-applicants",
};
const jobs = Object.entries(SCREENS).flatMap(([name, address]) => [[name, address, "phone", 390, 1000, 3], [name, address, "desk", 1240, 1000, 3]]);
await Promise.all([0, 1, 2].map(async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const [name, address, kind, width, height, scale] = job;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, timezoneId: "America/Chicago", reducedMotion: "reduce", hasTouch: kind === "phone", isMobile: kind === "phone" });
    await context.clock.install({ time: Date.UTC(2026, 11, 14, 15) });
    const page = await context.newPage();
    await page.goto(`${base}${address}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.clock.runFor(3000);
    await page.waitForTimeout(700);
    // A customer's marked-down first visit would read as Selestial's own offer in an ad, so that one request isn't in the picture.
    if (name === "approvals") {
      const left = await page.evaluate(() => {
        const asks = (el) => (el.textContent.match(/Why (Sales|Recruiter|Dispatch|Prospector) asks/g) ?? []).length;
        let item = [...document.querySelectorAll("*")].filter((el) => el.textContent.includes("Erin Lane")).at(-1);
        while (item && asks(item) === 0) item = item.parentElement;
        // The whole place it has in the list: the outermost box that holds this one request and no other.
        while (item?.parentElement && asks(item.parentElement) === 1) item = item.parentElement;
        item?.remove();
        return document.body.innerText.includes("Erin Lane") || !document.body.innerText.includes("Maria Reyes");
      });
      if (left) throw new Error("The approvals picture isn't as expected.");
    }
    await page.screenshot({ path: `${OUT}/${name}-${kind}.png` });
    await context.close();
  }
}));
await close();
process.exit(0);
