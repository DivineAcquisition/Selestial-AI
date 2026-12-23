#!/usr/bin/env node
// Contact sheets for review: node stills.mjs [--feed] [--safe] <out.png> <columns> <t> <t> ...   --safe shades what the apps cover on 9:16.
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const feed = process.argv.includes("--feed"), safe = process.argv.includes("--safe"), [VW, VH] = [1080, feed ? 1350 : 1920];
const [out, cols, ...times] = process.argv.slice(2).filter((a) => !a.startsWith("--")), w = 1920 / cols;
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] }), p = await b.newPage({ viewport: { width: VW, height: VH } });
p.on("pageerror", (e) => console.error("PAGE", e.stack.slice(0, 500))); p.on("console", (m) => m.type() === "error" && console.error(m.text()));
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url)) + (feed ? "?format=feed" : "")); await p.evaluate(() => window.ready);
if (safe) await p.evaluate(() => { // Meta: top 14%, bottom 35%, sides 6%. TikTok: a 180 px column of buttons on the lower right.
  for (const css of ["left:0;right:0;top:0;height:268px", "left:0;right:0;top:1248px;bottom:0", "left:0;width:60px;top:268px;height:980px", "right:0;width:60px;top:268px;height:980px", "right:60px;width:120px;top:840px;height:408px;opacity:.6"]) { const e = document.createElement("div"); e.style.cssText = `position:absolute;z-index:99;background:rgba(255,40,80,.3);${css}`; document.body.append(e); }
});
const shots = []; for (const t of times) { await p.evaluate((x) => seek(x), +t); shots.push((await p.screenshot({ type: "jpeg", quality: 92 })).toString("base64")); }
await p.setViewportSize({ width: 1920, height: Math.round(Math.ceil(times.length / cols) * (w * VH / VW)) });
await p.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(${cols},1fr);font:14px monospace}div{position:relative}img{width:100%;display:block}b{position:absolute;left:4px;top:4px;background:#000;color:#fff;padding:1px 5px}</style>` + shots.map((x, i) => `<div><img src="data:image/jpeg;base64,${x}"><b>${times[i]}</b></div>`).join(""));
await p.screenshot({ path: out }); await b.close();
