#!/usr/bin/env node
/** The ad thumbnail: one moment of the film. node cover.mjs <out.jpg> [words|feed] */
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const b = await chromium.launch({ args: ["--force-color-profile=srgb"] }), p = await b.newPage({ viewport: { width: 1080, height: process.argv[3] === "feed" ? 1350 : 1920 }, deviceScaleFactor: 4 / 3 });
p.on("pageerror", (e) => { throw e; });
await p.goto("file://" + fileURLToPath(new URL(process.argv[3] === "feed" ? "feed.html" : "index.html", import.meta.url)) + (process.argv[3] === "words" ? "?cut=words" : "")); await p.evaluate(() => window.ready);
await p.evaluate((t) => seek(t), process.argv[3] === "feed" ? 2.3 : 1.5);
await p.screenshot({ path: process.argv[2], type: "jpeg", quality: 96 }); await b.close();
