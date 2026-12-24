#!/usr/bin/env node
/** The cover: one moment of the film without its passing marks. node cover.mjs <out.jpg>. The words sit inside the middle 3:4, which is what a profile grid shows. */
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const b = await chromium.launch({ args: ["--force-color-profile=srgb"] }), p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
p.on("pageerror", (e) => { throw e; });
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url))); await p.evaluate(() => window.ready);
await p.evaluate(() => { window.STILL = true; seek(4.42); trip.style.visibility = "hidden"; });
await p.screenshot({ path: process.argv[2], type: "jpeg", quality: 96 }); await b.close();
