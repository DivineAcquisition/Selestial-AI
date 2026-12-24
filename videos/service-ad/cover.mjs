// The covers: node cover.mjs <reel.jpg> <feed.jpg> [second]   1440x2560 and 1440x1800, each from its own layout
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright"), [reel, feed, t = "1.8"] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] });
for (const [format, height, path] of [["reel", 1920, reel], ["feed", 1350, feed]]) {
  const p = await b.newPage({ viewport: { width: 1080, height }, deviceScaleFactor: 4 / 3 }); await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url)) + "?format=" + format);
  await p.evaluate(() => window.ready); await p.evaluate((x) => window.seek(x), +t); await p.screenshot({ path, type: "jpeg", quality: 95 }); await p.close();
}
await b.close();
