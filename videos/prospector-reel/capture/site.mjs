/** The map and the finds from the live page: node videos/prospector-reel/capture/site.mjs */
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url"; import { snap } from "../../vsl/capture/snap.mjs";
const { chromium } = createRequire(process.env.PW ?? import.meta.url)("playwright"), b = await chromium.launch({ executablePath: process.env.CHROMIUM, ...(process.env.HTTPS_PROXY && { proxy: { server: process.env.HTTPS_PROXY } }) }), p = await b.newPage({ viewport: { width: 440, height: 1600 }, reducedMotion: "reduce" });
await p.goto("https://www.selestial.io/agents/prospector", { waitUntil: "load" }); await p.getByText("Watch Prospector").first().scrollIntoViewIfNeeded(); await p.waitForTimeout(2500);
await snap(p, "map-2", fileURLToPath(new URL("../screens", import.meta.url))); await b.close();
