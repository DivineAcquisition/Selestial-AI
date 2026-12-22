#!/usr/bin/env node
// Contact sheets for review: node stills.mjs [--reel] <out.png> <columns> <t> <t> ...
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const reel = process.argv.includes("--reel"), [VW, VH] = reel ? [1080, 1920] : [1920, 1080];
const [out, cols, ...times] = process.argv.slice(2).filter((a) => a !== "--reel"); const W = 1920 / cols;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: VW, height: VH } });
p.on("pageerror", (e) => console.error("PAGE", e.message)); p.on("console", (m) => m.type() === "error" && console.error(m.text()));
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url)) + (reel ? "?format=reel" : "")); await p.evaluate(() => window.ready);
const shots = []; const s = Date.now();
for (const t of times) { await p.evaluate((x) => seek(x), +t); shots.push((await p.screenshot({ type: "jpeg", quality: 92 })).toString("base64")); }
console.log(Math.round((Date.now() - s) / times.length), "ms a frame");
await p.setViewportSize({ width: 1920, height: Math.round(Math.ceil(times.length / cols) * (W * VH / VW)) });
await p.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(${cols},1fr);font:14px monospace}div{position:relative}img{width:100%;display:block}b{position:absolute;left:4px;top:4px;background:#000;color:#fff;padding:1px 5px}</style>` + shots.map((x, i) => `<div><img src="data:image/jpeg;base64,${x}"><b>${times[i]}</b></div>`).join(""));
await p.screenshot({ path: out }); await b.close();
