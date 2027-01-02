/** The app's Prospector screens, from the checkout's own visual harness (tests/visual/, sample answers from the test backend):
 *  node videos/prospector-reel/capture/app.mjs   from the repository root, with CHROMIUM_PATH set if Playwright has no browser of its own. */
import { readFileSync } from "node:fs"; import { fileURLToPath } from "node:url";
import { base, browser, close } from "../../../tests/visual/app-server.mjs"; import { snap } from "../../vsl/capture/snap.mjs";
const out = fileURLToPath(new URL("../screens", import.meta.url)), now = JSON.parse(readFileSync("tests/fixtures/prospectorTouches.json", "utf8")).recordedAt, ROOT = "/app/agents/prospector";
for (const [name, screen, address, more = ""] of [["home", "prospector-today", ROOT], ["compose", "prospector-compose", ROOT + "/campaigns/c"], ["replies", "prospector-replies", ROOT + "/campaigns/c"], ["spotted", "prospector-spotted", ROOT + "/accounts", "&view=spotted"]]) {
  const c = await browser.newContext({ viewport: { width: 440, height: 1900 }, timezoneId: "America/Chicago", reducedMotion: "reduce" }); await c.clock.install({ time: now }); const p = await c.newPage();
  await p.goto(`${base}${address}?screen=${screen}${more}`, { waitUntil: "networkidle" }); await p.waitForTimeout(500); await snap(p, name, out); await c.close(); }
await close?.(); process.exit(0);
