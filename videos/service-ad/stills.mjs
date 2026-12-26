// Contact sheets for review: node stills.mjs <reel|feed> <out.png> <columns> <t…>
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright"), [format, out, cols, ...ts] = process.argv.slice(2), w = 1920 / cols, h = format === "feed" ? 1350 : 1920;
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] }), p = await b.newPage({ viewport: { width: 1080, height: h } });
p.on("pageerror", (e) => console.log("ERR", String(e.stack).slice(0, 700))); p.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 300)));
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url)) + "?format=" + format); await p.evaluate(() => window.ready); const s = [];
for (const t of ts) { await p.evaluate((x) => seek(x), +t); s.push((await p.screenshot({ type: "jpeg", quality: 90 })).toString("base64")); }
await p.setViewportSize({ width: 1920, height: Math.round(Math.ceil(ts.length / cols) * w * h / 1080) });
await p.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(${cols},1fr);font:14px monospace}div{position:relative}img{width:100%;display:block}b{position:absolute;left:4px;top:4px;background:#000;color:#fff;padding:1px 5px}</style>` + s.map((x, i) => `<div><img src="data:image/jpeg;base64,${x}"><b>${ts[i]}</b></div>`).join(""));
await p.screenshot({ path: out }); await b.close();
