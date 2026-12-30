// node stills.mjs <prospect key> <outdir> <t…>  one PNG a time, for review
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright"), [to, dir, ...ts] = process.argv.slice(2), queue = [...ts];
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] });
await Promise.all(Array.from({ length: Math.min(4, ts.length) }, async (_, n) => {
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); if (!n) { p.on("pageerror", (e) => console.log("ERR", String(e.stack).slice(0, 700))); p.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 300))); }
  await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url)) + "?to=" + to); await p.evaluate(() => window.ready);
  for (let t; (t = queue.shift()); ) { await p.evaluate((x) => seek(x), +t); await p.screenshot({ path: `${dir}/t${(+t).toFixed(2).padStart(6, "0")}.png` }); }
})); await b.close();
