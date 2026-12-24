// The covers: node cover.mjs <reel.jpg> <feed.jpg> [second]   1440x2560, and 1440x1800 cut from the same moment
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright"), [reel, feed, t = "4.3"] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] }), p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 4 / 3 });
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url))); await p.evaluate(() => window.ready); await p.evaluate((x) => window.seek(x), +t);
await p.screenshot({ path: reel, type: "jpeg", quality: 95 }); await p.screenshot({ path: feed, type: "jpeg", quality: 95, clip: { x: 0, y: 240, width: 1080, height: 1350 } }); await b.close();
