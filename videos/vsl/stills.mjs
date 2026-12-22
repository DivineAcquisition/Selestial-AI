// node stills.mjs <outdir> <t…>  one PNG a time, for review
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright"), [dir, ...ts] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium", args: ["--allow-file-access-from-files"] }), p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on("pageerror", (e) => console.log("ERR", String(e.stack).slice(0, 600))); p.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 300)));
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url))); await p.evaluate(() => window.ready);
for (const t of ts) { await p.evaluate((x) => seek(x), +t); await p.screenshot({ path: `${dir}/t${t}.png` }); } await b.close();
